import type {
  ChatMessage,
  ImageReference,
  MentionLabelLookup,
  MessageSegment,
} from "./types.js";
import type { ImageMode } from "./config.js";
import {
  isWebUrl,
  stripUnsafeTerminalControls,
  terminalLink,
} from "./terminal-text.js";

import { getImageFormat } from "./image-format.js";

interface CompactOptions {
  imageMode?: ImageMode;
  terminalLinks?: boolean;
  forwardMessageId?: boolean;
  forwardSegmentId?: boolean;
  replyLookup?: ReadonlyMap<string, ChatMessage>;
  mentionLabels?: MentionLabelLookup;
}

export function decodeCQValue(value: string) {
  return value
    .replace(/&#91;/g, "[")
    .replace(/&#93;/g, "]")
    .replace(/&#44;/g, ",")
    .replace(/&amp;/g, "&");
}

function parseCQAttrs(attrs: string) {
  const data = new Map<string, string>();
  for (const pair of attrs.slice(1).split(",")) {
    const eq = pair.indexOf("=");
    if (eq > 0) {
      data.set(pair.slice(0, eq), decodeCQValue(pair.slice(eq + 1)));
    }
  }

  return Object.fromEntries(data);
}

function stringAttrs(data: Record<string, unknown>) {
  return Object.fromEntries(
    Object.entries(data).filter(
      (entry): entry is [string, string] => typeof entry[1] === "string"
    )
  );
}

export function getImageSource(data: Record<string, string>) {
  const source = data.url || data.file || data.path;
  if (!source) return null;
  // Some OneBot implementations return array-format segment values with CQ/HTML
  // escaping still applied. Decode at the resource boundary so signed QQ CDN
  // query strings such as `...?appid=...&fileid=...` remain valid.
  return decodeCQValue(decodeCQValue(source));
}

export function getImageReferences(msg: ChatMessage) {
  const references: ImageReference[] = [];

  if (msg.segments?.length) {
    for (const seg of msg.segments) {
      if (seg.type !== "image") continue;
      const data = stringAttrs(seg.data);
      const source = getImageSource(data);
      if (source) {
        references.push({
          source,
          ...(data.file ? { file: data.file } : {}),
        });
      }
    }

    if (references.length > 0) return references;
  }

  for (const match of msg.content.matchAll(/\[CQ:image((?:,[^\]]*)?)\]/g)) {
    const data = parseCQAttrs(match[1]);
    const source = getImageSource(data);
    if (source) {
      references.push({
        source,
        ...(data.file ? { file: data.file } : {}),
      });
    }
  }

  return references;
}

export function getImageSources(msg: ChatMessage) {
  return getImageReferences(msg).map(({ source }) => source);
}

export function getForwardSegmentId(segment: MessageSegment): string | null {
  if (segment.type !== "forward") return null;

  const rawId = segment.data.id ?? segment.data.message_id;
  if (typeof rawId === "string" && rawId.trim().length > 0) {
    return rawId.trim();
  }
  if (typeof rawId === "number" && Number.isFinite(rawId)) {
    return String(rawId);
  }
  return null;
}

export function getForwardIdsFromText(raw: string): string[] {
  const text = decodeCQValue(raw);
  return Array.from(text.matchAll(/\[CQ:forward((?:,[^\]]*)?)\]/g)).flatMap(
    (match) => {
      const data = parseCQAttrs(match[1]);
      const id = data.id || data.message_id;
      return id?.trim() ? [id.trim()] : [];
    }
  );
}

function mentionTargetMatches(
  value: unknown,
  selfId: number,
  includeAll: boolean
) {
  if (!Number.isFinite(selfId) || selfId <= 0) return false;

  const target = typeof value === "string"
    ? value.trim()
    : typeof value === "number" && Number.isFinite(value)
      ? String(value)
      : "";
  return target === String(selfId) ||
    (includeAll && target.toLowerCase() === "all");
}

function rawMessageMentionsUser(raw: string, selfId: number, includeAll: boolean) {
  return Array.from(raw.matchAll(/\[CQ:at((?:,[^\]]*)?)\]/gi)).some((match) => {
    const data = parseCQAttrs(match[1]);
    return mentionTargetMatches(data.qq, selfId, includeAll);
  });
}

export function getReplyMessageId(msg: ChatMessage): string | null {
  const normalizeId = (value: unknown) => {
    if (typeof value === "string") return value.trim() || null;
    if (typeof value === "number" && Number.isFinite(value)) return String(value);
    return null;
  };
  for (const segment of msg.segments || []) {
    if (segment.type.toLowerCase() === "reply") {
      const id = normalizeId(segment.data.id ?? segment.data.message_seq);
      if (id !== null) return id;
    }
  }
  const texts = [msg.content, ...(msg.segments || []).flatMap((segment) =>
    segment.type.toLowerCase() === "text" && typeof segment.data.text === "string"
      ? [segment.data.text] : []
  )];
  for (const text of texts) {
    for (const match of text.matchAll(/\[CQ:reply((?:,[^\]]*)?)\]/gi)) {
      const id = normalizeId(parseCQAttrs(match[1]).id);
      if (id !== null) return id;
    }
  }
  return null;
}

export type MentionReason = "at" | "reply" | "at_all";

function messageHasAtTarget(
  msg: ChatMessage,
  selfId: number,
  includeAll: boolean
) {
  const structuredMention = msg.segments?.some((segment) => {
    const type = segment.type.toLowerCase();
    if (
      type === "at" &&
      mentionTargetMatches(segment.data.qq, selfId, includeAll)
    ) {
      return true;
    }
    return type === "text" &&
      typeof segment.data.text === "string" &&
      rawMessageMentionsUser(segment.data.text, selfId, includeAll);
  });

  return Boolean(structuredMention) ||
    rawMessageMentionsUser(msg.content, selfId, includeAll);
}

export function getMessageMentionReason(
  msg: ChatMessage,
  selfId: number,
  options?: { includeAll?: boolean }
): MentionReason | null {
  if (!Number.isFinite(selfId) || selfId <= 0) return null;
  if (messageHasAtTarget(msg, selfId, false)) return "at";
  if (msg.replySenderId === selfId) return "reply";
  if (options?.includeAll && messageHasAtTarget(msg, selfId, true)) {
    return "at_all";
  }
  return null;
}

export function messageMentionsUser(
  msg: ChatMessage,
  selfId: number,
  options?: { includeAll?: boolean }
) {
  return getMessageMentionReason(msg, selfId, options) !== null;
}

export function compactCQ(raw: string, options?: CompactOptions): string {
  return stripUnsafeTerminalControls(raw).replace(
    /\[CQ:([^,\]]+)((?:,[^\]]*)?)\]/g,
    (_, type: string, attrs: string) => {
      const data = parseCQAttrs(attrs);

      return compactSegment(
        type,
        data,
        options?.imageMode ?? "off",
        options?.terminalLinks ?? false,
        options?.replyLookup,
        options?.mentionLabels
      );
    }
  );
}

export function isStickerImage(data: Record<string, unknown>): boolean {
  const rawSubType = data.sub_type ?? data.subType;
  if (typeof rawSubType === "number") return rawSubType === 1;
  if (typeof rawSubType === "string") {
    const normalized = rawSubType.trim().toLowerCase();
    return normalized === "sticker" || normalized === "1";
  }
  return false;
}

const GENERIC_IMAGE_SUMMARIES = new Set([
  "[图片]",
  "图片",
  "[动画表情]",
  "动画表情",
  "[表情]",
  "表情",
  "[image]",
  "image",
  "[sticker]",
  "sticker",
]);

function meaningfulImageSummary(summary?: string): string | undefined {
  const trimmed = summary?.trim();
  if (!trimmed) return undefined;
  if (GENERIC_IMAGE_SUMMARIES.has(trimmed.toLowerCase())) return undefined;
  return trimmed;
}

export function imageToken(data: Record<string, unknown>, _imageMode: ImageMode) {
  const attrs = stringAttrs(data);
  const source = getImageSource(attrs);
  const format = source ? getImageFormat(source) : undefined;
  const sticker = isStickerImage(data);
  const kind = sticker ? "sticker" : "image";
  if (format) return `[${kind}, ${format}]`;

  const summary = meaningfulImageSummary(attrs.summary);
  if (!summary) return `[${kind}]`;
  if (sticker) {
    const label = summary.replace(/^\[(.*)\]$/, "$1").trim();
    return label ? `[sticker: ${label}]` : "[sticker]";
  }
  return summary;
}

function resourceEntry(
  data: Record<string, string>,
  keys: string[] = ["url", "file", "path", "href"]
) {
  for (const key of keys) {
    if (data[key]) return [key, data[key]] as const;
  }
  return null;
}

function quoteTagValue(value: string) {
  return stripUnsafeTerminalControls(value)
    .replace(/\\/g, "\\\\")
    .replace(/"/g, '\\"');
}

function objectValue(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

function stringValue(value: unknown) {
  return typeof value === "string" && value.trim() ? value.trim() : "";
}

function structuredTag(
  type: string,
  attrs: Array<[string, string]>
) {
  const values = attrs
    .filter(([, value]) => value)
    .map(([key, value]) => `${key}="${quoteTagValue(value)}"`);
  return values.length ? `[${type},${values.join(",")}]` : `[${type}]`;
}

function resourceTag(
  type: string,
  data: Record<string, string>,
  keys?: string[]
) {
  const entry = resourceEntry(data, keys);
  if (!entry) return `[${type}]`;
  const [key, value] = entry;
  return `[${type},${key}="${quoteTagValue(value)}"]`;
}

function shareTag(data: Record<string, string>, terminalLinks = false) {
  if (terminalLinks && data.url && isWebUrl(data.url)) {
    return terminalLink(
      data.title ? `[share] ${data.title}` : "[share]",
      data.url,
      true
    );
  }

  const attrs = (data.title ? ["title"] : ["url"])
    .filter((key) => data[key])
    .map((key) => `${key}="${quoteTagValue(data[key])}"`);
  return attrs.length ? `[share,${attrs.join(",")}]` : "[share]";
}

function compactBilibiliJson(
  payload: Record<string, unknown>,
  terminalLinks = false
) {
  const meta = objectValue(payload.meta);
  const detail = objectValue(meta?.detail_1);
  if (!detail) return null;

  const title = stringValue(detail.desc);
  const appTitle = stringValue(detail.title);
  const prompt = stringValue(payload.prompt)
    .replace(/^\[(?:QQ小程序|分享)\]/, "")
    .trim();
  const cardTitle = title || (prompt && prompt !== appTitle ? prompt : "");
  const url =
    stringValue(detail.qqdocurl) ||
    stringValue(detail.jumpUrl) ||
    stringValue(detail.url);
  const isBilibili =
    stringValue(detail.appid) === "1109937557" ||
    appTitle === "哔哩哔哩" ||
    /(?:^|\.)b23\.tv\//i.test(url);
  if (!isBilibili) return null;

  const tag = structuredTag("bilibili", [
    ["title", cardTitle],
    ["url", url],
  ]);
  return terminalLinks && url && isWebUrl(url)
    ? terminalLink(tag, url, true)
    : tag;
}

function compactNewsJson(data: Record<string, string>, terminalLinks = false) {
  if (!data.data) return "[json]";

  try {
    const payload = JSON.parse(data.data) as unknown;
    if (!payload || typeof payload !== "object") return "[json]";

    const payloadObject = objectValue(payload);
    if (!payloadObject) return "[json]";

    const bilibili = compactBilibiliJson(payloadObject, terminalLinks);
    if (bilibili) return bilibili;

    const meta = payloadObject.meta;
    if (!meta || typeof meta !== "object") return "[json]";

    const news = (meta as { news?: unknown }).news;
    if (!news || typeof news !== "object") return "[json]";

    const { title, jumpUrl } = news as {
      title?: unknown;
      jumpUrl?: unknown;
    };
    const shareData = {
      ...(typeof title === "string" ? { title } : {}),
      ...(typeof jumpUrl === "string" ? { url: jumpUrl } : {}),
    };
    return shareData.title || shareData.url
      ? shareTag(shareData, terminalLinks)
      : "[json]";
  } catch {
    return "[json]";
  }
}

function compactSegment(
  type: string,
  rawData: Record<string, unknown>,
  imageMode: ImageMode,
  terminalLinks = false,
  replyLookup?: ReadonlyMap<string, ChatMessage>,
  mentionLabels?: MentionLabelLookup
): string {
  const data = stringAttrs(rawData);
  const resource = resourceEntry(data);
  const resourceUrl = resource?.[1];
  if (
    terminalLinks &&
    type !== "text" &&
    type !== "share" &&
    resourceUrl &&
    isWebUrl(resourceUrl)
  ) {
    const label = type === "record" ? "voice" : type;
    return terminalLink(type === "image" ? imageToken(rawData, imageMode) : `[${label}]`, resourceUrl, true);
  }

  switch (type) {
    case "text":
      return data.text
        ? compactCQ(data.text, { imageMode, terminalLinks, mentionLabels })
        : "";
    case "image":
      return stripUnsafeTerminalControls(imageToken(rawData, imageMode));
    case "record":
      return "[voice]";
    case "video":
      return "[video]";
    case "url":
      return stripUnsafeTerminalControls(resourceTag("url", data, ["url", "href", "text"]));
    case "share":
      return shareTag(data, terminalLinks);
    case "json":
      return compactNewsJson(data, terminalLinks);
    case "reply":
      return stripUnsafeTerminalControls(replyToken(data, replyLookup, imageMode, mentionLabels));
    case "at": {
      const qq = data.qq || (typeof rawData.qq === "number" ? String(rawData.qq) : "");
      const text = data.text?.trim();
      const label = mentionLabels?.get(qq)?.trim();
      if (label && label !== qq) return stripUnsafeTerminalControls(`@${label.replace(/^@+/, "")}`);
      if (text && text !== `@${qq}` && text !== qq) {
        return stripUnsafeTerminalControls(text.startsWith("@") ? text : `@${text}`);
      }
      return stripUnsafeTerminalControls(`@${qq || "user"}`);
    }
    case "face":
      return "[face]";
    case "file":
      return stripUnsafeTerminalControls(data.name ? `[file: ${data.name}]` : "[file]");
    case "forward": {
      const id = data.id || data.message_id;
      return stripUnsafeTerminalControls(id ? `[forward #${id}]` : "[forward]");
    }
    default:
      return stripUnsafeTerminalControls(`[${type}]`);
  }
}

function replyToken(
  data: Record<string, string>,
  replyLookup: ReadonlyMap<string, ChatMessage> | undefined,
  imageMode: ImageMode,
  mentionLabels?: MentionLabelLookup
) {
  const id = data.id || data.message_id || data.message_seq;
  if (!id) return "[reply]";

  const target = replyLookup?.get(String(id));
  if (!target) return `[reply #${id}]`;

  const previewMessage = target.segments?.length
    ? { ...target, segments: target.segments.filter((seg) => seg.type !== "reply") }
    : target;
  const content = compactMessage(previewMessage, { imageMode, mentionLabels })
    .replace(/\s+/g, " ")
    .trim();
  const chars = Array.from(content);
  const excerpt = chars.slice(0, 5).join("") + (chars.length > 5 ? "…" : "");
  const sender = target.senderName || String(target.senderId);

  return excerpt
    ? `[reply #${id} ${sender}: ${excerpt}]`
    : `[reply #${id} ${sender}]`;
}

export function compactMessage(
  msg: ChatMessage,
  options?: CompactOptions
) {
  const imageMode = options?.imageMode ?? "off";
  if (msg.segments?.length) {
    const parts = msg.segments.map((seg) =>
      seg.type === "forward"
        ? options?.forwardMessageId === false
          ? "[forward]"
          : (() => {
              const id = options?.forwardSegmentId
                ? getForwardSegmentId(seg)
                : String(msg.id);
              const safeId = id ? stripUnsafeTerminalControls(id) : "";
              return safeId ? `[forward #${safeId}]` : "[forward]";
            })()
        : compactSegment(
            seg.type,
            seg.data,
            imageMode,
            options?.terminalLinks ?? false,
            options?.replyLookup,
            options?.mentionLabels
          )
    );
    return parts.join(" ");
  }

  return compactCQ(msg.content, {
    imageMode,
    terminalLinks: options?.terminalLinks,
    replyLookup: options?.replyLookup,
    mentionLabels: options?.mentionLabels,
  });
}
