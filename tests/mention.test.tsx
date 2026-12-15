import assert from "node:assert/strict";
import { test } from "node:test";
import {
  compactMessage,
  getMessageMentionReason,
  getReplyMessageId,
  messageMentionsUser,
} from "../src/message-format.js";
import {
  linkifyUrls,
  singleLine,
  stripUnsafeTerminalControls,
  terminalLink,
} from "../src/terminal-text.js";
import { chmod, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CmuxPreview } from "../src/cmux-preview.js";
import { logger } from "../src/logger.js";
import { QQClient } from "../src/qq-client.js";
import type { ChatMessage, OneBotApiResponse } from "../src/types.js";

function message(overrides: Partial<ChatMessage> = {}): ChatMessage {
  return { id: 10, contactId: 100, chatType: "group", senderId: 2,
    senderName: "Sender", content: "hello", timestamp: 0, isMine: false, ...overrides };
}

test("reply IDs accept array segments, raw CQ and CQ inside text segments", () => {
  assert.equal(getReplyMessageId(message({ segments: [{ type: "reply", data: { id: -123 } }] })), "-123");
  assert.equal(getReplyMessageId(message({ content: "[CQ:reply,id=9007199254740993]hi" })), "9007199254740993");
  assert.equal(getReplyMessageId(message({ segments: [{ type: "text", data: { text: "[CQ:reply,id=42]hi" } }] })), "42");
  assert.equal(getReplyMessageId(message({ segments: [{ type: "reply", data: { id: " " } }] })), null);
  assert.equal(getReplyMessageId(message({ content: "&#91;CQ:reply,id=42&#93;" })), null);
});

test("resolved replies to self share mention detection while others and unknown targets do not", () => {
  assert.equal(messageMentionsUser(message({ replySenderId: 1 }), 1), true);
  assert.equal(getMessageMentionReason(message({ replySenderId: 1 }), 1), "reply");
  assert.equal(messageMentionsUser(message({ replySenderId: 2 }), 1), false);
  assert.equal(getMessageMentionReason(message({ replySenderId: 2 }), 1), null);
  assert.equal(messageMentionsUser(message({ content: "[CQ:reply,id=42]" }), 1), false);
  assert.equal(messageMentionsUser(message({ replySenderId: 0 }), 0), false);
  assert.equal(messageMentionsUser(message({ content: "[CQ:at,qq=1]" }), 1), true);
  assert.equal(getMessageMentionReason(message({ content: "[CQ:at,qq=1]" }), 1), "at");
  assert.equal(
    getMessageMentionReason(message({ content: "[CQ:at,qq=1]", replySenderId: 1 }), 1),
    "at"
  );
  const all = message({ segments: [{ type: "at", data: { qq: "all" } }] });
  assert.equal(messageMentionsUser(all, 1), false);
  assert.equal(getMessageMentionReason(all, 1), null);
  assert.equal(messageMentionsUser(all, 1, { includeAll: true }), true);
  assert.equal(getMessageMentionReason(all, 1, { includeAll: true }), "at_all");
  assert.equal(messageMentionsUser({ ...all, replySenderId: 1 }, 1), true);
  assert.equal(
    getMessageMentionReason({ ...all, replySenderId: 1 }, 1, { includeAll: true }),
    "reply"
  );
});

test("terminal sanitization strips unsafe BEL/OSC/CSI controls while preserving app OSC 8 links", () => {
  assert.equal(
    stripUnsafeTerminalControls("hi\u0007\u001B]9;fake\u0007\u001B]777;notify;t;b\u001B\\\u001B]99;;k\u001B\\\u001B[31mred\u001B[0m\u009D9;c1\u009C!"),
    "hired!"
  );

  const safeLink = terminalLink("[image]", "https://example.com/a.png", true);
  assert.equal(singleLine(`look ${safeLink} \u0007\u001B]9;alert\u0007now`), `look ${safeLink} now`);
  assert.equal(
    linkifyUrls(`see ${safeLink} and https://example.org/x\u0007`),
    `see ${safeLink} and ${terminalLink("https://example.org/x", "https://example.org/x")}`
  );

  const injected = message({
    segments: [
      {
        type: "text",
        data: {
          text: "hello\u0007 \u001B]9;spoof\u0007\u001B]8;;https://evil.example\u001B\\bad\u001B]8;;\u001B\\ world",
        },
      },
      {
        type: "file",
        data: { name: "report\u0007.pdf" },
      },
    ],
  });
  const compacted = compactMessage(injected, { terminalLinks: true });
  assert.equal(compacted.includes("\u0007"), false);
  assert.equal(compacted.includes("\u001B"), false);
  assert.equal(compacted, "hello bad world [file: report.pdf]");

  const shareWithRealLink = message({
    segments: [
      {
        type: "share",
        data: {
          title: "Doc\u0007Title",
          url: "https://example.com/doc",
        },
      },
    ],
  });
  const compactedShare = compactMessage(shareWithRealLink, { terminalLinks: true });
  assert.equal(
    compactedShare,
    terminalLink("[share] DocTitle", "https://example.com/doc", true)
  );
  assert.equal(singleLine(compactedShare), compactedShare);
});

test("CmuxPreview.notifyMention logs reason/metadata and formats distinct subtitles", async () => {
  const directory = await mkdtemp(join(tmpdir(), "qq-cmux-log-"));
  const cliPath = join(directory, "cmux.cjs");
  await writeFile(cliPath, `#!${process.execPath}\nprocess.exit(0);\n`);
  await chmod(cliPath, 0o755);

  const env = {
    QQ_CLI_CMUX: "on",
    QQ_CLI_CMUX_PATH: cliPath,
    QQ_CLI_CMUX_MENTION: "all",
  };
  const previousEnv = Object.fromEntries(
    Object.keys(env).map((key) => [key, process.env[key]])
  );
  Object.assign(process.env, env);

  const logged: Array<{ msg: string; extra?: Record<string, unknown> }> = [];
  const originalInfo = logger.info;
  logger.info = (msg, extra) => {
    logged.push({ msg, extra });
  };

  try {
    const preview = new CmuxPreview();
    const contact = { id: 100, name: "Ops Group", type: "group" as const };
    preview.notifyMention(contact, message({ id: 1, content: "[CQ:at,qq=1] hi" }), 1);
    preview.notifyMention(contact, message({ id: 2, replySenderId: 1, content: "ping" }), 1);
    preview.notifyMention(
      contact,
      message({ id: 3, segments: [{ type: "at", data: { qq: "all" } }], content: "notice" }),
      1
    );
    preview.dispose();

    const entries = logged.filter((entry) => entry.msg === "cmux mention notification sent");
    assert.equal(entries.length, 3);
    assert.equal(entries[0]?.extra?.reason, "at");
    assert.equal(entries[0]?.extra?.subtitle, "Sender mentioned you");
    assert.equal(entries[1]?.extra?.reason, "reply");
    assert.equal(entries[1]?.extra?.subtitle, "Sender replied to you");
    assert.equal(entries[1]?.extra?.replySenderId, 1);
    assert.equal(entries[2]?.extra?.reason, "at_all");
    assert.equal(entries[2]?.extra?.subtitle, "Sender mentioned @all");
  } finally {
    logger.info = originalInfo;
    for (const [key, value] of Object.entries(previousEnv)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    await rm(directory, { recursive: true, force: true });
  }
});

test("get_msg resolves reply sender IDs and preserves large message IDs", async () => {
  const client = new QQClient("ws://localhost:3001");
  const requests: unknown[] = [];
  let response: OneBotApiResponse = { status: "ok", retcode: 0, data: { sender: { user_id: "1" } } };
  Object.assign(client, { callApi: async (action: string, params: unknown) => {
    requests.push({ action, params });
    return response;
  } });
  assert.equal(await client.getMessageSenderId("-123"), 1);
  assert.equal(await client.getMessageSenderId("9007199254740993"), 1);
  assert.deepEqual(requests, [
    { action: "get_msg", params: { message_id: -123 } },
    { action: "get_msg", params: { message_id: "9007199254740993" } },
  ]);
  response = { status: "failed", retcode: -1, data: { sender: { user_id: 1 } } };
  assert.equal(await client.getMessageSenderId("42"), null);
  for (const data of [null, {}, { sender: { user_id: "invalid" } }, { sender: { user_id: 0 } }]) {
    response = { status: "ok", retcode: 0, data };
    assert.equal(await client.getMessageSenderId("42"), null);
  }
});
