import React from "react";
import { Box, Text } from "ink";
import type {
  ChatMessage,
  Contact,
  ImageSourceResolver,
  MentionLabelLookup,
} from "../../types.js";
import type { ImageMode } from "../../config.js";
import { compactMessage, getImageReferences } from "../../message-format.js";
import {
  linkifyUrls,
  singleLine,
  textWidth,
  truncateCells,
  wrapCells,
} from "../../terminal-text.js";
import { ImageStrip } from "../ImageStrip.js";
import { MAX_BODY_LINES } from "../message-metrics.js";
import {
  ACCENT,
  BULLET_GLYPH,
  DIM,
  PROMPT_GLYPH,
  RESULT_GLYPH,
  SUCCESS,
} from "./palette.js";

/** `  ⎿  ` — the result connector plus its indentation, five cells wide. */
const RESULT_PREFIX = `  ${RESULT_GLYPH}  `;
const RESULT_INDENT = " ".repeat(5);

function formatTime(ts: number): string {
  const d = new Date(ts);
  const h = d.getHours().toString().padStart(2, "0");
  const m = d.getMinutes().toString().padStart(2, "0");
  return `${h}:${m}`;
}

interface MessageRowProps {
  msg: ChatMessage;
  index: number;
  selfId: number;
  activeSession: Contact | null;
  termWidth: number;
  imagePreviewHeight: number;
  imageMode: ImageMode;
  renderInlineImage: boolean;
  messageGap: number;
  cropTop?: number;
  visibleRows?: number;
  clipped?: boolean;
  replyLookup?: ReadonlyMap<string, ChatMessage>;
  selected?: boolean;
  forwardSegmentId?: boolean;
  mentionLabels?: MentionLabelLookup;
  resolveImageSource?: ImageSourceResolver;
}

/**
 * Renders a QQ message as an agent transcript block.
 *
 * Own messages look like echoed user turns (`> text`); everyone else's look
 * like tool calls (`● name(#id, hh:mm)`) with the body hung under `⎿`.
 * Row heights must stay in sync with `getMessageRowCost`: own messages wrap
 * at `termWidth - 6` with no header, others wrap at `termWidth - 8` plus one
 * header row.
 */
export function MessageRow({
  msg,
  index,
  selfId,
  termWidth,
  imagePreviewHeight,
  imageMode,
  renderInlineImage,
  messageGap,
  cropTop = 0,
  visibleRows,
  clipped = false,
  replyLookup,
  selected = false,
  forwardSegmentId = false,
  mentionLabels,
  resolveImageSource,
}: MessageRowProps) {
  // Matches getMessageRowCost so the scroll math and the rendered row agree.
  const isMine = msg.senderId === selfId || Boolean(msg.isMine);
  const formatOptions = { imageMode, replyLookup, forwardSegmentId, mentionLabels };
  const rawContent = compactMessage(msg, formatOptions);
  const linkedContent =
    compactMessage(msg, { ...formatOptions, terminalLinks: true }) || "(empty)";
  const imageReferences =
    imageMode === "inline" && renderInlineImage ? getImageReferences(msg) : [];

  const renderBody = (width: number) => {
    const lines = wrapCells(rawContent || "(empty)", width, MAX_BODY_LINES);
    return lines.length === 1
      ? [singleLine(linkedContent)]
      : lines.map((line) => linkifyUrls(line));
  };

  if (isMine) {
    const bodyLines = renderBody(Math.max(termWidth - 6, 16));
    const row = (
      <Box
        key={`${msg.id}-${index}`}
        flexDirection="column"
        overflow="hidden"
        marginBottom={messageGap}
      >
        {bodyLines.map((line, lineIndex) => (
          <Text key={lineIndex} color={DIM} wrap="truncate-end">
            {lineIndex === 0 ? `${PROMPT_GLYPH} ` : "  "}
            {line}
          </Text>
        ))}
        {imageReferences.length > 0 && (
          <Box paddingLeft={2} height={imagePreviewHeight} overflow="hidden">
            <ImageStrip
              references={imageReferences}
              width={Math.max(termWidth - 4, 1)}
              height={imagePreviewHeight}
              clipped={clipped}
              resolveSource={resolveImageSource}
            />
          </Box>
        )}
      </Box>
    );

    return clipRow(row, cropTop, visibleRows);
  }

  const sender = msg.senderName || String(msg.senderId);
  const callArgs = `(#${String(msg.id)}, ${formatTime(msg.timestamp)})`;
  // Keep the `(#id, hh:mm)` suffix visible; long names are clipped instead.
  const senderWidth = Math.min(Math.max(termWidth - textWidth(callArgs) - 4, 4), 32);
  const bodyLines = renderBody(Math.max(termWidth - 8, 16));

  const row = (
    <Box
      key={`${msg.id}-${index}`}
      flexDirection="column"
      overflow="hidden"
      marginBottom={messageGap}
    >
      <Box height={1} overflow="hidden">
        <Text wrap="truncate-end">
          <Text color={selected ? ACCENT : SUCCESS}>{`${BULLET_GLYPH} `}</Text>
          <Text bold color={selected ? ACCENT : undefined}>
            {truncateCells(sender, senderWidth)}
          </Text>
          <Text color={DIM}>{callArgs}</Text>
        </Text>
      </Box>
      {bodyLines.map((line, lineIndex) => (
        <Text key={lineIndex} wrap="truncate-end">
          <Text color={DIM}>{lineIndex === 0 ? RESULT_PREFIX : RESULT_INDENT}</Text>
          {line}
        </Text>
      ))}
      {imageReferences.length > 0 && (
        <Box paddingLeft={5} height={imagePreviewHeight} overflow="hidden">
          <ImageStrip
            references={imageReferences}
            width={Math.max(termWidth - 7, 1)}
            height={imagePreviewHeight}
            clipped={clipped}
            resolveSource={resolveImageSource}
          />
        </Box>
      )}
    </Box>
  );

  return clipRow(row, cropTop, visibleRows);
}

function clipRow(
  row: React.ReactElement,
  cropTop: number,
  visibleRows: number | undefined
) {
  if (cropTop <= 0 && visibleRows === undefined) return row;

  return (
    <Box height={Math.max(visibleRows ?? 1, 1)} flexDirection="column" overflow="hidden">
      <Box flexDirection="column" flexShrink={0} marginTop={-Math.max(cropTop, 0)}>
        {row}
      </Box>
    </Box>
  );
}
