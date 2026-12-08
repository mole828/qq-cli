import React from "react";
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { Box, renderToString } from "ink";
import { EmptyState as AgyEmptyState } from "../src/ui/agy/EmptyState.js";
import { MessageRow as AgyMessageRow } from "../src/ui/agy/MessageRow.js";
import { Composer as AgyComposer } from "../src/ui/agy/Composer.js";
import { MessageRow as ClaudeCodeMessageRow } from "../src/ui/claude_code/MessageRow.js";
import { Composer as ClaudeCodeComposer } from "../src/ui/claude_code/Composer.js";
import { MessageRow as QoderMessageRow } from "../src/ui/qoder/MessageRow.js";
import { Composer as QoderComposer } from "../src/ui/qoder/Composer.js";
import { MessageRow as CodexMessageRow } from "../src/ui/codex/MessageRow.js";
import { Composer as CodexComposer } from "../src/ui/codex/Composer.js";
import type { ChatMessage, Contact } from "../src/types.js";

const COLS = 88;
const BG = "#1C1C1C";
const DEFAULT_FG = "#D4D4D4";
const FONT_FAMILY = "Menlo, Monaco, 'SFMono-Regular', Consolas, 'PingFang SC', 'Hiragino Sans GB', monospace";

const STANDARD_COLORS: Record<number, string> = {
  30: "#1C1C1C", 31: "#CC6666", 32: "#6AA874", 33: "#C5A869",
  34: "#5C8EC6", 35: "#A882B8", 36: "#6CA6A6", 37: "#D4D4D4",
  90: "#6E6E73", 91: "#E07A7A", 92: "#86C28A", 93: "#DFC484",
  94: "#7BAEE6", 95: "#C29CD2", 96: "#84C2C2", 97: "#EAEAEA",
};

interface Span {
  text: string;
  fg: string;
  bg: string | null;
  bold: boolean;
  dim: boolean;
  inverse: boolean;
}

function stripOsc(input: string): string {
  return input.replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, "");
}

function parseAnsiLine(rawLine: string): Span[] {
  const line = stripOsc(rawLine);
  const spans: Span[] = [];
  let fg = DEFAULT_FG;
  let bg: string | null = null;
  let bold = false;
  let dim = false;
  let inverse = false;
  const re = /\x1b\[([0-9;]*)m/g;
  let last = 0;
  let match: RegExpExecArray | null;
  while ((match = re.exec(line)) !== null) {
    if (match.index > last) {
      spans.push({ text: line.slice(last, match.index), fg, bg, bold, dim, inverse });
    }
    const codes = (match[1] || "0").split(";").map((n) => Number.parseInt(n || "0", 10));
    for (let i = 0; i < codes.length; i++) {
      const c = codes[i];
      if (c === 0) {
        fg = DEFAULT_FG; bg = null; bold = false; dim = false; inverse = false;
      } else if (c === 1) bold = true;
      else if (c === 2) dim = true;
      else if (c === 7) inverse = true;
      else if (c === 22) { bold = false; dim = false; }
      else if (c === 27) inverse = false;
      else if (c === 39) fg = DEFAULT_FG;
      else if (c === 49) bg = null;
      else if (c === 38 && codes[i + 1] === 2) {
        fg = `#${[codes[i + 2], codes[i + 3], codes[i + 4]].map((v) => (v ?? 0).toString(16).padStart(2, "0")).join("")}`;
        i += 4;
      } else if (c === 48 && codes[i + 1] === 2) {
        bg = `#${[codes[i + 2], codes[i + 3], codes[i + 4]].map((v) => (v ?? 0).toString(16).padStart(2, "0")).join("")}`;
        i += 4;
      } else if (STANDARD_COLORS[c]) {
        fg = STANDARD_COLORS[c];
      } else if (c >= 40 && c <= 47 && STANDARD_COLORS[c - 10]) {
        bg = STANDARD_COLORS[c - 10];
      }
    }
    last = re.lastIndex;
  }
  if (last < line.length) {
    spans.push({ text: line.slice(last), fg, bg, bold, dim, inverse });
  }
  return spans;
}

function charCells(ch: string): number {
  const code = ch.codePointAt(0) ?? 0;
  if (
    (code >= 0x1100 && code <= 0x115f) ||
    (code >= 0x2e80 && code <= 0xa4cf) ||
    (code >= 0xac00 && code <= 0xd7a3) ||
    (code >= 0xf900 && code <= 0xfaff) ||
    (code >= 0xfe10 && code <= 0xfe6f) ||
    (code >= 0xff00 && code <= 0xff60) ||
    (code >= 0xffe0 && code <= 0xffe6)
  ) return 2;
  return 1;
}

function textCells(text: string): number {
  let width = 0;
  for (const ch of text) width += charCells(ch);
  return width;
}

function esc(s: string): string {
  return s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

function ansiToSvg(ansi: string, title: string): string {
  const lines = ansi.split("\n");
  // Menlo at 13px has exact advance ~7.83px per ASCII cell; 8.0px keeps borders
  // aligned without clipping the right margin across macOS/Linux/GitHub renderers.
  const cellW = 8.0;
  const lineH = 20;
  const padX = 20;
  const padY = 18;
  const headerH = 30;
  const width = Math.ceil(COLS * cellW + padX * 2);
  const height = Math.ceil(headerH + lines.length * lineH + padY * 2);

  const bgRects: string[] = [];
  const fgElems: string[] = [];

  lines.forEach((rawLine, rowIdx) => {
    const spans = parseAnsiLine(rawLine);
    let col = 0;
    const cellTop = headerH + padY + rowIdx * lineH;
    const baseline = cellTop + 14.5;

    for (const span of spans) {
      const effectiveFg = span.inverse ? (span.bg ?? BG) : span.fg;
      const effectiveBg = span.inverse ? span.fg : span.bg;

      // Render half-block pixels (▀ / ▄) as exact seamless rects.
      if (/^[▀▄]+$/.test(span.text)) {
        for (const ch of span.text) {
          const x = padX + col * cellW;
          if (effectiveBg) {
            bgRects.push(
              `<rect x="${x.toFixed(1)}" y="${cellTop.toFixed(1)}" width="${(cellW + 0.3).toFixed(1)}" height="${(lineH + 0.3).toFixed(1)}" fill="${effectiveBg}" />`
            );
          }
          const halfY = ch === "▀" ? cellTop : cellTop + lineH / 2;
          fgElems.push(
            `<rect x="${x.toFixed(1)}" y="${halfY.toFixed(1)}" width="${(cellW + 0.3).toFixed(1)}" height="${(lineH / 2 + 0.3).toFixed(1)}" fill="${effectiveFg}" />`
          );
          col += 1;
        }
        continue;
      }

      const spanCells = textCells(span.text);
      if (effectiveBg) {
        bgRects.push(
          `<rect x="${(padX + col * cellW).toFixed(1)}" y="${cellTop.toFixed(1)}" width="${(spanCells * cellW + 0.4).toFixed(1)}" height="${lineH}" fill="${effectiveBg}" />`
        );
      }

      // Render box-drawing borders (─, │, ╭─╮, ╰─╯) as crisp vector paths so
      // rounded boxes align identically across every browser and font metric.
      if (/^─+$/.test(span.text)) {
        const x1 = padX + col * cellW;
        const x2 = x1 + spanCells * cellW;
        const midY = cellTop + lineH / 2;
        const opacity = span.dim ? ' opacity="0.55"' : "";
        fgElems.push(
          `<line x1="${x1.toFixed(1)}" y1="${midY.toFixed(1)}" x2="${x2.toFixed(1)}" y2="${midY.toFixed(1)}" stroke="${effectiveFg}" stroke-width="1"${opacity} />`
        );
        col += spanCells;
        continue;
      }

      if (span.text === "│") {
        const xMid = padX + col * cellW + cellW / 2;
        const opacity = span.dim ? ' opacity="0.55"' : "";
        fgElems.push(
          `<line x1="${xMid.toFixed(1)}" y1="${cellTop.toFixed(1)}" x2="${xMid.toFixed(1)}" y2="${(cellTop + lineH).toFixed(1)}" stroke="${effectiveFg}" stroke-width="1"${opacity} />`
        );
        col += 1;
        continue;
      }

      if (/^╭─+╮$/.test(span.text) || /^╰─+╯$/.test(span.text)) {
        const isTop = span.text.startsWith("╭");
        const xLeft = padX + col * cellW + cellW / 2;
        const xRight = padX + (col + spanCells - 1) * cellW + cellW / 2;
        const yMid = cellTop + lineH / 2;
        const yEdge = isTop ? cellTop + lineH : cellTop;
        const r = 4;
        const yCorner = isTop ? yMid + r : yMid - r;
        const opacity = span.dim ? ' opacity="0.55"' : "";
        fgElems.push(
          `<path d="M ${xLeft.toFixed(1)},${yEdge.toFixed(1)} L ${xLeft.toFixed(1)},${yCorner.toFixed(1)} Q ${xLeft.toFixed(1)},${yMid.toFixed(1)} ${(xLeft + r).toFixed(1)},${yMid.toFixed(1)} L ${(xRight - r).toFixed(1)},${yMid.toFixed(1)} Q ${xRight.toFixed(1)},${yMid.toFixed(1)} ${xRight.toFixed(1)},${yCorner.toFixed(1)} L ${xRight.toFixed(1)},${yEdge.toFixed(1)}" fill="none" stroke="${effectiveFg}" stroke-width="1"${opacity} />`
        );
        col += spanCells;
        continue;
      }

      // Split leading spaces out so right-aligned spans start at exact column x.
      const leadingMatch = span.text.match(/^ +/);
      const leadingSpaces = leadingMatch ? leadingMatch[0].length : 0;
      const trimmed = span.text.slice(leadingSpaces);
      if (trimmed.trim().length > 0) {
        const x = padX + (col + leadingSpaces) * cellW;
        const opacity = span.dim ? ' opacity="0.58"' : "";
        const weight = span.bold ? ' font-weight="600"' : "";
        fgElems.push(
          `<text x="${x.toFixed(1)}" y="${baseline.toFixed(1)}" fill="${effectiveFg}"${weight}${opacity} xml:space="preserve">${esc(trimmed)}</text>`
        );
      }
      col += spanCells;
    }
  });

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
  <rect width="${width}" height="${height}" rx="10" fill="${BG}" stroke="#2F2F2F" stroke-width="1"/>
  <circle cx="20" cy="15" r="4.5" fill="#3A3A3A"/>
  <circle cx="35" cy="15" r="4.5" fill="#3A3A3A"/>
  <circle cx="50" cy="15" r="4.5" fill="#3A3A3A"/>
  <text x="${width / 2}" y="19" fill="#6E6E73" font-family="${FONT_FAMILY}" font-size="11.5" text-anchor="middle">${esc(title)}</text>
  <line x1="0" y1="${headerH}" x2="${width}" y2="${headerH}" stroke="#2A2A2A" stroke-width="1"/>
  <g font-family="${FONT_FAMILY}" font-size="13">
    ${bgRects.join("\n    ")}
    ${fgElems.join("\n    ")}
  </g>
</svg>\n`;
}

const session: Contact = { id: 1001, type: "group", name: "backend-sync" };

// Fixed UTC+8 afternoon timestamps (14:10–14:14 local) using sanitized mock content.
const mockMessages: ChatMessage[] = [
  {
    id: "4101",
    contactId: 1001,
    chatType: "group",
    senderId: 201,
    senderName: "lin-dev",
    content: "早，昨晚那个构建缓存的 PR 合并了吗？",
    timestamp: new Date(2026, 11, 8, 14, 10).getTime(),
    isMine: false,
    segments: [{ type: "text", data: { text: "早，昨晚那个构建缓存的 PR 合并了吗？" } }],
  },
  {
    id: "4102",
    contactId: 1001,
    chatType: "group",
    senderId: 1,
    senderName: "me",
    content: "刚合了，跑了一遍全量单测都是绿的",
    timestamp: new Date(2026, 11, 8, 14, 11).getTime(),
    isMine: true,
    segments: [{ type: "text", data: { text: "刚合了，跑了一遍全量单测都是绿的" } }],
  },
  {
    id: "4103",
    contactId: 1001,
    chatType: "group",
    senderId: 202,
    senderName: "chen-ops",
    content: "[image] 看一下监控面板，内存曲线稳住了",
    timestamp: new Date(2026, 11, 8, 14, 12).getTime(),
    isMine: false,
    segments: [
      { type: "image", data: { file: "metrics.png" } },
      { type: "text", data: { text: " 看一下监控面板，内存曲线稳住了" } },
    ],
  },
  {
    id: "4104",
    contactId: 1001,
    chatType: "group",
    senderId: 203,
    senderName: "zhou",
    content: "下午发布窗口定了三点，有问题提前在群里说",
    timestamp: new Date(2026, 11, 8, 14, 13).getTime(),
    isMine: false,
    segments: [{ type: "text", data: { text: "下午发布窗口定了三点，有问题提前在群里说" } }],
  },
  {
    id: "4105",
    contactId: 1001,
    chatType: "group",
    senderId: 1,
    senderName: "me",
    content: "收到，我这边准备好了",
    timestamp: new Date(2026, 11, 8, 14, 14).getTime(),
    isMine: true,
    segments: [{ type: "text", data: { text: "收到，我这边准备好了" } }],
  },
];

const composerProps = {
  parts: [],
  cursorOffset: 0,
  onChange() {},
  onCursorChange() {},
  onSubmit() {},
  onPaste() { return false; },
  helpMode: false,
  modalMode: false,
  forwardMode: false,
  activeSession: session,
  statusMsg: "",
  replyTarget: null,
  connected: true,
  unreadTotal: 2,
  mentionTotal: 1,
  termWidth: COLS,
  imageMode: "off" as const,
};

function renderChatScene(
  MessageRowComp: typeof AgyMessageRow,
  ComposerComp: typeof AgyComposer,
  messageGap: number
) {
  return renderToString(
    React.createElement(
      Box,
      { flexDirection: "column", width: COLS },
      ...mockMessages.map((msg, i) =>
        React.createElement(MessageRowComp, {
          key: msg.id,
          msg,
          index: i,
          selfId: 1,
          activeSession: session,
          termWidth: COLS,
          imagePreviewHeight: 0,
          imageMode: "off",
          renderInlineImage: false,
          messageGap,
        })
      ),
      React.createElement(ComposerComp, composerProps)
    ),
    { columns: COLS }
  );
}

const outDir = resolve("docs/previews");
mkdirSync(outDir, { recursive: true });

const agyWelcome = renderToString(
  React.createElement(
    Box,
    { flexDirection: "column", width: COLS },
    React.createElement(AgyEmptyState, { activeSession: null, connected: true, termWidth: COLS }),
    React.createElement(Box, { height: 2 }),
    React.createElement(AgyComposer, {
      ...composerProps,
      activeSession: null,
      unreadTotal: 0,
      mentionTotal: 0,
    })
  ),
  { columns: COLS }
);

const outputs: Array<[string, string, string]> = [
  ["ui-agy.svg", "qq-cli · agy (default)", renderChatScene(AgyMessageRow, AgyComposer, 1)],
  ["ui-agy-welcome.svg", "qq-cli · agy (welcome)", agyWelcome],
  ["ui-claude-code.svg", "qq-cli · claude_code", renderChatScene(ClaudeCodeMessageRow, ClaudeCodeComposer, 1)],
  ["ui-qoder.svg", "qq-cli · qoder", renderChatScene(QoderMessageRow, QoderComposer, 1)],
  ["ui-codex.svg", "qq-cli · codex", renderChatScene(CodexMessageRow, CodexComposer, 1)],
];

for (const [filename, title, ansi] of outputs) {
  writeFileSync(resolve(outDir, filename), ansiToSvg(ansi, title), "utf8");
  console.log(`Generated docs/previews/${filename}`);
}
