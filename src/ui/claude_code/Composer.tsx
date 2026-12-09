import { isCompleteCommand, type CompletionItem } from "../../completion.js";
import { CompletionPanel } from "./CompletionPanel.js";
import React from "react";
import { Box, Text } from "ink";
import { composerText, type ComposerPart } from "../../composer-draft.js";
import { getComposerInputLayout } from "../../composer-layout.js";
import type { ImageMode } from "../../config.js";
import type { Contact, InlineInsertItem, ReplyTarget } from "../../types.js";
import { singleLine, textWidth, truncateCells } from "../../terminal-text.js";
import {
  getComposerBoxWidth,
  getComposerInputWidth,
  getComposerRows,
} from "../layout.js";
import { InlineInsertPanel } from "./InlineInsertPanel.js";
import { PasteAwareTextInput } from "../PasteAwareTextInput.js";
import {
  ACCENT,
  BORDER,
  DIM,
  ERROR,
  PROMPT_GLYPH,
  SPARK_GLYPH,
  WARN,
} from "./palette.js";

interface ComposerProps {
  parts: ComposerPart[];
  cursorOffset: number;
  onChange: (parts: ComposerPart[], cursorOffset: number) => void;
  onCursorChange: (cursorOffset: number) => void;
  onSubmit: () => void;
  onPaste: (value: string, cursorOffset: number) => boolean;
  helpMode: boolean;
  modalMode: boolean;
  facesMode?: boolean;
  forwardMode: boolean;
  activeSession: Contact | null;
  statusMsg: string;
  replyTarget: ReplyTarget | null;
  connected: boolean;
  unreadTotal: number;
  mentionTotal: number;
  termWidth: number;
  imageMode: ImageMode;
  completionItems?: CompletionItem[];
  completionHighlight?: number;
  inlinePickerOpen?: boolean;
  inlinePickerQuery?: string;
  inlinePickerItems?: InlineInsertItem[];
  inlinePickerHighlight?: number;
  inlinePickerLoading?: boolean;
  protocolLabel?: string;
}

const TRANSIENT_STATUS = /loading|reloading|failed|unavailable|unknown|usage:|clipboard|attach|send|not found/i;
const ERROR_STATUS = /fail|unavailable|unknown|usage:|not found/i;

/**
 * Row budget (matches getComposerRows): activity line, rounded box (input
 * rows + two borders), footer; pickers add INLINE_PICKER_ROWS under the box.
 *
 * The box spans the full terminal width so that border + padding + prompt
 * leave exactly getComposerInputWidth() cells for the input.
 */
export function Composer({
  parts,
  cursorOffset,
  onChange,
  onCursorChange,
  onSubmit,
  onPaste,
  helpMode,
  modalMode,
  facesMode = false,
  forwardMode,
  activeSession,
  statusMsg,
  replyTarget,
  connected,
  unreadTotal,
  mentionTotal,
  termWidth,
  imageMode,
  completionItems = [],
  completionHighlight = 0,
  inlinePickerOpen = false,
  inlinePickerQuery = "",
  inlinePickerItems = [],
  inlinePickerHighlight = 0,
  inlinePickerLoading = false,
  protocolLabel = "Milky",
}: ComposerProps) {
  const panelWidth = getComposerBoxWidth(termWidth);
  const lineWidth = Math.max(termWidth - 2, 1);
  const pickerOpen = inlinePickerOpen || completionItems.length > 0;
  const workspace = helpMode
    ? "~/help"
    : facesMode
    ? "~/faces"
    : forwardMode
    ? "~/forward"
    : modalMode
    ? "~/sessions"
    : activeSession
    ? `~/${activeSession.type === "group" ? "groups" : "directs"}/${activeSession.name.replaceAll("/", "∕")}`
    : "~";
  const placeholder = helpMode
    ? "Esc to close help"
    : facesMode
    ? "Esc to close faces"
    : forwardMode
    ? "Esc to close forward"
    : modalMode
    ? "Filter sessions, then Enter"
    : activeSession
    ? "Message current session"
    : 'Try "/session" to pick a session';
  const replyPrefix = replyTarget ? "[reply] " : "";
  const inputWidth = getComposerInputWidth(termWidth, Boolean(replyTarget));
  const inputLayout = getComposerInputLayout(parts, cursorOffset, inputWidth, 5);
  const composerRows = getComposerRows(pickerOpen, inputLayout.height);

  // Activity line: transient status first, then connection trouble.
  const transientStatus = TRANSIENT_STATUS.test(statusMsg) ? singleLine(statusMsg) : "";
  const activity = transientStatus
    ? {
        color: ERROR_STATUS.test(transientStatus) ? ERROR : ACCENT,
        text: `${SPARK_GLYPH} ${transientStatus}`,
      }
    : !connected
    ? { color: WARN, text: `${SPARK_GLYPH} Reconnecting… (waiting for ${protocolLabel})` }
    : null;

  // Footer: reply target or shortcut hint on the left, workspace + counters right.
  const footerLeft = replyTarget
    ? singleLine(`⎿ replying to #${replyTarget.messageId} ${replyTarget.senderName}: ${replyTarget.preview}`)
    : "? for shortcuts";
  const counters = [
    unreadTotal > 0 ? `${unreadTotal} new` : "",
    mentionTotal > 0 ? `${mentionTotal} @` : "",
    imageMode === "inline" ? "images on" : "",
  ].filter(Boolean).join(" · ");
  const rightCandidates = [
    counters ? `${counters} · ${workspace}` : workspace,
    counters,
    "",
  ];
  // The reply target keeps at least 24 cells; the hint can be squeezed out.
  const leftReserve = replyTarget ? Math.min(textWidth(footerLeft), 24) : textWidth(footerLeft);
  const footerRight = rightCandidates.find(
    (candidate) => !candidate || textWidth(candidate) + 2 + leftReserve <= lineWidth
  ) ?? "";
  const leftWidth = Math.max(lineWidth - textWidth(footerRight) - (footerRight ? 2 : 0), 1);

  const panel = inlinePickerOpen ? (
    <InlineInsertPanel
      items={inlinePickerItems}
      query={inlinePickerQuery}
      highlightIndex={inlinePickerHighlight}
      loading={inlinePickerLoading}
      width={panelWidth}
    />
  ) : completionItems.length > 0 ? (
    <CompletionPanel
      items={completionItems}
      highlight={completionHighlight}
      width={panelWidth}
      enterExecutes={isCompleteCommand(composerText(parts))}
    />
  ) : null;

  return (
    <Box height={composerRows} flexShrink={0} overflow="hidden" flexDirection="column">
      <Box height={1} paddingX={1} overflow="hidden">
        {activity && (
          <Text color={activity.color} wrap="truncate-end">
            {truncateCells(activity.text, lineWidth)}
          </Text>
        )}
      </Box>
      <Box
        width={termWidth}
        height={inputLayout.height + 2}
        flexShrink={0}
        borderStyle="round"
        borderColor={BORDER}
        paddingX={1}
        flexDirection="row"
        overflow="hidden"
      >
        <Text>{`${PROMPT_GLYPH} `}</Text>
        {replyPrefix && <Text color={ACCENT}>{replyPrefix}</Text>}
        <Box width={inputWidth} height={inputLayout.height} flexShrink={0} overflow="hidden">
          <PasteAwareTextInput
            parts={parts}
            cursorOffset={cursorOffset}
            onChange={onChange}
            onCursorChange={onCursorChange}
            onSubmit={onSubmit}
            onPaste={onPaste}
            focus={!helpMode && !facesMode && !forwardMode}
            placeholder={placeholder}
            placeholderColor={DIM}
            inlinePickerOpen={pickerOpen}
            width={inputWidth}
            maxRows={5}
          />
        </Box>
      </Box>
      {panel}
      <Box height={1} paddingX={1} overflow="hidden">
        <Box width={leftWidth} flexShrink={0} overflow="hidden">
          <Text color={replyTarget ? ACCENT : DIM} wrap="truncate-end">
            {truncateCells(footerLeft, leftWidth)}
          </Text>
        </Box>
        <Box flexGrow={1} />
        {footerRight && <Text color={DIM} wrap="truncate-end">{footerRight}</Text>}
      </Box>
    </Box>
  );
}
