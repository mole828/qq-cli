import assert from "node:assert/strict";
import { test } from "node:test";
import React from "react";
import { PassThrough, Writable } from "node:stream";
import { render } from "ink";
import { App } from "../src/App.js";
import { QQClient } from "../src/qq-client.js";

test("? in an empty composer opens help, but not mid-draft", async (t) => {
  t.mock.method(QQClient.prototype, "connect", function (this: QQClient) {
    (this as unknown as { onStatusCallback: (connected: boolean) => void }).onStatusCallback(true);
  });
  t.mock.method(QQClient.prototype, "disconnect", () => {});
  t.mock.method(QQClient.prototype, "getSelfId", () => 1);
  t.mock.method(QQClient.prototype, "getLoginInfo", async () => ({ user_id: 1, nickname: "Me" }));
  t.mock.method(QQClient.prototype, "getFriendList", async () => []);
  t.mock.method(QQClient.prototype, "getGroupList", async () => []);
  t.mock.method(QQClient.prototype, "getRecentContactActivity", async () => []);
  t.mock.method(QQClient.prototype, "onMessage", () => {});

  const stdin = new PassThrough();
  Object.assign(stdin, { isTTY: true, setRawMode() {}, ref() {}, unref() {} });
  let output = "";
  const stdout = new Writable({ write(chunk, _encoding, callback) { output += chunk.toString(); callback(); } });
  Object.assign(stdout, { columns: 100, rows: 40 });
  const app = render(<App />, { stdin, stdout, stderr: stdout, debug: true, patchConsole: false, exitOnCtrlC: false });
  const pause = () => new Promise((resolve) => setTimeout(resolve, 80));
  const lastFrame = () => output;

  try {
    await pause();
    output = "";
    stdin.write("?");
    await pause();
    assert.match(lastFrame(), /Command palette|Shortcuts/);

    stdin.write("\u001b");
    await pause();
    output = "";
    stdin.write("a?");
    await pause();
    assert.doesNotMatch(lastFrame(), /Command palette|Shortcuts/);
    assert.match(lastFrame(), /a\?/);
  } finally {
    app.unmount();
  }
});
