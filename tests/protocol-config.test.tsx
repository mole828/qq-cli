import assert from "node:assert/strict";
import { test } from "node:test";
import {
  createProtocolClient,
  DEFAULT_MILKY_URL,
  DEFAULT_ONEBOT_WS_URL,
  MilkyClient,
  OneBot11Client,
  parseProtocolName,
  resolveProtocolConfig,
} from "../src/protocol/index.js";

test("parseProtocolName recognizes milky and onebot11 aliases", () => {
  assert.equal(parseProtocolName("milky"), "milky");
  assert.equal(parseProtocolName(" MILKY "), "milky");
  assert.equal(parseProtocolName("onebot"), "onebot11");
  assert.equal(parseProtocolName("onebot11"), "onebot11");
  assert.equal(parseProtocolName("onebot-v11"), "onebot11");
  assert.equal(parseProtocolName("ob11"), "onebot11");
  assert.equal(parseProtocolName("unknown"), null);
  assert.equal(parseProtocolName(undefined), null);
});

test("resolveProtocolConfig treats Milky as the default first-class protocol", () => {
  const empty = resolveProtocolConfig({ env: {} });
  assert.equal(empty.protocol, "milky");
  assert.equal(empty.label, "Milky");
  assert.equal(empty.endpoint, DEFAULT_MILKY_URL);
  assert.equal(empty.eventTransport, "ws");

  const bothUrls = resolveProtocolConfig({
    env: {
      MILKY_URL: "http://127.0.0.1:3000",
      MILKY_ACCESS_TOKEN: "secret",
      MILKY_EVENT_TRANSPORT: "sse",
      ONEBOT_WS_URL: "ws://127.0.0.1:3001",
    },
  });
  assert.equal(bothUrls.protocol, "milky");
  assert.equal(bothUrls.endpoint, "http://127.0.0.1:3000");
  assert.equal(bothUrls.accessToken, "secret");
  assert.equal(bothUrls.eventTransport, "sse");
});

test("resolveProtocolConfig falls back to OneBot v11 when only ONEBOT_WS_URL is configured", () => {
  const config = resolveProtocolConfig({
    env: {
      ONEBOT_WS_URL: "ws://127.0.0.1:3001",
      ONEBOT_ACCESS_TOKEN: "ob-token",
    },
  });
  assert.equal(config.protocol, "onebot11");
  assert.equal(config.label, "OneBot v11");
  assert.equal(config.endpoint, "ws://127.0.0.1:3001");
  assert.equal(config.accessToken, "ob-token");
});

test("resolveProtocolConfig prefers CLI --protocol over QQ_CLI_PROTOCOL and URL env", () => {
  const fromEnv = resolveProtocolConfig({
    env: {
      QQ_CLI_PROTOCOL: "ob11",
      MILKY_URL: "http://127.0.0.1:3010",
    },
  });
  assert.equal(fromEnv.protocol, "onebot11");
  assert.equal(fromEnv.endpoint, DEFAULT_ONEBOT_WS_URL);

  const fromFlag = resolveProtocolConfig({
    protocolArg: "milky",
    env: {
      QQ_CLI_PROTOCOL: "onebot11",
      ONEBOT_WS_URL: "ws://127.0.0.1:3001",
    },
  });
  assert.equal(fromFlag.protocol, "milky");
  assert.equal(fromFlag.endpoint, DEFAULT_MILKY_URL);
});

test("createProtocolClient constructs the matching ProtocolClient implementation", () => {
  const milky = createProtocolClient({ env: {} });
  assert.ok(milky instanceof MilkyClient);
  assert.equal(milky.protocol, "milky");
  assert.equal(milky.protocolLabel, "Milky");

  const onebot = createProtocolClient({ protocolArg: "onebot11", env: {} });
  assert.ok(onebot instanceof OneBot11Client);
  assert.equal(onebot.protocol, "onebot11");
  assert.equal(onebot.protocolLabel, "OneBot v11");
});
