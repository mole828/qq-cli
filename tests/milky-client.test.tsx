import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import { WebSocketServer } from "ws";
import {
  MilkyClient,
  normalizeMilkyIncomingSegment,
  resolveMilkyEndpoints,
} from "../src/protocol/index.js";
import { compactMessage } from "../src/message-format.js";
import type { ChatMessage, Contact } from "../src/types.js";

test("resolveMilkyEndpoints normalizes HTTP, HTTPS, WS, prefixes, and trailing paths", () => {
  assert.deepEqual(resolveMilkyEndpoints("http://127.0.0.1:3010"), {
    apiBaseUrl: "http://127.0.0.1:3010/api",
    eventWsUrl: "ws://127.0.0.1:3010/event",
    eventSseUrl: "http://127.0.0.1:3010/event",
    displayUrl: "http://127.0.0.1:3010",
  });
  assert.deepEqual(resolveMilkyEndpoints("https://bot.example.com/milky/api/"), {
    apiBaseUrl: "https://bot.example.com/milky/api",
    eventWsUrl: "wss://bot.example.com/milky/event",
    eventSseUrl: "https://bot.example.com/milky/event",
    displayUrl: "https://bot.example.com/milky",
  });
  assert.deepEqual(resolveMilkyEndpoints("ws://localhost:3000/event"), {
    apiBaseUrl: "http://localhost:3000/api",
    eventWsUrl: "ws://localhost:3000/event",
    eventSseUrl: "http://localhost:3000/event",
    displayUrl: "http://localhost:3000",
  });
});

test("normalizeMilkyIncomingSegment maps Milky segments and degrades unknown types cleanly", () => {
  assert.deepEqual(
    normalizeMilkyIncomingSegment({ type: "mention", data: { user_id: 42, name: "Alice" } }),
    { type: "at", data: { qq: "42", text: "Alice" } }
  );
  assert.deepEqual(
    normalizeMilkyIncomingSegment({ type: "mention_all", data: {} }),
    { type: "at", data: { qq: "all", text: "all" } }
  );
  assert.deepEqual(
    normalizeMilkyIncomingSegment({
      type: "image",
      data: {
        resource_id: "res-1",
        temp_url: "https://cdn.example.com/1.png",
        width: 100,
        height: 80,
        summary: "[pic]",
        sub_type: "normal",
      },
    }),
    {
      type: "image",
      data: {
        url: "https://cdn.example.com/1.png",
        file: "res-1",
        resource_id: "res-1",
        summary: "[pic]",
        sub_type: "normal",
        width: 100,
        height: 80,
      },
    }
  );
  assert.deepEqual(
    normalizeMilkyIncomingSegment({
      type: "file",
      data: { file_id: "f1", file_name: "spec.pdf", file_size: 2048 },
    }),
    { type: "file", data: { file_id: "f1", name: "spec.pdf", size: 2048 } }
  );
  assert.deepEqual(
    normalizeMilkyIncomingSegment({ type: "future_widget", data: { foo: "bar" } }),
    { type: "text", data: { text: "[unsupported:future_widget]" } }
  );

  const fileMsg: ChatMessage = {
    id: 1,
    contactId: 100,
    chatType: "group",
    senderId: 2,
    senderName: "Bob",
    content: "",
    timestamp: 1000,
    isMine: false,
    segments: [{ type: "file", data: { name: "spec.pdf" } }],
  };
  assert.equal(compactMessage(fileMsg), "[file: spec.pdf]");
});

test("MilkyClient communicates over HTTP /api and WebSocket /event with Bearer auth", async () => {
  const apiCalls: Array<{ action: string; body: Record<string, unknown>; auth?: string }> = [];
  let wsAuth: string | undefined;

  const server = createServer((req, res) => {
    const url = req.url || "";
    if (req.method === "POST" && url.startsWith("/api/")) {
      const action = url.slice("/api/".length);
      let raw = "";
      req.on("data", (chunk) => { raw += chunk.toString(); });
      req.on("end", () => {
        const body = raw ? JSON.parse(raw) as Record<string, unknown> : {};
        apiCalls.push({ action, body, auth: req.headers.authorization });

        const ok = (data: unknown) => {
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ status: "ok", retcode: 0, data }));
        };

        switch (action) {
          case "get_login_info":
            return ok({ uin: 10001, nickname: "Me" });
          case "get_friend_list":
            return ok({
              friends: [
                { user_id: 20002, nickname: "BobNick", remark: "BobRemark" },
              ],
            });
          case "get_group_list":
            return ok({
              groups: [
                { group_id: 30003, group_name: "Dev Group", remark: "" },
              ],
            });
          case "get_peer_pins":
            return ok({
              friends: [
                { user_id: 20002, nickname: "BobNick", remark: "BobRemark" },
              ],
              groups: [
                { group_id: 30003, group_name: "Dev Group", remark: "" },
              ],
            });
          case "get_group_member_list":
            return ok({
              members: [
                { user_id: 20002, nickname: "BobNick", card: "BobCard", role: "member" },
                { user_id: 20003, nickname: "Carol", card: "CarolCard", role: "admin" },
              ],
            });
          case "get_history_messages": {
            const start = body.start_message_seq;
            if (start === undefined) {
              return ok({
                messages: [
                  {
                    message_scene: "group",
                    peer_id: 30003,
                    message_seq: 10,
                    sender_id: 20003,
                    time: 100,
                    segments: [{ type: "text", data: { text: "msg-10" } }],
                    group_member: { user_id: 20003, nickname: "Carol", card: "CarolCard" },
                  },
                  {
                    message_scene: "group",
                    peer_id: 30003,
                    message_seq: 11,
                    sender_id: 10001,
                    time: 101,
                    segments: [{ type: "text", data: { text: "msg-11" } }],
                  },
                ],
                next_message_seq: 9,
              });
            }
            if (start === 9) {
              return ok({
                messages: [
                  {
                    message_scene: "group",
                    peer_id: 30003,
                    message_seq: 9,
                    sender_id: 20003,
                    time: 99,
                    segments: [{ type: "text", data: { text: "msg-9" } }],
                  },
                ],
              });
            }
            return ok({ messages: [] });
          }
          case "get_message":
            return ok({
              message: {
                message_scene: body.message_scene,
                peer_id: body.peer_id,
                message_seq: body.message_seq,
                sender_id: 10001,
                time: 90,
                segments: [{ type: "text", data: { text: "original" } }],
              },
            });
          case "send_group_message":
          case "send_private_message":
            return ok({ message_seq: 555, time: 200 });
          case "get_forwarded_messages":
            return ok({
              messages: [
                {
                  message_seq: 1,
                  sender_name: "Alice",
                  avatar_url: "",
                  time: 150,
                  segments: [{ type: "text", data: { text: "inside forward" } }],
                },
              ],
            });
          case "get_resource_temp_url":
            return ok({ url: `https://temp.example.com/${String(body.resource_id)}` });
          case "get_custom_face_url_list":
            return ok({
              urls: [
                "https://face.example.com/1.gif",
                "https://face.example.com/2.gif",
                "https://face.example.com/3.gif",
              ],
            });
          default:
            res.writeHead(404);
            res.end();
        }
      });
      return;
    }
    res.writeHead(404);
    res.end();
  });

  const wss = new WebSocketServer({ noServer: true });
  const sockets: Array<import("ws").WebSocket> = [];
  server.on("upgrade", (req, socket, head) => {
    if (req.url === "/event") {
      wsAuth = req.headers.authorization;
      wss.handleUpgrade(req, socket, head, (ws) => {
        sockets.push(ws);
      });
    } else {
      socket.destroy();
    }
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  const client = new MilkyClient({
    endpoint: `http://127.0.0.1:${port}`,
    accessToken: "milky-secret",
  });

  const received: ChatMessage[] = [];
  let connectedPromiseResolve!: () => void;
  const connectedPromise = new Promise<void>((resolve) => { connectedPromiseResolve = resolve; });

  client.onStatus((connected) => {
    if (connected) connectedPromiseResolve();
  });
  client.onMessage((msg) => received.push(msg));

  try {
    client.connect();
    await connectedPromise;
    assert.equal(wsAuth, "Bearer milky-secret");

    const login = await client.getLoginInfo();
    assert.deepEqual(login, { user_id: 10001, nickname: "Me" });
    assert.equal(apiCalls[0]?.auth, "Bearer milky-secret");

    const friends = await client.getFriendList();
    assert.deepEqual(friends, [{ id: 20002, name: "BobRemark", type: "friend", remark: "BobRemark" }]);

    const groups = await client.getGroupList();
    assert.deepEqual(groups, [{ id: 30003, name: "Dev Group", type: "group", group_id: 30003 }]);

    const members = await client.getGroupMemberList(30003);
    assert.equal(members.length, 2);
    assert.equal(members[0]?.remark, "BobRemark");

    const groupContact: Contact = { id: 30003, name: "Dev Group", type: "group" };
    const page1 = await client.getChatHistory(groupContact, 20);
    assert.deepEqual(page1?.map((m) => m.id), [10, 11]);
    assert.equal(page1?.[1]?.isMine, true);

    // Next page uses cached next_message_seq (9) and then stops when next_message_seq is absent.
    const page2 = await client.getChatHistory(groupContact, 20, 10);
    assert.deepEqual(page2?.map((m) => m.id), [9]);
    const page3 = await client.getChatHistory(groupContact, 20, 9);
    assert.deepEqual(page3, []);

    // getMessageSenderId passes Milky scene + peer_id + message_seq.
    const replySender = await client.getMessageSenderId("10", {
      chatType: "group",
      contactId: 30003,
    });
    assert.equal(replySender, 10001);

    // sendMessage converts internal segments to Milky OutgoingSegment, including resolving resource_id
    // and preserving sticker sub_type for custom faces.
    const sentSeq = await client.sendMessage("group", 30003, [
      { type: "reply", data: { id: "10" } },
      { type: "at", data: { qq: "20002" } },
      { type: "at", data: { qq: "all" } },
      { type: "text", data: { text: "hello" } },
      { type: "image", data: { resource_id: "img-res-9" } },
      { type: "image", data: { file: "https://face.example.com/3.gif", sub_type: "sticker" } },
    ]);
    assert.equal(sentSeq, 555);
    const sendCall = apiCalls.find((call) => call.action === "send_group_message");
    assert.deepEqual(sendCall?.body, {
      group_id: 30003,
      message: [
        { type: "reply", data: { message_seq: 10 } },
        { type: "mention", data: { user_id: 20002 } },
        { type: "mention_all", data: {} },
        { type: "text", data: { text: "hello" } },
        {
          type: "image",
          data: { uri: "https://temp.example.com/img-res-9", sub_type: "normal" },
        },
        {
          type: "image",
          data: { uri: "https://face.example.com/3.gif", sub_type: "sticker" },
        },
      ],
    });

    const forwardNodes = await client.getForwardMessage("fwd-1");
    assert.equal(forwardNodes?.length, 1);
    assert.equal(forwardNodes?.[0]?.senderName, "Alice");
    assert.equal(forwardNodes?.[0]?.segments[0]?.data.text, "inside forward");

    const faces = await client.getCustomFaces(2);
    assert.deepEqual(faces, [
      "https://face.example.com/3.gif",
      "https://face.example.com/2.gif",
    ]);

    const pinned = await client.getPinnedContacts();
    assert.deepEqual(pinned, [
      { id: 20002, name: "BobRemark", type: "friend", remark: "BobRemark" },
      { id: 30003, name: "Dev Group", type: "group", group_id: 30003 },
    ]);

    assert.deepEqual(await client.getRecentContactActivity(10), []);

    // Push live Milky events over /event WebSocket:
    // 1) Group reply with Milky 1.2 sender_id populates replySenderId natively.
    // 2) Self-sent friend message must NOT use the peer's friend remark as senderName.
    sockets[0]!.send(JSON.stringify({
      time: 300,
      self_id: 10001,
      event_type: "message_receive",
      data: {
        message_scene: "group",
        peer_id: 30003,
        message_seq: 700,
        sender_id: 20003,
        time: 300,
        segments: [
          { type: "reply", data: { message_seq: 11, sender_id: 10001, time: 101, segments: [] } },
          { type: "text", data: { text: "ping" } },
        ],
        group_member: { user_id: 20003, nickname: "Carol", card: "CarolCard" },
      },
    }));
    sockets[0]!.send(JSON.stringify({
      time: 301,
      self_id: 10001,
      event_type: "message_receive",
      data: {
        message_scene: "friend",
        peer_id: 20002,
        message_seq: 701,
        sender_id: 10001,
        time: 301,
        segments: [{ type: "text", data: { text: "from my phone" } }],
        friend: { user_id: 20002, nickname: "BobNick", remark: "BobRemark" },
      },
    }));

    await new Promise((resolve) => setTimeout(resolve, 60));
    assert.equal(received.length, 2);
    assert.equal(received[0]?.replySenderId, 10001);
    assert.equal(received[0]?.senderName, "CarolCard");
    assert.equal(received[1]?.isMine, true);
    assert.equal(received[1]?.contactId, 20002);
    assert.equal(received[1]?.senderName, "Me");
  } finally {
    client.disconnect();
    for (const socket of sockets) socket.terminate();
    wss.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test("MilkyClient supports SSE /event transport", async () => {
  const server = createServer((req, res) => {
    if (req.method === "GET" && req.url === "/event") {
      res.writeHead(200, {
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-cache",
      });
      const payload = JSON.stringify({
        time: 400,
        self_id: 10001,
        event_type: "message_receive",
        data: {
          message_scene: "friend",
          peer_id: 20002,
          message_seq: 800,
          sender_id: 20002,
          time: 400,
          segments: [{ type: "text", data: { text: "via sse" } }],
          friend: { user_id: 20002, nickname: "Bob", remark: "" },
        },
      });
      res.write(`event: milky_event\ndata: ${payload}\n\n`);
      return;
    }
    res.writeHead(404);
    res.end();
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  const client = new MilkyClient({
    endpoint: `http://127.0.0.1:${port}`,
    eventTransport: "sse",
  });

  let resolveMessage!: (msg: ChatMessage) => void;
  const messagePromise = new Promise<ChatMessage>((resolve) => {
    resolveMessage = resolve;
  });
  client.onMessage((msg) => resolveMessage(msg));

  try {
    client.connect();
    const msg = await messagePromise;
    assert.equal(msg.id, 800);
    assert.equal(msg.content, "via sse");
    assert.equal(msg.senderName, "Bob");
  } finally {
    client.disconnect();
    server.closeAllConnections?.();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
