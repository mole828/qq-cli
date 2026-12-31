import assert from "node:assert/strict";
import { test } from "node:test";
import React from "react";
import { PassThrough, Writable } from "node:stream";
import { render } from "ink";
import { App } from "../src/App.js";
import { OneBot11Client } from "../src/protocol/onebot11-client.js";
import type { MessageSegment } from "../src/types.js";
import { createMockProtocolClient } from "./mock-protocol-client.js";

test("custom face from /faces is sent as an image segment with sub_type=sticker", async () => {
  const sent: Array<{
    chatType: "private" | "group";
    targetId: number;
    content: string | MessageSegment[];
  }> = [];

  const createClient = () => createMockProtocolClient({
    getGroupList: async () => [
      { id: 100, name: "Group One", type: "group" as const },
    ],
    getCustomFaces: async () => ["https://face.example.com/sticker-1.gif"],
    sendMessage: async (chatType, targetId, content) => {
      sent.push({ chatType, targetId, content });
      return 9001;
    },
  });

  const stdin = new PassThrough();
  Object.assign(stdin, { isTTY: true, setRawMode() {}, ref() {}, unref() {} });
  const stdout = new Writable({ write(_chunk, _encoding, callback) { callback(); } });
  Object.assign(stdout, { columns: 100, rows: 30 });

  const app = render(<App createClient={createClient} />, {
    stdin,
    stdout,
    stderr: stdout,
    debug: true,
    patchConsole: false,
    exitOnCtrlC: false,
  });
  const pause = () => new Promise((resolve) => setTimeout(resolve, 100));

  try {
    await pause();
    stdin.write("/session group:100");
    await pause();
    stdin.write("\r");
    await pause();

    // Open /faces, select the first custom face, close panel, and send.
    stdin.write("/faces");
    await pause();
    stdin.write("\r");
    await pause();
    stdin.write("\r");
    await pause();
    stdin.write("\u001b");
    await pause();
    stdin.write("\r");
    await pause();

    assert.equal(sent.length, 1);
    assert.deepEqual(sent[0], {
      chatType: "group",
      targetId: 100,
      content: [
        {
          type: "image",
          data: {
            file: "https://face.example.com/sticker-1.gif",
            sub_type: "sticker",
            summary: "[动画表情]",
          },
        },
      ],
    });
  } finally {
    app.unmount();
  }
});

test("OneBot11Client normalizes sticker/normal image sub_type to numeric sub_type/subType", async () => {
  const client = new OneBot11Client("ws://localhost:3001");
  const requests: Array<{ action: string; params: Record<string, unknown> }> = [];
  Object.assign(client, {
    callApi: async (action: string, params: Record<string, unknown>) => {
      requests.push({ action, params });
      return { status: "ok", retcode: 0, data: { message_id: 42 } };
    },
  });

  const messageId = await client.sendMessage("group", 123, [
    { type: "image", data: { file: "https://example.com/sticker.gif", sub_type: "sticker" } },
    { type: "image", data: { file: "https://example.com/normal.png", sub_type: "normal" } },
    { type: "image", data: { file: "https://example.com/plain.png" } },
  ]);

  assert.equal(messageId, 42);
  assert.deepEqual(requests, [
    {
      action: "send_group_msg",
      params: {
        group_id: 123,
        message: [
          {
            type: "image",
            data: { file: "https://example.com/sticker.gif", sub_type: 1, subType: 1 },
          },
          {
            type: "image",
            data: { file: "https://example.com/normal.png", sub_type: 0, subType: 0 },
          },
          {
            type: "image",
            data: { file: "https://example.com/plain.png" },
          },
        ],
      },
    },
  ]);
});
