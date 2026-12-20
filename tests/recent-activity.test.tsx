import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough, Writable } from "node:stream";
import { test } from "node:test";
import React from "react";
import { render } from "ink";
import { App } from "../src/App.js";
import {
  buildPinnedOrderMap,
  mergeRecentActivity,
  readRecentActivity,
  sortContactsForPicker,
  writeRecentActivity,
} from "../src/recent-activity.js";
import type { ChatMessage, Contact } from "../src/types.js";
import { createMockProtocolClient } from "./mock-protocol-client.js";

test("recent activity store isolates accounts, keeps max timestamps, and handles corrupt files", () => {
  const dir = mkdtempSync(join(tmpdir(), "qq-cli-recent-activity-"));
  const prevDir = process.env.QQ_CLI_CONFIG_DIR;
  process.env.QQ_CLI_CONFIG_DIR = dir;

  try {
    assert.deepEqual(readRecentActivity(10001), {});

    writeRecentActivity(10001, {
      "group:300": 2000,
      "friend:200": 1000,
    });
    writeRecentActivity(10002, {
      "group:400": 5000,
    });

    // Older timestamps must not overwrite newer ones; other accounts remain intact.
    writeRecentActivity(10001, {
      "group:300": 1500,
      "friend:200": 3000,
    });

    assert.deepEqual(readRecentActivity(10001), {
      "friend:200": 3000,
      "group:300": 2000,
    });
    assert.deepEqual(readRecentActivity(10002), {
      "group:400": 5000,
    });

    const unchanged = mergeRecentActivity({ "group:300": 2000 }, { "group:300": 1999 });
    assert.equal(unchanged.changed, false);

    // Corrupt file falls back cleanly without throwing.
    writeFileSync(join(dir, "recent-activity.json"), "{not-json", "utf8");
    assert.deepEqual(readRecentActivity(10001), {});
  } finally {
    if (prevDir === undefined) delete process.env.QQ_CLI_CONFIG_DIR;
    else process.env.QQ_CLI_CONFIG_DIR = prevDir;
    rmSync(dir, { recursive: true, force: true });
  }
});

test("sortContactsForPicker places pinned sessions first and orders by latest activity", () => {
  const contacts: Contact[] = [
    { id: 1, name: "Alpha", type: "friend" },
    { id: 2, name: "Beta", type: "group", group_id: 2 },
    { id: 3, name: "Gamma", type: "group", group_id: 3 },
    { id: 4, name: "Delta", type: "friend" },
  ];

  const pinnedOrder = buildPinnedOrderMap([
    { id: 3, type: "group" },
    { id: 1, type: "friend" },
  ]);

  const sorted = sortContactsForPicker(contacts, {
    pinnedOrder,
    recentActivityAt: {
      "friend:1": 500,
      "group:2": 9000,
      "group:3": 100,
    },
    lastMessageByContact: new Map<string, Pick<ChatMessage, "timestamp">>([
      ["friend:4", { timestamp: 4000 }],
    ]),
  });

  // Pinned sessions first (ordered by activity: friend:1 > group:3),
  // then unpinned sessions ordered by activity (group:2 > friend:4).
  assert.deepEqual(
    sorted.map((item) => `${item.type}:${item.id}`),
    ["friend:1", "group:3", "group:2", "friend:4"]
  );

  // When pinned timestamps tie at 0, preserve server pin order.
  const tiedPinned = sortContactsForPicker(contacts, { pinnedOrder });
  assert.deepEqual(
    tiedPinned.map((item) => `${item.type}:${item.id}`),
    ["group:3", "friend:1", "group:2", "friend:4"]
  );
});

test("App sorts pinned sessions first with pin indicator and persists recent activity across restarts", async () => {
  const dir = mkdtempSync(join(tmpdir(), "qq-cli-app-recent-"));
  const prevDir = process.env.QQ_CLI_CONFIG_DIR;
  process.env.QQ_CLI_CONFIG_DIR = dir;

  const friends: Contact[] = [
    { id: 101, name: "Alice", type: "friend" },
    { id: 102, name: "Bob", type: "friend" },
  ];
  const groups: Contact[] = [
    { id: 201, name: "General", type: "group", group_id: 201 },
    { id: 202, name: "PinnedOps", type: "group", group_id: 202 },
  ];

  const renderApp = (onMessageRegistered?: (emit: (msg: ChatMessage) => void) => void) => {
    const stdin = new PassThrough();
    Object.assign(stdin, { isTTY: true, setRawMode() {}, ref() {}, unref() {} });
    let output = "";
    const stdout = new Writable({
      write(chunk, _encoding, callback) {
        output += chunk.toString();
        callback();
      },
    });
    Object.assign(stdout, { columns: 100, rows: 40 });
    const createClient = () =>
      createMockProtocolClient({
        getLoginInfo: async () => ({ user_id: 9999, nickname: "Tester" }),
        getSelfId: () => 9999,
        getFriendList: async () => friends,
        getGroupList: async () => groups,
        getPinnedContacts: async () => [groups[1]!],
        onMessageRegistered,
      });
    const app = render(
      <App createClient={createClient} persistRecentActivity />,
      { stdin, stdout, stderr: stdout, debug: true, patchConsole: false, exitOnCtrlC: false }
    );
    return {
      app,
      stdin,
      clear: () => { output = ""; },
      frame: () => output,
    };
  };

  const pause = (ms = 100) => new Promise((resolve) => setTimeout(resolve, ms));

  try {
    // First session: receive a message in group:201, then unmount to flush persisted activity.
    let emitMessage: ((msg: ChatMessage) => void) | null = null;
    const first = renderApp((emit) => { emitMessage = emit; });
    await pause();
    emitMessage?.({
      id: 77,
      contactId: 201,
      chatType: "group",
      senderId: 500,
      senderName: "Carol",
      content: "recent update",
      timestamp: 1700000000000,
      isMine: false,
      group_id: 201,
    });
    await pause();
    first.app.unmount();

    assert.deepEqual(readRecentActivity(9999), { "group:201": 1700000000000 });

    // Second session (restart): verify both `/session ` inline completion and `/session` picker modal:
    // PinnedOps (pinned) -> General (persisted recent activity) -> Alice -> Bob.
    const second = renderApp();
    try {
      await pause();
      second.clear();
      second.stdin.write("/session ");
      await pause();
      const completionText = second.frame();
      assert.ok(
        completionText.indexOf("PinnedOps") >= 0 &&
          completionText.indexOf("General") > completionText.indexOf("PinnedOps") &&
          completionText.indexOf("Alice") > completionText.indexOf("General"),
        completionText
      );

      second.stdin.write("\x7f");
      await pause();
      second.clear();
      second.stdin.write("\r");
      await pause();
      const text = second.frame();
      assert.match(text, /pin · group:202/);
      const pinnedPos = text.indexOf("PinnedOps");
      const recentPos = text.indexOf("General");
      const alicePos = text.indexOf("Alice");
      assert.ok(pinnedPos >= 0 && recentPos > pinnedPos && alicePos > recentPos, text);
    } finally {
      second.app.unmount();
    }
  } finally {
    if (prevDir === undefined) delete process.env.QQ_CLI_CONFIG_DIR;
    else process.env.QQ_CLI_CONFIG_DIR = prevDir;
    rmSync(dir, { recursive: true, force: true });
  }
});
