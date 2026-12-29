import { WebSocket } from "ws";
import { logger } from "../logger.js";
import {
  CUSTOM_FACE_REQUEST_TIMEOUT_MS,
  DEFAULT_CUSTOM_FACE_COUNT,
} from "../face-config.js";
import type {
  ChatMessage,
  Contact,
  ForwardNode,
  GroupMember,
  MessageSegment,
} from "../types.js";
import { DEFAULT_MILKY_URL } from "./config.js";
import { normalizeDisplayName, SenderNameResolver } from "./sender-names.js";
import type {
  LoginInfo,
  MessageContext,
  MilkyEventTransport,
  ProtocolCapabilities,
  ProtocolClient,
  RecentContactActivity,
} from "./types.js";

const MILKY_MAX_HISTORY_LIMIT = 30;
const RECONNECT_DELAY_MS = 3000;
const MILKY_URI_SCHEME = /^(?:https?|file|base64):\/\//i;

export interface MilkyApiResponse {
  status: "ok" | "failed";
  retcode: number;
  data?: unknown;
  message?: string;
}

export interface MilkyClientOptions {
  endpoint?: string;
  accessToken?: string;
  eventTransport?: MilkyEventTransport;
}

interface MilkyIncomingSegment {
  type: string;
  data?: Record<string, unknown>;
}

interface MilkyFriendEntity {
  user_id?: unknown;
  nickname?: unknown;
  remark?: unknown;
}

interface MilkyGroupEntity {
  group_id?: unknown;
  group_name?: unknown;
  remark?: unknown;
}

interface MilkyGroupMemberEntity {
  user_id?: unknown;
  nickname?: unknown;
  card?: unknown;
  role?: unknown;
}

interface MilkyIncomingMessage {
  message_scene?: unknown;
  peer_id?: unknown;
  message_seq?: unknown;
  sender_id?: unknown;
  time?: unknown;
  segments?: unknown;
  friend?: MilkyFriendEntity;
  group?: MilkyGroupEntity;
  group_member?: MilkyGroupMemberEntity;
}

interface MilkyEventEnvelope {
  time?: unknown;
  self_id?: unknown;
  event_type?: unknown;
  data?: unknown;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function finiteNumber(value: unknown): number | null {
  const num = Number(value);
  return Number.isFinite(num) ? num : null;
}

function positiveInt(value: unknown): number | null {
  const num = Number(value);
  return Number.isSafeInteger(num) && num > 0 ? num : null;
}

function isMilkyUri(value: unknown): value is string {
  return typeof value === "string" && MILKY_URI_SCHEME.test(value.trim());
}

export function resolveMilkyEndpoints(rawEndpoint: string): {
  apiBaseUrl: string;
  eventWsUrl: string;
  eventSseUrl: string;
  displayUrl: string;
} {
  const trimmed = rawEndpoint.trim() || DEFAULT_MILKY_URL;
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed)
    ? trimmed
    : `http://${trimmed}`;
  const parsed = new URL(withScheme);

  const isSecure = parsed.protocol === "https:" || parsed.protocol === "wss:";
  const httpProtocol = isSecure ? "https:" : "http:";
  const wsProtocol = isSecure ? "wss:" : "ws:";

  let basePath = parsed.pathname.replace(/\/+$/, "");
  if (basePath.endsWith("/api")) {
    basePath = basePath.slice(0, -"/api".length);
  } else if (basePath.endsWith("/event")) {
    basePath = basePath.slice(0, -"/event".length);
  }
  basePath = basePath.replace(/\/+$/, "");

  const apiBaseUrl = `${httpProtocol}//${parsed.host}${basePath}/api`;
  const eventSseUrl = `${httpProtocol}//${parsed.host}${basePath}/event`;
  const eventWsUrl = `${wsProtocol}//${parsed.host}${basePath}/event`;
  const displayUrl = `${httpProtocol}//${parsed.host}${basePath}`;

  return { apiBaseUrl, eventWsUrl, eventSseUrl, displayUrl };
}

export function normalizeMilkyIncomingSegment(
  raw: unknown
): MessageSegment | null {
  if (!isRecord(raw) || typeof raw.type !== "string") return null;
  const data = isRecord(raw.data) ? raw.data : {};

  switch (raw.type) {
    case "text":
      return {
        type: "text",
        data: { text: typeof data.text === "string" ? data.text : "" },
      };
    case "mention": {
      const qq = data.user_id !== undefined ? String(data.user_id) : "";
      const name = normalizeDisplayName(data.name);
      return {
        type: "at",
        data: {
          qq,
          ...(name ? { text: name } : {}),
        },
      };
    }
    case "mention_all":
      return {
        type: "at",
        data: { qq: "all", text: "all" },
      };
    case "face":
      return {
        type: "face",
        data: {
          id: data.face_id !== undefined ? String(data.face_id) : "",
          ...(data.is_large === true ? { is_large: true } : {}),
        },
      };
    case "reply": {
      const seq = data.message_seq !== undefined ? String(data.message_seq) : "";
      const senderId = positiveInt(data.sender_id);
      return {
        type: "reply",
        data: {
          id: seq,
          ...(seq ? { message_seq: Number(seq) } : {}),
          ...(senderId !== null ? { sender_id: senderId } : {}),
        },
      };
    }
    case "image": {
      const resourceId = typeof data.resource_id === "string" ? data.resource_id : undefined;
      const tempUrl = typeof data.temp_url === "string" ? data.temp_url : undefined;
      const summary = normalizeDisplayName(data.summary);
      const subType = typeof data.sub_type === "string" ? data.sub_type : undefined;
      const width = finiteNumber(data.width);
      const height = finiteNumber(data.height);
      return {
        type: "image",
        data: {
          ...(tempUrl ? { url: tempUrl } : {}),
          ...(resourceId ? { file: resourceId, resource_id: resourceId } : {}),
          ...(summary ? { summary } : {}),
          ...(subType ? { sub_type: subType } : {}),
          ...(width !== null ? { width } : {}),
          ...(height !== null ? { height } : {}),
        },
      };
    }
    case "record": {
      const resourceId = typeof data.resource_id === "string" ? data.resource_id : undefined;
      const tempUrl = typeof data.temp_url === "string" ? data.temp_url : undefined;
      const duration = finiteNumber(data.duration);
      return {
        type: "record",
        data: {
          ...(tempUrl ? { url: tempUrl } : {}),
          ...(resourceId ? { file: resourceId, resource_id: resourceId } : {}),
          ...(duration !== null ? { duration } : {}),
        },
      };
    }
    case "video": {
      const resourceId = typeof data.resource_id === "string" ? data.resource_id : undefined;
      const tempUrl = typeof data.temp_url === "string" ? data.temp_url : undefined;
      const width = finiteNumber(data.width);
      const height = finiteNumber(data.height);
      const duration = finiteNumber(data.duration);
      return {
        type: "video",
        data: {
          ...(tempUrl ? { url: tempUrl } : {}),
          ...(resourceId ? { file: resourceId, resource_id: resourceId } : {}),
          ...(width !== null ? { width } : {}),
          ...(height !== null ? { height } : {}),
          ...(duration !== null ? { duration } : {}),
        },
      };
    }
    case "file": {
      const fileId = typeof data.file_id === "string" ? data.file_id : undefined;
      const name = normalizeDisplayName(data.file_name);
      const size = finiteNumber(data.file_size);
      return {
        type: "file",
        data: {
          ...(fileId ? { file_id: fileId } : {}),
          ...(name ? { name } : {}),
          ...(size !== null ? { size } : {}),
        },
      };
    }
    case "forward": {
      const forwardId = typeof data.forward_id === "string" ? data.forward_id : "";
      const title = normalizeDisplayName(data.title);
      const summary = normalizeDisplayName(data.summary);
      return {
        type: "forward",
        data: {
          id: forwardId,
          ...(title ? { title } : {}),
          ...(summary ? { summary } : {}),
        },
      };
    }
    case "market_face": {
      const url = typeof data.url === "string" ? data.url : undefined;
      const summary = normalizeDisplayName(data.summary);
      if (url) {
        return {
          type: "image",
          data: {
            url,
            sub_type: "sticker",
            ...(summary ? { summary } : {}),
          },
        };
      }
      return {
        type: "market_face",
        data: { ...(summary ? { summary } : {}) },
      };
    }
    case "light_app": {
      const jsonPayload = typeof data.json_payload === "string" ? data.json_payload : "";
      const appName = normalizeDisplayName(data.app_name);
      return {
        type: "json",
        data: {
          data: jsonPayload,
          ...(appName ? { app_name: appName } : {}),
        },
      };
    }
    case "xml": {
      const xmlPayload = typeof data.xml_payload === "string" ? data.xml_payload : "";
      const serviceId = finiteNumber(data.service_id);
      return {
        type: "xml",
        data: {
          data: xmlPayload,
          ...(serviceId !== null ? { service_id: serviceId } : {}),
        },
      };
    }
    case "markdown":
      return {
        type: "text",
        data: { text: typeof data.content === "string" ? data.content : "" },
      };
    default:
      // Per Milky forward-compatibility rules, unknown incoming segment types
      // degrade to a text segment instead of throwing.
      return {
        type: "text",
        data: { text: `[unsupported:${raw.type}]` },
      };
  }
}

function parseMilkyIncomingSegments(raw: unknown): MessageSegment[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((item) => normalizeMilkyIncomingSegment(item))
    .filter((segment): segment is MessageSegment => segment !== null);
}

function extractReplySenderId(rawSegments: unknown): number | undefined {
  if (!Array.isArray(rawSegments)) return undefined;
  for (const item of rawSegments) {
    if (!isRecord(item) || item.type !== "reply" || !isRecord(item.data)) {
      continue;
    }
    const senderId = positiveInt(item.data.sender_id);
    if (senderId !== null) return senderId;
  }
  return undefined;
}

function extractPlainText(segments: readonly MessageSegment[]): string {
  return segments
    .filter((seg) => seg.type === "text" && typeof seg.data.text === "string")
    .map((seg) => seg.data.text as string)
    .join("");
}

export class MilkyClient implements ProtocolClient {
  readonly protocol = "milky" as const;
  readonly protocolLabel = "Milky";
  readonly capabilities: ProtocolCapabilities = {
    recentContacts: false,
    pinnedContacts: true,
    customFaces: true,
  };

  private ws: WebSocket | null = null;
  private sseAbort: AbortController | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private shouldReconnect = false;
  private selfId = 0;
  private nickname = "";
  private apiBaseUrl: string;
  private eventWsUrl: string;
  private eventSseUrl: string;
  private displayUrl: string;
  private accessToken?: string;
  private eventTransport: MilkyEventTransport;
  private senderNames = new SenderNameResolver();
  private historyNextSeq = new Map<string, number | null>();

  private onMessageCallback: ((msg: ChatMessage) => void) | null = null;
  private onContactsCallback: ((contacts: Contact[]) => void) | null = null;
  private onStatusCallback: ((connected: boolean) => void) | null = null;
  private onSenderNamesChangedCallback: (() => void) | null = null;

  constructor(options: string | MilkyClientOptions = {}) {
    const resolvedOptions: MilkyClientOptions =
      typeof options === "string" ? { endpoint: options } : options;
    const endpoints = resolveMilkyEndpoints(
      resolvedOptions.endpoint ?? process.env.MILKY_URL ?? DEFAULT_MILKY_URL
    );
    this.apiBaseUrl = endpoints.apiBaseUrl;
    this.eventWsUrl = endpoints.eventWsUrl;
    this.eventSseUrl = endpoints.eventSseUrl;
    this.displayUrl = endpoints.displayUrl;
    this.accessToken =
      resolvedOptions.accessToken ??
      (process.env.MILKY_ACCESS_TOKEN?.trim() || undefined);
    this.eventTransport = resolvedOptions.eventTransport ?? "ws";

    logger.info("Milky target", {
      url: this.displayUrl,
      eventTransport: this.eventTransport,
    });
  }

  onMessage(cb: (msg: ChatMessage) => void) {
    this.onMessageCallback = cb;
  }

  onContacts(cb: (contacts: Contact[]) => void) {
    this.onContactsCallback = cb;
  }

  onStatus(cb: (connected: boolean) => void) {
    this.onStatusCallback = cb;
  }

  onSenderNamesChanged(cb: () => void) {
    this.onSenderNamesChangedCallback = cb;
  }

  private notifySenderNamesChanged() {
    this.onSenderNamesChangedCallback?.();
  }

  private updateStatus(connected: boolean) {
    this.onStatusCallback?.(connected);
  }

  private authHeaders(): Record<string, string> {
    return this.accessToken
      ? { Authorization: `Bearer ${this.accessToken}` }
      : {};
  }

  refreshMessageSenderNames(messages: readonly ChatMessage[]): ChatMessage[] {
    return this.senderNames.refreshMessages(messages);
  }

  connect() {
    this.shouldReconnect = true;
    if (this.eventTransport === "sse") {
      void this.openSse();
    } else {
      this.openSocket();
    }
  }

  private scheduleReconnect() {
    if (!this.shouldReconnect) return;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
    }
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (!this.shouldReconnect) return;
      if (this.eventTransport === "sse") {
        void this.openSse();
      } else {
        this.openSocket();
      }
    }, RECONNECT_DELAY_MS);
  }

  private openSocket() {
    if (!this.shouldReconnect) return;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }

    const headers = this.authHeaders();
    const options: Record<string, unknown> = Object.keys(headers).length > 0
      ? { headers }
      : {};

    const ws = new WebSocket(this.eventWsUrl, options);
    this.ws = ws;

    ws.on("open", () => {
      if (this.ws !== ws) return;
      logger.info("Milky WebSocket connected", { url: this.eventWsUrl });
      this.updateStatus(true);
    });

    ws.on("message", (data: Buffer) => {
      if (this.ws !== ws) return;
      try {
        const raw = data.toString();
        logger.debug("Milky WS recv", { raw: raw.slice(0, 500) });
        const event = JSON.parse(raw) as unknown;
        if (isRecord(event)) {
          this.handleEvent(event as MilkyEventEnvelope);
        }
      } catch {
        // Ignore malformed JSON frames.
      }
    });

    ws.on("close", (code) => {
      if (this.ws !== ws) return;
      this.ws = null;
      logger.warn("Milky WebSocket disconnected", { code, url: this.eventWsUrl });
      this.updateStatus(false);
      this.scheduleReconnect();
    });

    ws.on("error", (err) => {
      if (this.ws !== ws) return;
      logger.error("Milky WebSocket error", { error: err.message, url: this.eventWsUrl });
      this.updateStatus(false);
    });
  }

  private async openSse() {
    if (!this.shouldReconnect) return;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }

    const controller = new AbortController();
    this.sseAbort = controller;

    try {
      const response = await fetch(this.eventSseUrl, {
        method: "GET",
        headers: {
          Accept: "text/event-stream",
          ...this.authHeaders(),
        },
        signal: controller.signal,
      });

      if (this.sseAbort !== controller) return;
      if (!response.ok || !response.body) {
        logger.warn("Milky SSE connection failed", {
          status: response.status,
          url: this.eventSseUrl,
        });
        this.updateStatus(false);
        this.scheduleReconnect();
        return;
      }

      logger.info("Milky SSE connected", { url: this.eventSseUrl });
      this.updateStatus(true);

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      let dataLines: string[] = [];

      const flushEvent = () => {
        if (dataLines.length === 0) return;
        const payload = dataLines.join("\n").trim();
        dataLines = [];
        if (!payload) return;
        try {
          const parsed = JSON.parse(payload) as unknown;
          if (isRecord(parsed)) {
            this.handleEvent(parsed as MilkyEventEnvelope);
          }
        } catch {
          // Ignore malformed SSE payloads.
        }
      };

      while (this.sseAbort === controller) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split(/\r?\n/);
        buffer = lines.pop() ?? "";
        for (const line of lines) {
          if (line === "") {
            flushEvent();
          } else if (line.startsWith("data:")) {
            dataLines.push(line.slice(5).trimStart());
          }
        }
      }
      flushEvent();
    } catch (error) {
      if (this.sseAbort !== controller) return;
      logger.error("Milky SSE error", {
        error: error instanceof Error ? error.message : String(error),
        url: this.eventSseUrl,
      });
    } finally {
      if (this.sseAbort === controller) {
        this.sseAbort = null;
        this.updateStatus(false);
        this.scheduleReconnect();
      }
    }
  }

  private handleEvent(event: MilkyEventEnvelope) {
    const selfId = positiveInt(event.self_id);
    if (selfId !== null) this.selfId = selfId;

    if (event.event_type === "message_receive" && isRecord(event.data)) {
      const chatMessage = this.incomingMessageToChatMessage(
        event.data as MilkyIncomingMessage
      );
      if (chatMessage) {
        this.onMessageCallback?.(chatMessage);
      }
      return;
    }

    if (event.event_type === "bot_offline" && isRecord(event.data)) {
      logger.warn("Milky bot offline", { reason: event.data.reason });
    }
  }

  private incomingMessageToChatMessage(
    raw: MilkyIncomingMessage,
    fallbackContact?: Contact
  ): ChatMessage | null {
    const scene =
      typeof raw.message_scene === "string"
        ? raw.message_scene
        : fallbackContact?.type === "group"
          ? "group"
          : "friend";
    const chatType: "private" | "group" = scene === "group" ? "group" : "private";
    const contactId = positiveInt(raw.peer_id) ?? fallbackContact?.id ?? null;
    const senderId = positiveInt(raw.sender_id);
    const seq = finiteNumber(raw.message_seq);

    if (contactId === null || senderId === null || seq === null) {
      logger.warn("Ignored Milky message with invalid routing fields", {
        message_scene: raw.message_scene,
        peer_id: raw.peer_id,
        sender_id: raw.sender_id,
        message_seq: raw.message_seq,
      });
      return null;
    }

    const groupId = chatType === "group" ? contactId : undefined;
    const isMine = this.selfId > 0 && senderId === this.selfId;

    let senderNickname: string | undefined;
    let senderCard: string | undefined;
    let senderRemark: string | undefined;

    if (chatType === "group" && isRecord(raw.group_member)) {
      senderNickname = normalizeDisplayName(raw.group_member.nickname);
      senderCard = normalizeDisplayName(raw.group_member.card);
    } else if (scene === "friend" && senderId === contactId && isRecord(raw.friend)) {
      senderNickname = normalizeDisplayName(raw.friend.nickname);
      senderRemark = normalizeDisplayName(raw.friend.remark);
    } else if (isMine) {
      senderNickname = normalizeDisplayName(this.nickname);
    }

    const segments = parseMilkyIncomingSegments(raw.segments);
    const replySenderId = extractReplySenderId(raw.segments);
    const content = extractPlainText(segments);
    const timeSec = finiteNumber(raw.time) ?? 0;

    return {
      id: seq,
      contactId,
      chatType,
      senderId,
      senderName: this.senderNames.resolve(senderId, groupId, {
        remark: senderRemark,
        nickname: senderNickname,
        card: senderCard,
      }),
      senderNickname,
      senderCard,
      content,
      timestamp: timeSec * 1000,
      isMine,
      group_id: groupId,
      segments,
      ...(replySenderId !== undefined ? { replySenderId } : {}),
    };
  }

  private async resolveOutgoingMediaUri(
    data: Record<string, unknown>
  ): Promise<string | null> {
    if (isMilkyUri(data.uri)) return data.uri.trim();
    if (isMilkyUri(data.file)) return data.file.trim();
    if (isMilkyUri(data.url)) return data.url.trim();

    const resourceId =
      typeof data.resource_id === "string" && data.resource_id.trim()
        ? data.resource_id.trim()
        : typeof data.file === "string" && data.file.trim()
          ? data.file.trim()
          : null;
    if (!resourceId) return null;

    return this.getImageUrl(resourceId);
  }

  private async toMilkyOutgoingSegments(
    content: string | MessageSegment[]
  ): Promise<Array<{ type: string; data: Record<string, unknown> }>> {
    if (typeof content === "string") {
      return content.length > 0
        ? [{ type: "text", data: { text: content } }]
        : [];
    }

    const outgoing: Array<{ type: string; data: Record<string, unknown> }> = [];

    for (const seg of content) {
      const data = isRecord(seg.data) ? seg.data : {};
      switch (seg.type) {
        case "text": {
          const text = typeof data.text === "string" ? data.text : "";
          if (text.length > 0) {
            outgoing.push({ type: "text", data: { text } });
          }
          break;
        }
        case "at":
        case "mention": {
          const rawTarget = data.qq ?? data.user_id;
          if (typeof rawTarget === "string" && rawTarget.trim().toLowerCase() === "all") {
            outgoing.push({ type: "mention_all", data: {} });
            break;
          }
          const userId = positiveInt(rawTarget);
          if (userId !== null) {
            outgoing.push({ type: "mention", data: { user_id: userId } });
          }
          break;
        }
        case "mention_all":
          outgoing.push({ type: "mention_all", data: {} });
          break;
        case "reply": {
          const seq = positiveInt(data.message_seq ?? data.id);
          if (seq !== null) {
            outgoing.push({ type: "reply", data: { message_seq: seq } });
          }
          break;
        }
        case "face": {
          const rawFaceId = data.face_id ?? data.id;
          const faceId =
            typeof rawFaceId === "string" || typeof rawFaceId === "number"
              ? String(rawFaceId).trim()
              : "";
          if (faceId) {
            outgoing.push({
              type: "face",
              data: {
                face_id: faceId,
                ...(data.is_large === true ? { is_large: true } : {}),
              },
            });
          }
          break;
        }
        case "image": {
          const uri = await this.resolveOutgoingMediaUri(data);
          if (uri) {
            const summary = normalizeDisplayName(data.summary);
            outgoing.push({
              type: "image",
              data: {
                uri,
                sub_type: data.sub_type === "sticker" ? "sticker" : "normal",
                ...(summary ? { summary } : {}),
              },
            });
          }
          break;
        }
        case "record": {
          const uri = await this.resolveOutgoingMediaUri(data);
          if (uri) {
            outgoing.push({ type: "record", data: { uri } });
          }
          break;
        }
        case "video": {
          const uri = await this.resolveOutgoingMediaUri(data);
          if (uri) {
            outgoing.push({ type: "video", data: { uri } });
          }
          break;
        }
        case "json":
        case "light_app": {
          const payload =
            typeof data.json_payload === "string"
              ? data.json_payload
              : typeof data.data === "string"
                ? data.data
                : null;
          if (payload) {
            outgoing.push({ type: "light_app", data: { json_payload: payload } });
          }
          break;
        }
        default:
          break;
      }
    }

    return outgoing;
  }

  protected async callApi(
    action: string,
    params?: Record<string, unknown>,
    timeoutMs = 10_000
  ): Promise<MilkyApiResponse> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), Math.max(timeoutMs, 1));
    const url = `${this.apiBaseUrl}/${action}`;

    try {
      logger.debug("Milky API send", {
        action,
        params: JSON.stringify(params ?? {}).slice(0, 200),
      });
      const response = await fetch(url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...this.authHeaders(),
        },
        body: JSON.stringify(params ?? {}),
        signal: controller.signal,
      });

      if (!response.ok) {
        logger.warn("Milky API HTTP error", { action, status: response.status });
        return {
          status: "failed",
          retcode: -response.status,
          message: `HTTP ${response.status}`,
        };
      }

      const json = (await response.json()) as unknown;
      if (!isRecord(json)) {
        return {
          status: "failed",
          retcode: -3,
          message: "Invalid Milky API response",
        };
      }

      return {
        status: json.status === "ok" ? "ok" : "failed",
        retcode: finiteNumber(json.retcode) ?? -1,
        data: json.data,
        ...(typeof json.message === "string" ? { message: json.message } : {}),
      };
    } catch (error) {
      const isAbort = error instanceof Error && error.name === "AbortError";
      logger.warn(isAbort ? "Milky API timed out" : "Milky API call failed", {
        action,
        timeoutMs,
        error: error instanceof Error ? error.message : String(error),
      });
      return {
        status: "failed",
        retcode: isAbort ? -2 : -1,
        message: error instanceof Error ? error.message : String(error),
      };
    } finally {
      clearTimeout(timer);
    }
  }

  async getLoginInfo(): Promise<LoginInfo> {
    const res = await this.callApi("get_login_info");
    if (res.status === "ok" && isRecord(res.data)) {
      const uin = positiveInt(res.data.uin) ?? 0;
      const nickname = typeof res.data.nickname === "string" ? res.data.nickname : "";
      this.selfId = uin;
      this.nickname = nickname;
      logger.info("Milky login info loaded", { uin, nickname });
      return { user_id: uin, nickname };
    }
    logger.warn("Failed to load Milky login info", { retcode: res.retcode });
    return { user_id: 0, nickname: "" };
  }

  getSelfId() {
    return this.selfId;
  }

  getNickname() {
    return this.nickname;
  }

  async getFriendList(): Promise<Contact[]> {
    const res = await this.callApi("get_friend_list", { no_cache: false });
    const rawFriends = isRecord(res.data) && Array.isArray(res.data.friends)
      ? res.data.friends
      : null;
    if (res.status === "ok" && rawFriends) {
      this.senderNames.clearFriendRemarks();
      const list = rawFriends.flatMap((entry) => {
        if (!isRecord(entry)) return [];
        const id = positiveInt(entry.user_id);
        if (id === null) return [];

        const nickname = normalizeDisplayName(entry.nickname) || String(id);
        const remark = normalizeDisplayName(entry.remark);
        if (remark) this.senderNames.setFriendRemark(String(id), remark);

        return [{
          id,
          name: remark || nickname,
          type: "friend" as const,
          ...(remark ? { remark } : {}),
        }];
      });
      this.notifySenderNamesChanged();
      logger.info("Milky friend list loaded", { count: list.length });
      return list;
    }
    logger.warn("Failed to load Milky friend list", { retcode: res.retcode });
    return [];
  }

  async getGroupList(): Promise<Contact[]> {
    const res = await this.callApi("get_group_list", { no_cache: false });
    const rawGroups = isRecord(res.data) && Array.isArray(res.data.groups)
      ? res.data.groups
      : null;
    if (res.status === "ok" && rawGroups) {
      const list = rawGroups.flatMap((entry) => {
        if (!isRecord(entry)) return [];
        const id = positiveInt(entry.group_id);
        if (id === null) return [];
        const groupName = normalizeDisplayName(entry.group_name) || String(id);
        const remark = normalizeDisplayName(entry.remark);
        return [{
          id,
          name: remark || groupName,
          type: "group" as const,
          group_id: id,
          ...(remark ? { remark } : {}),
        }];
      });
      logger.info("Milky group list loaded", { count: list.length });
      return list;
    }
    logger.warn("Failed to load Milky group list", { retcode: res.retcode });
    return [];
  }

  async getGroupMemberList(groupId: number): Promise<GroupMember[]> {
    const res = await this.callApi("get_group_member_list", {
      group_id: groupId,
      no_cache: false,
    });
    const rawMembers = isRecord(res.data) && Array.isArray(res.data.members)
      ? res.data.members
      : null;
    if (res.status !== "ok" || !rawMembers) {
      logger.warn("Failed to load Milky group member list", {
        group_id: groupId,
        retcode: res.retcode,
      });
      return [];
    }

    const list = rawMembers.flatMap((item) => {
      if (!isRecord(item)) return [];
      const rawId = item.user_id;
      if (typeof rawId !== "number" && typeof rawId !== "string") return [];

      const userId = String(rawId);
      const nickname = normalizeDisplayName(item.nickname) || userId;
      const card = normalizeDisplayName(item.card);
      const remark = this.senderNames.getFriendRemark(userId);
      const role = normalizeDisplayName(item.role);
      return [{
        userId,
        nickname,
        ...(card ? { card } : {}),
        ...(remark ? { remark } : {}),
        ...(role ? { role } : {}),
      }];
    });
    this.senderNames.setGroupMembers(groupId, list);
    this.notifySenderNamesChanged();
    logger.info("Milky group member list loaded", {
      group_id: groupId,
      count: list.length,
    });
    return list;
  }

  async getPinnedContacts(): Promise<Contact[]> {
    const res = await this.callApi("get_peer_pins", {});
    if (res.status !== "ok" || !isRecord(res.data)) {
      logger.warn("Milky pinned contacts unavailable", {
        retcode: res.retcode,
      });
      return [];
    }

    const rawFriends = Array.isArray(res.data.friends) ? res.data.friends : [];
    const rawGroups = Array.isArray(res.data.groups) ? res.data.groups : [];
    const friends = rawFriends.flatMap((entry) => {
      if (!isRecord(entry)) return [];
      const id = positiveInt(entry.user_id);
      if (id === null) return [];
      const nickname = normalizeDisplayName(entry.nickname) || String(id);
      const remark = normalizeDisplayName(entry.remark);
      return [{
        id,
        name: remark || nickname,
        type: "friend" as const,
        ...(remark ? { remark } : {}),
      }];
    });
    const groups = rawGroups.flatMap((entry) => {
      if (!isRecord(entry)) return [];
      const id = positiveInt(entry.group_id);
      if (id === null) return [];
      const groupName = normalizeDisplayName(entry.group_name) || String(id);
      const remark = normalizeDisplayName(entry.remark);
      return [{
        id,
        name: remark || groupName,
        type: "group" as const,
        group_id: id,
        ...(remark ? { remark } : {}),
      }];
    });

    const list = [...friends, ...groups];
    logger.info("Milky pinned contacts loaded", {
      count: list.length,
      friends: friends.length,
      groups: groups.length,
    });
    return list;
  }

  async getRecentContactActivity(
    _count: number
  ): Promise<RecentContactActivity[]> {
    return [];
  }

  async getChatHistory(
    contact: Contact,
    count = 20,
    beforeMessageId?: number | string
  ): Promise<ChatMessage[] | null> {
    const scene = contact.type === "group" ? "group" : "friend";
    const targetCount = Math.max(Math.floor(count), 1);

    let cursorSeq: number | undefined;
    if (beforeMessageId !== undefined) {
      const cacheKey = `${scene}:${contact.id}:${String(beforeMessageId)}`;
      if (this.historyNextSeq.has(cacheKey)) {
        const cached = this.historyNextSeq.get(cacheKey);
        if (cached === null || cached === undefined) {
          return [];
        }
        cursorSeq = cached;
      } else {
        const parsed = finiteNumber(beforeMessageId);
        if (parsed !== null) {
          cursorSeq = parsed;
        }
      }
    }

    const collected: ChatMessage[] = [];
    const seenIds = new Set<string>();
    let nextSeq: number | null = null;
    let remaining = targetCount;
    let requestsMade = 0;

    while (remaining > 0) {
      const limit = Math.min(remaining, MILKY_MAX_HISTORY_LIMIT);
      remaining -= limit;
      const params: Record<string, unknown> = {
        message_scene: scene,
        peer_id: contact.id,
        limit,
        ...(cursorSeq !== undefined ? { start_message_seq: cursorSeq } : {}),
      };

      const res = await this.callApi("get_history_messages", params);
      requestsMade += 1;
      const data = isRecord(res.data) ? res.data : null;
      const rawMessages = data && Array.isArray(data.messages) ? data.messages : null;
      if (res.status !== "ok" || !rawMessages) {
        if (requestsMade === 1) {
          logger.warn("Failed to load Milky message history", {
            scene,
            peer_id: contact.id,
            retcode: res.retcode,
          });
          return null;
        }
        break;
      }

      let addedThisPage = 0;
      for (const item of rawMessages) {
        if (!isRecord(item)) continue;
        const message = this.incomingMessageToChatMessage(
          item as MilkyIncomingMessage,
          contact
        );
        if (!message) continue;
        const idKey = String(message.id);
        if (seenIds.has(idKey)) continue;
        seenIds.add(idKey);
        collected.push(message);
        addedThisPage += 1;
      }

      const rawNext = data?.next_message_seq;
      nextSeq = rawNext !== undefined && rawNext !== null ? finiteNumber(rawNext) : null;

      if (nextSeq === null || addedThisPage === 0 || nextSeq === cursorSeq) {
        break;
      }
      cursorSeq = nextSeq;
    }

    collected.sort((a, b) => a.timestamp - b.timestamp);
    if (collected.length > 0) {
      const oldest = collected[0];
      this.historyNextSeq.set(`${scene}:${contact.id}:${String(oldest.id)}`, nextSeq);
    }

    logger.info("Milky message history loaded", {
      scene,
      peer_id: contact.id,
      count: collected.length,
    });
    return collected;
  }

  async getMessageSenderId(
    messageId: string,
    context?: MessageContext
  ): Promise<number | null> {
    if (!context) return null;
    const messageSeq = finiteNumber(messageId);
    if (messageSeq === null) return null;

    const scene = context.chatType === "group" ? "group" : "friend";
    const res = await this.callApi("get_message", {
      message_scene: scene,
      peer_id: context.contactId,
      message_seq: messageSeq,
    });
    const message =
      res.status === "ok" && isRecord(res.data) && isRecord(res.data.message)
        ? res.data.message
        : null;
    const senderId = message ? positiveInt(message.sender_id) : null;
    return senderId;
  }

  async sendMessage(
    chatType: "private" | "group",
    targetId: number,
    content: string | MessageSegment[]
  ): Promise<number | string | null> {
    const outgoing = await this.toMilkyOutgoingSegments(content);
    if (outgoing.length === 0) {
      logger.warn("Milky send skipped (empty outgoing segments)", {
        type: chatType,
        target: targetId,
      });
      return null;
    }

    const action =
      chatType === "private" ? "send_private_message" : "send_group_message";
    const params: Record<string, unknown> = {
      [chatType === "private" ? "user_id" : "group_id"]: targetId,
      message: outgoing,
    };

    const res = await this.callApi(action, params);
    const messageSeq =
      res.status === "ok" && isRecord(res.data)
        ? finiteNumber(res.data.message_seq)
        : null;
    if (messageSeq !== null) {
      logger.info("Milky message sent", {
        message_seq: messageSeq,
        type: chatType,
        target: targetId,
      });
      return messageSeq;
    }
    logger.warn("Milky send message failed", {
      type: chatType,
      target: targetId,
      retcode: res.retcode,
      message: res.message,
    });
    return null;
  }

  async getForwardMessage(
    id: string,
    _inlineContent?: unknown
  ): Promise<ForwardNode[] | null> {
    const res = await this.callApi("get_forwarded_messages", { forward_id: id });
    const rawMessages =
      res.status === "ok" && isRecord(res.data) && Array.isArray(res.data.messages)
        ? res.data.messages
        : null;
    if (!rawMessages) {
      logger.warn("Failed to load Milky forward message", {
        id,
        retcode: res.retcode,
      });
      return null;
    }

    const nodes: ForwardNode[] = rawMessages
      .filter((item): item is Record<string, unknown> => isRecord(item))
      .map((item) => {
        const timeSec = finiteNumber(item.time);
        return {
          senderName: normalizeDisplayName(item.sender_name) || "unknown",
          timestamp: timeSec !== null ? timeSec * 1000 : undefined,
          segments: parseMilkyIncomingSegments(item.segments),
        };
      });

    logger.info("Milky forward message loaded", { id, count: nodes.length });
    return nodes;
  }

  async getImageUrl(file: string): Promise<string | null> {
    const resourceId = file.trim();
    if (!resourceId) return null;
    const res = await this.callApi("get_resource_temp_url", {
      resource_id: resourceId,
    });
    const url =
      res.status === "ok" && isRecord(res.data) && typeof res.data.url === "string"
        ? res.data.url
        : null;
    if (url) {
      logger.info("Milky resource temp URL refreshed", { resourceId });
      return url;
    }
    logger.warn("Failed to refresh Milky resource URL", {
      resourceId,
      retcode: res.retcode,
    });
    return null;
  }

  async getCustomFaces(
    count = DEFAULT_CUSTOM_FACE_COUNT,
    _action?: string
  ): Promise<string[] | null> {
    const res = await this.callApi(
      "get_custom_face_url_list",
      {},
      CUSTOM_FACE_REQUEST_TIMEOUT_MS
    );
    const urls =
      res.status === "ok" && isRecord(res.data) && Array.isArray(res.data.urls)
        ? res.data.urls.filter((item): item is string => typeof item === "string")
        : null;
    if (!urls) {
      logger.info("Milky custom face list unavailable", { retcode: res.retcode });
      return null;
    }
    // Milky returns custom faces from oldest to newest; reverse before truncating
    // so recent faces appear first and are preserved when exceeding `count`.
    const newestFirst = urls.reverse();
    const limited = count > 0 ? newestFirst.slice(0, count) : newestFirst;
    logger.info("Milky custom faces loaded", { count: limited.length });
    return limited;
  }

  disconnect() {
    this.shouldReconnect = false;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.onMessageCallback = null;
    this.onContactsCallback = null;
    this.onStatusCallback = null;
    this.onSenderNamesChangedCallback = null;
    this.ws?.terminate();
    this.ws = null;
    this.sseAbort?.abort();
    this.sseAbort = null;
  }
}
