import assert from "node:assert/strict";
import { test } from "node:test";
import React from "react";
import { PassThrough, Writable } from "node:stream";
import { render } from "ink";
import { App } from "../src/App.js";
import { createMockProtocolClient } from "./mock-protocol-client.js";

test("? in an empty composer opens help, but not mid-draft", async () => {
  const createClient = () => createMockProtocolClient();

  const stdin = new PassThrough();
  Object.assign(stdin, { isTTY: true, setRawMode() {}, ref() {}, unref() {} });
  let output = "";
  const stdout = new Writable({ write(chunk, _encoding, callback) { output += chunk.toString(); callback(); } });
  Object.assign(stdout, { columns: 100, rows: 40 });
  const app = render(<App createClient={createClient} />, { stdin, stdout, stderr: stdout, debug: true, patchConsole: false, exitOnCtrlC: false });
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
