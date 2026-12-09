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
  AMBER,
  BORDER,
  DIM,
  ERROR,
  FAINT,
  PROMPT_GLYPH,
  RING_GLYPH,
  SELECT_GLYPH,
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
 * Row budget (matches getComposerRows): activity line, top hairline,
 * open input rows with blue `>` prompt, bottom hairline, optional picker,
 * and footer (`? for shortcuts` left, amber status badge + context right).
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
  const divider = "─".repeat(Math.max(termWidth, 1));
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

  // Activity line above the top hairline: transient status first, then reconnect.
  const transientStatus = TRANSIENT_STATUS.test(statusMsg) ? singleLine(statusMsg) : "";
  const activity = transientStatus
    ? {
        color: ERROR_STATUS.test(transientStatus) ? ERROR : AMBER,
        text: `${RING_GLYPH} ${transientStatus}`,
      }
    : !connected
    ? { color: AMBER, text: `${RING_GLYPH} Reconnecting… (waiting for ${protocolLabel})` }
    : null;

  // Footer: `? for shortcuts` (or reply target) on the left; amber mode badge + dim context right.
  const footerLeft = replyTarget
    ? singleLine(`${SELECT_GLYPH} replying to #${replyTarget.messageId} ${replyTarget.senderName}: ${replyTarget.preview}`)
    : "? for shortcuts";
  const badge = !connected
    ? "offline"
    : imageMode === "inline"
    ? "inline"
    : "online";
  const badgeColor = !connected ? ERROR : AMBER;
  const counters = [
    unreadTotal > 0 ? `${unreadTotal} new` : "",
    mentionTotal > 0 ? `${mentionTotal} @` : "",
  ].filter(Boolean).join(" · ");

  const rightCandidates: Array<{ badge: string; rest: string }> = [
    { badge, rest: [counters, workspace].filter(Boolean).join(" · ") },
    { badge, rest: counters },
    { badge, rest: "" },
    { badge: "", rest: "" },
  ];
  const leftReserve = replyTarget ? Math.min(textWidth(footerLeft), 24) : textWidth(footerLeft);
  const rightChoice = rightCandidates.find((candidate) => {
    const fullText = candidate.badge
      ? candidate.rest
        ? `${candidate.badge} · ${candidate.rest}`
        : candidate.badge
      : "";
    return !fullText || textWidth(fullText) + 2 + leftReserve <= lineWidth;
  }) ?? { badge: "", rest: "" };
  const rightFullWidth = rightChoice.badge
    ? textWidth(rightChoice.rest ? `${rightChoice.badge} · ${rightChoice.rest}` : rightChoice.badge)
    : 0;
  const leftWidth = Math.max(lineWidth - rightFullWidth - (rightFullWidth > 0 ? 2 : 0), 1);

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
      <Box height={1} paddingRight={1} overflow="hidden">
        {activity && (
          <Text color={activity.color} wrap="truncate-end">
            {truncateCells(activity.text, lineWidth)}
          </Text>
        )}
      </Box>
      <Box height={1} overflow="hidden">
        <Text color={BORDER}>{divider}</Text>
      </Box>
      <Box
        width={termWidth}
        height={inputLayout.height}
        flexShrink={0}
        flexDirection="row"
        overflow="hidden"
      >
        <Text color={ACCENT}>{`${PROMPT_GLYPH} `}</Text>
        {replyPrefix && <Text color={AMBER}>{replyPrefix}</Text>}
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
            placeholderColor={FAINT}
            inlinePickerOpen={pickerOpen}
            width={inputWidth}
            maxRows={5}
          />
        </Box>
      </Box>
      <Box height={1} overflow="hidden">
        <Text color={BORDER}>{divider}</Text>
      </Box>
      {panel}
      <Box height={1} paddingRight={1} overflow="hidden">
        <Box width={leftWidth} flexShrink={0} overflow="hidden">
          <Text color={replyTarget ? ACCENT : FAINT} wrap="truncate-end">
            {truncateCells(footerLeft, leftWidth)}
          </Text>
        </Box>
        <Box flexGrow={1} />
        {rightChoice.badge && (
          <Text wrap="truncate-end">
            <Text color={badgeColor}>{rightChoice.badge}</Text>
            {rightChoice.rest && <Text color={DIM}>{` · ${rightChoice.rest}`}</Text>}
          </Text>
        )}
      </Box>
    </Box>
  );
}
