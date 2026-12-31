import { getCommandCompletions, isCompleteCommand, type CompletionItem } from "./completion.js";
import { isComposerNewline } from "./composer-key.js";
import { getComposerInputLayout } from "./composer-layout.js";
import React, { useCallback, useEffect, useState, useRef, useMemo } from "react";
import { Box, useInput, useWindowSize, useApp } from "ink";
import { useTerminalInfo } from "ink-picture";
import {
  composerImages,
  composerLength,
  composerText,
  emptyComposerParts,
  getComposerInlineTrigger,
  insertComposerPart,
  replaceComposerPart,
  type ComposerPart,
} from "./composer-draft.js";
import type {
  Contact,
  ChatMessage,
  GroupMember,
  InlineInsertItem,
  MessageSegment,
  ForwardNode,
  MentionLabelLookup,
  ReplyTarget,
  StickerItem,
} from "./types.js";
import {
  createProtocolClient,
  resolveProtocolConfig,
  type ProtocolClient,
} from "./protocol/index.js";
import type { ResumeSession } from "./RestartOnResume.js";
import { retainSessionMessages } from "./message-retention.js";
import {
  earliestHistoryMessage,
  HISTORY_PAGE_SIZE,
  HistoryPagination,
  mergeHistoryMessages,
  shouldAdvanceHistoryViewport,
} from "./history-pagination.js";
import {
  CmuxPreview,
  getInitialCmuxMentionMode,
  parseCmuxMentionMode,
  type CmuxMentionMode,
} from "./cmux-preview.js";
import {
  attachmentToBase64,
  importPastedImagePaths,
  looksLikePastedImagePath,
  readClipboardImageAttachments,
  removeAttachment,
} from "./clipboard-image.js";
import {
  getInitialImageMode,
  getInitialMessageGap,
  parseImageMode,
  nextUiStyle,
  parseUiStyle,
  UI_STYLES,
} from "./config.js";
import {
  compactMessage,
  getForwardIdsFromText,
  getForwardSegmentId,
  getReplyMessageId,
  messageMentionsUser,
} from "./message-format.js";
import { logger } from "./logger.js";
import {
  cloneEchoContent,
  ECHO_RECENT_MESSAGE_LIMIT,
  findEchoCandidate,
} from "./echo.js";
import { useUiKit } from "./ui/kit.js";
import { useUiStyle } from "./ui/theme.js";
import {
  getForwardPanelMaxOffset,
  getForwardPanelScrollOffset,
  getForwardTargets,
} from "./forward-view.js";
import { COMPOSER_ROWS, getComposerRows, getComposerInputWidth, getFacePanelLayout, TERMINAL_GUTTER_ROWS } from "./ui/layout.js";
import {
  CustomFaceProvider,
  type StickerCapability,
} from "./sticker-provider.js";
import { CustomFaceCache } from "./face-cache.js";
import {
  buildPinnedOrderMap,
  mergeRecentActivity,
  readRecentActivity,
  sortContactsForPicker,
  writeRecentActivity,
} from "./recent-activity.js";
import {
  getMaxMessageScrollOffset,
  getMessageScrollRows,
  moveMessageScrollOffset,
} from "./ui/message-metrics.js";
import { useImageMetadataVersion } from "./ui/ImagePreview.js";
import {
  buildInlineMentionItems,
  buildMentionLabelLookup,
} from "./inline-insert.js";
import {
  findAudioPathCompletions,
  formatAudioPathCompletion,
  getAudioPathCompletionInput,
  parseCommandArgs,
  readAudioFile,
} from "./audio.js";

function clamp(v: number, lo: number, hi: number) {
  return v < lo ? lo : v > hi ? hi : v;
}

function sessionKey(contact: Contact) {
  return `${contact.type}:${contact.id}`;
}

function retentionSessionKey(contact: Contact) {
  return `${contact.type === "group" ? "group" : "private"}:${contact.id}`;
}

function messageSessionKey(message: ChatMessage) {
  return `${message.chatType === "group" ? "group" : "friend"}:${message.contactId}`;
}

function buildMentionCounts(
  messages: Iterable<ChatMessage>,
  selfId: number,
  mode: CmuxMentionMode
) {
  if (mode === "off") return {};

  const counts: Record<string, number> = {};
  for (const message of messages) {
    if (
      message.isMine ||
      !messageMentionsUser(message, selfId, {
        includeAll: mode === "all",
      })
    ) {
      continue;
    }

    const key = messageSessionKey(message);
    counts[key] = (counts[key] || 0) + 1;
  }
  return counts;
}

function clearSessionCount(
  counts: Record<string, number>,
  key: string
) {
  if (!(key in counts)) return counts;
  const next = { ...counts };
  delete next[key];
  return next;
}

function contactSearchRank(contact: Contact, query: string) {
  const name = contact.name.toLowerCase();
  const id = String(contact.id);
  if (id === query) return 0;
  if (name.startsWith(query)) return 1;
  if (name.includes(query)) return 2;
  if (id.includes(query)) return 3;
  return null;
}

function messageKey(message: ChatMessage) {
  return `${message.chatType}:${message.contactId}:${message.id}`;
}

function belongsToSession(message: ChatMessage, contact: Contact) {
  return (
    message.chatType === (contact.type === "group" ? "group" : "private") &&
    message.contactId === contact.id
  );
}

function getFirstForwardId(segments: MessageSegment[] | undefined) {
  for (const segment of segments || []) {
    const structuredId = getForwardSegmentId(segment);
    if (structuredId) return structuredId;
    if (segment.type === "text" && typeof segment.data.text === "string") {
      const textId = getForwardIdsFromText(segment.data.text)[0];
      if (textId) return textId;
    }
  }
  return null;
}

type FaceLoadPhase = "idle" | "clearing" | "requesting" | "caching";

const RECENT_CONTACT_LIMIT = 100;
const MAX_FORWARD_DEPTH = 8;

interface ForwardView {
  id: string;
  nodes: ForwardNode[] | null;
  loading: boolean;
  requestId: number;
}

interface AppProps {
  resumeSession?: ResumeSession | null;
  onSessionChange?: (session: ResumeSession | null) => void;
  protocolArg?: string;
  createClient?: () => ProtocolClient;
  persistRecentActivity?: boolean;
}

export function App({
  resumeSession = null,
  onSessionChange,
  protocolArg,
  createClient,
  persistRecentActivity,
}: AppProps = {}) {
  const { columns, rows } = useWindowSize();
  const { exit } = useApp();
  const terminalInfo = useTerminalInfo();
  const kit = useUiKit();
  const { style: uiStyle, setStyle: setUiStyle } = useUiStyle();
  useImageMetadataVersion();
  const termWidth = columns || 80;
  const termHeight = rows || 24;
  // Ink clears the terminal when an interactive frame reaches the full viewport
  // height. Keep one row unused so picker/session transitions preserve scrollback.
  const baseBodyRows = Math.max(
    termHeight - COMPOSER_ROWS - TERMINAL_GUTTER_ROWS,
    1
  );

  const qqRef = useRef<ProtocolClient | null>(null);
  const createClientRef = useRef(createClient);
  createClientRef.current = createClient;
  const [protocolLabel, setProtocolLabel] = useState(
    () => resolveProtocolConfig({ protocolArg }).label
  );
  const loadedRef = useRef(false);
  const activeSessionRef = useRef<Contact | null>(null);
  const pendingResumeSessionRef = useRef(resumeSession);
  const contactsRef = useRef<Contact[]>([]);
  const historyPaginationRef = useRef(new HistoryPagination());
  const unboundedHistorySessionsRef = useRef(new Set<string>());
  const messagesRef = useRef<ChatMessage[]>([]);
  const scrollInteractionRef = useRef(0);
  const messageScrollOffsetRef = useRef(0);
  const cmuxPreviewRef = useRef<CmuxPreview | null>(null);
  const composerPartsRef = useRef<ComposerPart[]>(emptyComposerParts());
  const composerCursorRef = useRef(0);
  const [completionDismissed, setCompletionDismissed] = useState<string | null>(null);
  const [completionSelection, setCompletionSelection] = useState({ input: "", index: 0 });
  const [audioCompletions, setAudioCompletions] = useState<{ input: string; items: CompletionItem[] }>({ input: "", items: [] });
  const faceRequestRef = useRef(0);
  const customFaceProviderRef = useRef(new CustomFaceProvider());
  const customFaceCacheRef = useRef(new CustomFaceCache());
  const groupMemberRequestRef = useRef(0);
  const groupMembersCacheRef = useRef(new Map<number, GroupMember[]>());
  const mentionLabelsRef = useRef<MentionLabelLookup>(new Map());
  const mentionModeRef = useRef<CmuxMentionMode>(getInitialCmuxMentionMode());
  const pendingMentionMessagesRef = useRef(new Map<string, ChatMessage>());
  const sessionReadVersionsRef = useRef(new Map<string, number>());
  const forwardRequestRef = useRef(0);

  const shouldPersistRecentActivity = persistRecentActivity ?? !createClient;
  const selfIdRef = useRef(0);
  const recentActivityAtRef = useRef<Record<string, number>>({});
  const activitySaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const activityDirtyRef = useRef(false);

  const [connected, setConnected] = useState(false);
  const [selfId, setSelfId] = useState(0);
  const [nickname, setNickname] = useState("");
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [pinnedOrder, setPinnedOrder] = useState<Record<string, number>>({});
  const [recentActivityAt, setRecentActivityAt] = useState<
    Record<string, number>
  >({});
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [messageScrollOffset, setMessageScrollOffset] = useState(0);
  const [activeSession, setActiveSession] = useState<Contact | null>(null);
  const [composerParts, setComposerParts] = useState<ComposerPart[]>(() => emptyComposerParts());
  const [composerCursor, setComposerCursor] = useState(0);
  const [replyTarget, setReplyTarget] = useState<ReplyTarget | null>(null);
  const [statusMsg, setStatusMsg] = useState("");
  const [unreadCounts, setUnreadCounts] = useState<Record<string, number>>({});
  const [mentionCounts, setMentionCounts] = useState<Record<string, number>>({});
  const [helpMode, setHelpMode] = useState(false);
  const [forwardStack, setForwardStack] = useState<ForwardView[]>([]);
  const [forwardScrollOffset, setForwardScrollOffset] = useState(0);
  const [forwardSelectionIndex, setForwardSelectionIndex] = useState<number | null>(null);
  const [imageMode, setImageMode] = useState(() => getInitialImageMode());
  const [messageGap] = useState(() => getInitialMessageGap());
  const messageViewportRef = useRef({
    bodyRows: baseBodyRows,
    imageMode,
    messageGap,
    selfId,
    termWidth,
    cellWidth: terminalInfo.cellWidth,
    cellHeight: terminalInfo.cellHeight,
    mentionLabels: new Map<string, string>() as MentionLabelLookup,
  });

  // ---- scrollable picker modal ----
  const [modalMode, setModalMode] = useState(false);
  const [modalBaseList, setModalBaseList] = useState<Contact[]>([]);
  const [modalHighlightKey, setModalHighlightKey] = useState<string | null>(null);
  const [modalScrollOff, setModalScrollOff] = useState(0);

  // ---- adaptive custom-face panel ----
  const [facesMode, setFacesMode] = useState(false);
  const [customFaces, setCustomFaces] = useState<StickerItem[]>([]);
  const [faceCapability, setFaceCapability] = useState<StickerCapability>("unknown");
  const [facesLoading, setFacesLoading] = useState(false);
  const [faceLoadPhase, setFaceLoadPhase] = useState<FaceLoadPhase>("idle");
  const [faceCacheReady, setFaceCacheReady] = useState(false);
  const [faceHighlight, setFaceHighlight] = useState(0);
  const [faceScrollOffset, setFaceScrollOffset] = useState(0);
  const [groupMembers, setGroupMembers] = useState<GroupMember[]>([]);
  const [groupMembersLoading, setGroupMembersLoading] = useState(false);
  const [inlinePickerHighlight, setInlinePickerHighlight] = useState(0);
  const [inlinePickerDismissed, setInlinePickerDismissed] = useState<string | null>(null);

  const mentionLabels = useMemo<MentionLabelLookup>(() => {
    if (activeSession?.type !== "group") return new Map();

    const labels = new Map(buildMentionLabelLookup(groupMembers));
    for (const message of messages) {
      if (!belongsToSession(message, activeSession)) continue;
      const userId = String(message.senderId);
      const senderName = message.senderName.trim();
      if (
        senderName &&
        senderName !== userId &&
        senderName.toLowerCase() !== "unknown" &&
        !labels.has(userId)
      ) {
        labels.set(userId, senderName);
      }
    }
    return labels;
  }, [activeSession, groupMembers, messages]);

  const forwardView = forwardStack[forwardStack.length - 1] ?? null;

  const inputText = composerText(composerParts);
  const hasComposerMedia = composerParts.some((part) => part.type !== "text");
  const inlineTrigger = getComposerInlineTrigger(composerParts, composerCursor);
  const inlineTriggerSignature = inlineTrigger
    ? `${inlineTrigger.start}:${inlineTrigger.end}:${inlineTrigger.query}`
    : null;
  const inlinePickerOpen = Boolean(
    activeSession?.type === "group" &&
      inlineTrigger &&
      inlinePickerDismissed !== inlineTriggerSignature &&
      !helpMode &&
      !modalMode &&
      !facesMode &&
      !forwardView
  );
  const inlinePickerItems = useMemo<InlineInsertItem[]>(
    () => buildInlineMentionItems(groupMembers, inlineTrigger?.query || ""),
    [groupMembers, inlineTrigger?.query]
  );
  const inlinePickerLoading = groupMembersLoading;
  const activeGroupId = activeSession?.type === "group" ? activeSession.id : null;
  const completionEnabled = !hasComposerMedia && !inlinePickerOpen && !helpMode &&
    !modalMode && !facesMode && !forwardView && composerCursor === composerLength(composerParts);
  const audioCompletionInput = getAudioPathCompletionInput(inputText);
  const lastMessageByContact = useMemo(() => {
    const latest = new Map<string, ChatMessage>();
    for (const msg of messages) {
      const key = `${msg.chatType === "group" ? "group" : "friend"}:${msg.contactId}`;
      const prev = latest.get(key);
      if (!prev || msg.timestamp > prev.timestamp) {
        latest.set(key, msg);
      }
    }
    return latest;
  }, [messages]);
  const sortedContacts = useMemo(
    () =>
      sortContactsForPicker(contacts, {
        pinnedOrder,
        recentActivityAt,
        lastMessageByContact,
      }),
    [contacts, pinnedOrder, recentActivityAt, lastMessageByContact]
  );
  const completionItems = useMemo(() => {
    if (!completionEnabled) return [];
    if (audioCompletionInput) return audioCompletions.input === inputText ? audioCompletions.items : [];
    return getCommandCompletions(inputText, sortedContacts, messages, activeSession);
  }, [completionEnabled, inputText, audioCompletions, sortedContacts, messages, activeSession]);
  const completionOpen = completionEnabled && completionDismissed !== inputText && completionItems.length > 0;
  const completionHighlight = completionSelection.input === inputText
    ? Math.min(completionSelection.index, Math.max(completionItems.length - 1, 0)) : 0;

  useEffect(() => {
    if (!completionEnabled || completionDismissed === inputText) return;
    const input = getAudioPathCompletionInput(inputText);
    if (!input) return;
    let cancelled = false;
    void findAudioPathCompletions(input).then((matches) => {
      if (!cancelled) setAudioCompletions({ input: inputText, items: matches.map((match) => ({
        value: formatAudioPathCompletion(input, match), label: match.value.replace(/\/$/, "").split("/").pop() + (match.isDirectory ? "/" : ""),
      })) });
    }).catch(() => {
      if (!cancelled) setAudioCompletions({ input: inputText, items: [] });
    });
    return () => { cancelled = true; };
  }, [inputText, completionEnabled, completionDismissed]);

  function acceptCompletion() {
    const item = completionItems[completionHighlight];
    if (!item) return;
    setInputText(item.value);
    // Commands with arguments and directories continue into their next candidates.
    setCompletionDismissed(item.value.endsWith(" ") || getAudioPathCompletionInput(item.value)?.pathToken.endsWith("/") ? null : item.value);
    setCompletionSelection({ input: item.value, index: 0 });
  }

  const inputRows = getComposerInputLayout(composerParts, composerCursor, getComposerInputWidth(termWidth, Boolean(replyTarget))).height;
  const bodyRows = Math.max(
    termHeight - getComposerRows(inlinePickerOpen || completionOpen, inputRows) - TERMINAL_GUTTER_ROWS,
    1
  );

  function updateComposerDraft(nextParts: ComposerPart[], nextCursor: number) {
    const previousImages = composerImages(composerPartsRef.current);
    const nextImageIds = new Set(composerImages(nextParts).map((attachment) => attachment.id));
    for (const attachment of previousImages) {
      if (!nextImageIds.has(attachment.id)) void removeAttachment(attachment);
    }

    const cursor = Math.min(Math.max(nextCursor, 0), composerLength(nextParts));
    composerPartsRef.current = nextParts;
    composerCursorRef.current = cursor;
    setComposerParts(nextParts);
    setComposerCursor(cursor);
  }

  function setInputText(value: string) {
    setCompletionDismissed(null);
    setInlinePickerDismissed(null);
    updateComposerDraft(
      value ? [{ type: "text", text: value }] : emptyComposerParts(),
      Array.from(value).length
    );
  }

  function handleComposerChange(nextParts: ComposerPart[], nextCursor: number) {
    updateComposerDraft(nextParts, nextCursor);
  }

  function handleComposerCursorChange(nextCursor: number) {
    const cursor = Math.min(Math.max(nextCursor, 0), composerLength(composerPartsRef.current));
    composerCursorRef.current = cursor;
    setComposerCursor(cursor);
  }

  useEffect(() => {
    activeSessionRef.current = activeSession;
  }, [activeSession]);

  useEffect(() => {
    contactsRef.current = contacts;
  }, [contacts]);

  function latestMessageForSession(contact: Contact) {
    return messagesRef.current.reduce<ChatMessage | null>((latest, message) => {
      if (!belongsToSession(message, contact)) return latest;
      if (!latest || message.timestamp >= latest.timestamp) return message;
      return latest;
    }, null);
  }

  function updateCmuxPreview(contact: Contact, message?: ChatMessage | null) {
    const latest = message === undefined
      ? latestMessageForSession(contact)
      : message;
    if (latest) {
      cmuxPreviewRef.current?.update(
        contact,
        latest,
        mentionLabelsRef.current
      );
    }
    else cmuxPreviewRef.current?.clear();
  }

  function contactForMessage(message: ChatMessage): Contact {
    const active = activeSessionRef.current;
    if (active && belongsToSession(message, active)) return active;

    const known = contactsRef.current.find(
      (contact) => belongsToSession(message, contact)
    );
    return known || {
      id: message.contactId,
      name: String(message.contactId),
      type: message.chatType === "group" ? "group" : "friend",
    };
  }

  function refreshMentionCounts(mode: CmuxMentionMode, currentSelfId: number) {
    setMentionCounts(
      buildMentionCounts(
        pendingMentionMessagesRef.current.values(),
        currentSelfId,
        mode
      )
    );
  }

  function flushRecentActivity() {
    if (activitySaveTimerRef.current) {
      clearTimeout(activitySaveTimerRef.current);
      activitySaveTimerRef.current = null;
    }
    if (!shouldPersistRecentActivity || !activityDirtyRef.current) return;
    const accountId = selfIdRef.current;
    if (!accountId) return;
    activityDirtyRef.current = false;
    writeRecentActivity(accountId, recentActivityAtRef.current);
  }

  function scheduleRecentActivitySave() {
    if (!shouldPersistRecentActivity) return;
    activityDirtyRef.current = true;
    if (!selfIdRef.current) return;
    if (activitySaveTimerRef.current) return;
    activitySaveTimerRef.current = setTimeout(() => {
      flushRecentActivity();
    }, 400);
  }

  function recordRecentActivity(
    updates: Record<string, number>,
    options?: { persist?: boolean }
  ) {
    const { next, changed } = mergeRecentActivity(
      recentActivityAtRef.current,
      updates
    );
    if (!changed) return;
    recentActivityAtRef.current = next;
    setRecentActivityAt(next);
    if (options?.persist !== false) {
      scheduleRecentActivitySave();
    }
  }

  useEffect(() => () => {
    flushRecentActivity();
  }, []);

  function storeMessages(next: ChatMessage[]) {
    const retained = retainSessionMessages(
      next,
      undefined,
      unboundedHistorySessionsRef.current
    );
    messagesRef.current = retained.messages;
    setMessages(retained.messages);
    let mentionsChanged = false;
    for (const message of retained.removed) {
      if (pendingMentionMessagesRef.current.delete(messageKey(message))) {
        mentionsChanged = true;
      }
    }
    if (mentionsChanged) {
      refreshMentionCounts(mentionModeRef.current, qqRef.current?.getSelfId() || 0);
    }
  }

  function setMessageScrollOffsetValue(offset: number) {
    messageScrollOffsetRef.current = offset;
    setMessageScrollOffset(offset);
  }

  useEffect(() => {
    messageScrollOffsetRef.current = messageScrollOffset;
  }, [messageScrollOffset]);

  useEffect(() => {
    messageViewportRef.current = {
      bodyRows,
      imageMode,
      messageGap,
      selfId,
      termWidth,
      cellWidth: terminalInfo.cellWidth,
      cellHeight: terminalInfo.cellHeight,
      mentionLabels,
    };
    mentionLabelsRef.current = mentionLabels;
  }, [
    bodyRows,
    imageMode,
    messageGap,
    selfId,
    termWidth,
    terminalInfo.cellWidth,
    terminalInfo.cellHeight,
    mentionLabels,
  ]);

  useEffect(() => {
    if (activeSession) updateCmuxPreview(activeSession);
  }, [activeSession, mentionLabels]);

  useEffect(() => {
    if (connected) return;
    faceRequestRef.current += 1;
    groupMemberRequestRef.current += 1;
    groupMembersCacheRef.current.clear();
    setFaceCapability("unknown");
    setCustomFaces([]);
    setFacesLoading(false);
    setFaceLoadPhase("idle");
    setFaceCacheReady(false);
    setFaceHighlight(0);
    setFaceScrollOffset(0);
    void customFaceCacheRef.current.clear();
    setGroupMembers([]);
    setGroupMembersLoading(false);
  }, [connected]);

  useEffect(() => () => {
    void customFaceCacheRef.current.clear();
  }, []);

  useEffect(() => {
    setInlinePickerHighlight(0);
  }, [inlinePickerOpen, inlineTriggerSignature, inlinePickerItems.length]);

  useEffect(() => {
    groupMemberRequestRef.current += 1;
    if (!connected || activeGroupId === null) {
      setGroupMembers([]);
      setGroupMembersLoading(false);
      return;
    }

    const cached = groupMembersCacheRef.current.get(activeGroupId);
    setGroupMembers(cached || []);

    if (cached) {
      setGroupMembersLoading(false);
      return;
    }

    const client = qqRef.current;
    if (!client) return;

    const requestId = groupMemberRequestRef.current;
    setGroupMembersLoading(true);
    void client.getGroupMemberList(activeGroupId).then((members) => {
      if (requestId !== groupMemberRequestRef.current) return;
      groupMembersCacheRef.current.set(activeGroupId, members);
      setGroupMembers(members);
      setGroupMembersLoading(false);
    });
  }, [activeGroupId, connected]);

  useEffect(() => () => {
    for (const attachment of composerImages(composerPartsRef.current)) {
      void removeAttachment(attachment);
    }
  }, []);

  useEffect(() => {
    const preview = new CmuxPreview();
    cmuxPreviewRef.current = preview;
    return () => {
      preview.dispose();
      if (cmuxPreviewRef.current === preview) cmuxPreviewRef.current = null;
    };
  }, []);

  const resolveImageSource = useCallback((file: string) => {
    return qqRef.current?.getImageUrl(file) ?? Promise.resolve(null);
  }, []);

  // ---- protocol connection ----
  useEffect(() => {
    const client = createClientRef.current
      ? createClientRef.current()
      : createProtocolClient({ protocolArg });
    qqRef.current = client;
    setProtocolLabel(client.protocolLabel);
    let disposed = false;

    client.onStatus((status) => {
      setConnected(status);
      if (status) setStatusMsg("Connected");
      else setStatusMsg("Reconnecting...");
    });

    client.onSenderNamesChanged(() => {
      const previous = messagesRef.current;
      const refreshed = client.refreshMessageSenderNames(previous);
      const changed = refreshed.some((message, index) => message !== previous[index]);
      if (!changed) return;

      messagesRef.current = refreshed;
      setMessages(refreshed);
      const current = activeSessionRef.current;
      if (current) updateCmuxPreview(current);
    });

    client.onMessage((msg) => {
      const key = messageKey(msg);
      if (messagesRef.current.some((item) => messageKey(item) === key)) return;
      storeMessages([...messagesRef.current, msg]);
      const current = activeSessionRef.current;
      const messageContact = contactForMessage(msg);
      const messageSessionKey = sessionKey(messageContact);
      recordRecentActivity({ [messageSessionKey]: msg.timestamp });
      const isCurrentSession = Boolean(
        current && belongsToSession(msg, current)
      );
      const readVersion = sessionReadVersionsRef.current.get(messageSessionKey);
      let mentionNotified = false;
      const registerMention = (message: ChatMessage) => {
        if (disposed || sessionReadVersionsRef.current.get(messageSessionKey) !== readVersion) return;
        if (!messagesRef.current.some((item) => messageKey(item) === key)) return;
        const isMention = !message.isMine && messageMentionsUser(message, client.getSelfId(), {
          includeAll: true,
        });
        if (!isMention) return;
        if (!isCurrentSession) {
          pendingMentionMessagesRef.current.set(key, message);
          refreshMentionCounts(mentionModeRef.current, client.getSelfId());
        }
        const mode = mentionModeRef.current;
        if (mentionNotified || mode === "off" || !messageMentionsUser(message, client.getSelfId(), {
          includeAll: mode === "all",
        })) return;
        mentionNotified = true;
        cmuxPreviewRef.current?.notifyMention(
          messageContact,
          message,
          client.getSelfId(),
          activeSessionRef.current && belongsToSession(message, activeSessionRef.current)
            ? mentionLabelsRef.current
            : undefined
        );
      };
      const replyId = getReplyMessageId(msg);
      if (
        !msg.isMine &&
        replyId !== null &&
        msg.replySenderId === undefined &&
        !messageMentionsUser(msg, client.getSelfId())
      ) {
        const target = messagesRef.current.find((message) =>
          belongsToSession(message, messageContact) && String(message.id) === replyId
        );
        if (target) {
          registerMention({ ...msg, replySenderId: target.senderId });
        } else {
          // An at-all mention can notify immediately while its reply is resolved.
          registerMention(msg);
          void client.getMessageSenderId(replyId, {
            chatType: msg.chatType,
            contactId: msg.contactId,
          }).then((replySenderId) => {
            registerMention(replySenderId === null ? msg : { ...msg, replySenderId });
          }).catch((error: unknown) => {
            logger.warn("Failed to resolve reply mention", { messageId: replyId, error: String(error) });
            registerMention(msg);
          });
        }
      } else {
        registerMention(msg);
      }
      if (current && isCurrentSession) {
        updateCmuxPreview(current, msg);
        if (messageScrollOffsetRef.current > 0) {
          const viewport = messageViewportRef.current;
          setMessageScrollOffsetValue(
            messageScrollOffsetRef.current +
              getMessageScrollRows(
                msg,
                viewport.bodyRows,
                viewport.selfId,
                viewport.termWidth,
                viewport.cellWidth,
                viewport.cellHeight,
                viewport.imageMode,
                viewport.messageGap,
                messagesRef.current,
                false,
                viewport.mentionLabels
              )
          );
        }
        return;
      }
      if (msg.isMine) return;
      setUnreadCounts((prev) => ({
        ...prev,
        [messageSessionKey]: (prev[messageSessionKey] || 0) + 1,
      }));
    });

    client.connect();

    return () => {
      disposed = true;
      client.disconnect();
    };
  }, [protocolArg]);

  useEffect(() => {
    if (!connected || loadedRef.current) return;
    let cancelled = false;

    (async () => {
      const client = qqRef.current;
      if (!client) return;

      void client
        .getPinnedContacts()
        .then((pinned) => {
          if (cancelled) return;
          setPinnedOrder(buildPinnedOrderMap(pinned));
        })
        .catch(() => {
          // Pinned sessions are optional (supported natively by Milky).
        });

      void client
        .getRecentContactActivity(RECENT_CONTACT_LIMIT)
        .then((recentActivity) => {
          if (cancelled) return;
          recordRecentActivity(
            Object.fromEntries(
              recentActivity.map(({ contact, timestamp }) => [
                sessionKey(contact),
                timestamp,
              ])
            )
          );
        })
        .catch(() => {
          // Recent activity is an optional NapCat extension. The session index
          // remains usable with persisted activity and pinned ordering.
        });

      try {
        const info = await client.getLoginInfo();
        if (cancelled || !info.user_id) return;
        selfIdRef.current = info.user_id;
        setSelfId(info.user_id);
        setNickname(info.nickname);
        if (shouldPersistRecentActivity) {
          recordRecentActivity(readRecentActivity(info.user_id), {
            persist: false,
          });
          if (activityDirtyRef.current) {
            scheduleRecentActivitySave();
          }
        }
        const friends = await client.getFriendList();
        const groups = await client.getGroupList();
        if (cancelled) return;
        loadedRef.current = true;
        const all = [...friends, ...groups];
        contactsRef.current = all;
        setContacts(all);
        setStatusMsg(`${all.length} sessions indexed`);
        const resume = pendingResumeSessionRef.current;
        pendingResumeSessionRef.current = null;
        if (resume && resume.selfId === info.user_id && !activeSessionRef.current) {
          const contact = all.find((item) => item.type === resume.type && item.id === resume.id);
          if (contact) handleSession(contact);
        }
      } catch {
        if (!cancelled) setStatusMsg("Failed to load session index");
      }
    })();
    return () => { cancelled = true; };
  }, [connected]);

  // ---- picker computations ----
  const filterText = inputText.trim().toLowerCase();

  const pinnedSessions = useMemo(
    () => new Set(Object.keys(pinnedOrder)),
    [pinnedOrder]
  );

  const snapshotContacts = (list: Contact[]) =>
    sortContactsForPicker(list, {
      pinnedOrder,
      recentActivityAt,
      lastMessageByContact,
    });

  const filteredContacts = useMemo(() => {
    if (!modalMode) return [] as Contact[];
    const f = filterText;
    if (!f) return modalBaseList;
    return modalBaseList
      .map((contact) => ({
        contact,
        rank: contactSearchRank(contact, f),
      }))
      .filter(
        (item): item is { contact: Contact; rank: number } =>
          item.rank !== null
      )
      .sort((a, b) => a.rank - b.rank)
      .map((item) => item.contact);
  }, [
    filterText,
    modalBaseList,
    modalMode,
  ]);

  const modalHighlight = Math.max(
    filteredContacts.findIndex(
      (contact) => sessionKey(contact) === modalHighlightKey
    ),
    0
  );

  const maxModalHeight = Math.max(
    bodyRows - 5,
    3
  );

  // reset highlight & scroll when filter changes
  useEffect(() => {
    if (!modalMode) return;
    setModalHighlightKey(
      filteredContacts[0] ? sessionKey(filteredContacts[0]) : null
    );
    setModalScrollOff(0);
  }, [filteredContacts, modalMode]);

  // picker handleSubmit - Enter selects highlighted contact
  function handleSubmit() {
    if (forwardView) return;
    if (helpMode) {
      setHelpMode(false);
      setInputText("");
      return;
    }

    if (modalMode) {
      if (filteredContacts.length === 0) {
        setStatusMsg("No matching sessions");
        return;
      }
      const idx = clamp(modalHighlight, 0, filteredContacts.length - 1);
      handleSession(filteredContacts[idx]);
      closeModal();
      return;
    }

    const trimmed = inputText.trim();
    const hasPendingReply = Boolean(
      activeSession && replyTarget?.sessionKey === sessionKey(activeSession)
    );
    if (
      !trimmed &&
      !hasComposerMedia &&
      !hasPendingReply
    ) return;
    if (trimmed.startsWith("/") && !hasComposerMedia) {
      handleCommand(trimmed);
    } else {
      handleSend();
    }
  }

  function closeForward() {
    setForwardStack([]);
    setForwardScrollOffset(0);
    setForwardSelectionIndex(null);
  }

  function openForwardFrame(
    rawId: string,
    append: boolean,
    inlineContent?: unknown
  ) {
    const id = rawId.trim();
    if (!id) {
      setStatusMsg("Forward ID is empty");
      return;
    }

    const client = qqRef.current;
    if (!client) {
      setStatusMsg(`Waiting for ${protocolLabel} connection`);
      return;
    }

    const base = append ? forwardStack : [];
    if (append && base.some((frame) => frame.id === id)) {
      setStatusMsg(`Forward cycle blocked · ${id}`);
      return;
    }
    if (append && base.length >= MAX_FORWARD_DEPTH) {
      setStatusMsg(`Forward depth limit reached · ${MAX_FORWARD_DEPTH}`);
      return;
    }

    const requestId = ++forwardRequestRef.current;
    setForwardStack([
      ...base,
      { id, nodes: null, loading: true, requestId },
    ]);
    setForwardScrollOffset(0);
    setForwardSelectionIndex(null);

    void client.getForwardMessage(id, inlineContent).then((nodes) => {
      setForwardStack((current) => {
        const last = current[current.length - 1];
        if (!last || last.id !== id || last.requestId !== requestId) {
          return current;
        }
        return [
          ...current.slice(0, -1),
          { ...last, nodes, loading: false },
        ];
      });
    }).catch((error: unknown) => {
      setForwardStack((current) => {
        const last = current[current.length - 1];
        if (!last || last.id !== id || last.requestId !== requestId) {
          return current;
        }
        return [
          ...current.slice(0, -1),
          { ...last, nodes: null, loading: false },
        ];
      });
      const detail = error instanceof Error ? error.message : String(error);
      setStatusMsg(`Forward unavailable · ${detail}`);
    });
  }

  // ---- modal helpers ----
  function openModal(baseList: Contact[], preFill: string) {
    const snapshot = snapshotContacts(baseList);
    setHelpMode(false);
    closeForward();
    setModalBaseList(snapshot);
    setModalMode(true);
    setModalHighlightKey(snapshot[0] ? sessionKey(snapshot[0]) : null);
    setModalScrollOff(0);
    setInputText(preFill);
  }

  function closeModal() {
    setModalMode(false);
    setModalBaseList([]);
    setModalHighlightKey(null);
    setModalScrollOff(0);
    setInputText("");
  }

  async function loadCustomFaces(force = false) {
    if (facesLoading) return;
    if (!force && faceCapability !== "unknown") return;

    const client = qqRef.current;
    if (!client || !connected) {
      setFacesLoading(false);
      setStatusMsg(`Waiting for ${protocolLabel} connection`);
      return;
    }

    const requestId = ++faceRequestRef.current;
    setFacesLoading(true);
    setFaceCapability("unknown");
    setFaceCacheReady(false);
    setFaceLoadPhase(force ? "clearing" : "requesting");
    setStatusMsg(
      force
        ? "Clearing face cache before loading the full index..."
        : `Loading up to ${customFaceProviderRef.current.count} custom faces...`
    );

    try {
      if (force) {
        await customFaceCacheRef.current.clear();
        if (requestId !== faceRequestRef.current) return;
      }

      setFaceLoadPhase("requesting");
      setStatusMsg(
        `Fetching up to ${customFaceProviderRef.current.count} custom faces...`
      );
      const items = await customFaceProviderRef.current.load(client);
      if (requestId !== faceRequestRef.current) return;

      setFaceLoadPhase("caching");
      setStatusMsg(`Writing ${items?.length ?? 0} faces to temporary cache...`);

      let cacheReady = true;
      try {
        if (items) {
          await customFaceCacheRef.current.save(
            items,
            customFaceProviderRef.current.action,
            customFaceProviderRef.current.count
          );
        }
      } catch {
        cacheReady = false;
      }
      if (requestId !== faceRequestRef.current) return;

      setFacesLoading(false);
      setFaceLoadPhase("idle");
      if (items === null) {
        setCustomFaces([]);
        setFaceCapability("unsupported");
        setFaceHighlight(0);
        setFaceScrollOffset(0);
        setStatusMsg("Custom faces unavailable · adapter extension missing");
        return;
      }

      setFaceCacheReady(cacheReady);
      setCustomFaces(items);
      setFaceCapability("supported");
      setFaceHighlight(0);
      setFaceScrollOffset(0);
      setStatusMsg(
        items.length > 0
          ? `${items.length} custom faces loaded${cacheReady ? " · temp index ready" : " · temp cache unavailable"}`
          : "Custom face extension available · no faces returned"
      );
    } catch (error) {
      if (requestId !== faceRequestRef.current) return;
      setFacesLoading(false);
      setFaceLoadPhase("idle");
      setFaceCacheReady(false);
      setFaceCapability("unsupported");
      setCustomFaces([]);
      const detail = error instanceof Error ? error.message : String(error);
      setStatusMsg(`Custom faces unavailable · ${detail}`);
    }
  }

  function openFaces(force = false, clearDraft = false) {
    setHelpMode(false);
    closeForward();
    setModalMode(false);
    setFacesMode(true);
    if (clearDraft) setInputText("");
    if (force) {
      setFaceCapability("unknown");
      setCustomFaces([]);
      setFaceHighlight(0);
      setFaceScrollOffset(0);
    }
    void loadCustomFaces(force);
  }

  function closeFaces() {
    faceRequestRef.current += 1;
    setFacesMode(false);
    setFacesLoading(false);
    setFaceLoadPhase("idle");
  }

  function setFaceSelection(index: number) {
    const total = customFaces.length;
    if (total === 0) return;
    const next = clamp(index, 0, total - 1);
    const layout = getFacePanelLayout(bodyRows, termWidth);
    const pageStart = Math.floor(next / layout.visibleCount) * layout.visibleCount;
    setFaceHighlight(next);
    setFaceScrollOffset(pageStart);
  }

  function moveFaceSelection(delta: number) {
    setFaceSelection(faceHighlight + delta);
  }

  function queueSticker(sticker: StickerItem) {
    if (!activeSession) {
      setStatusMsg("No active session. Use /session <name>");
      return;
    }

    const next = insertComposerPart(
      composerPartsRef.current,
      composerCursorRef.current,
      { type: "face", sticker }
    );
    updateComposerDraft(next.parts, next.cursor);
    setStatusMsg(`Face #${faceHighlight + 1} added to composer`);
  }

  function attachPastedImagePaths(value: string) {
    setStatusMsg("Importing pasted image...");
    void importPastedImagePaths(value)
      .then((nextAttachments) => {
        let nextParts = composerPartsRef.current;
        let nextCursor = composerCursorRef.current;
        for (const attachment of nextAttachments) {
          const inserted = insertComposerPart(
            nextParts,
            nextCursor,
            { type: "image", attachment }
          );
          nextParts = inserted.parts;
          nextCursor = inserted.cursor;
        }
        updateComposerDraft(nextParts, nextCursor);
        setStatusMsg(
          `${nextAttachments.length} image${nextAttachments.length === 1 ? "" : "s"} attached`
        );
      })
      .catch((error: unknown) => {
        const detail = error instanceof Error ? error.message : String(error);
        setStatusMsg(`Paste failed · ${detail}`);
      });
  }

  function handleInputChange(nextParts: ComposerPart[], nextCursor: number) {
    // `?` typed into an empty composer opens the shortcut panel, as the
    // footer hint promises. Full-width `？` from an IME is sent as usual.
    if (
      !modalMode &&
      nextParts.length === 1 &&
      composerText(composerPartsRef.current) === "" &&
      composerText(nextParts) === "?"
    ) {
      setInputText("");
      setHelpMode(true);
      setStatusMsg("Help");
      return;
    }
    setCompletionDismissed(null);
    setInlinePickerDismissed(null);
    handleComposerChange(nextParts, nextCursor);
  }

  function handlePaste(value: string, _cursorOffset: number) {
    if (modalMode || !looksLikePastedImagePath(value)) return false;
    attachPastedImagePaths(value);
    return true;
  }

  function moveInlineSelection(delta: number) {
    const total = inlinePickerItems.length;
    if (total === 0) return;
    setInlinePickerHighlight((current) => (current + delta + total) % total);
  }

  function selectInlineItem() {
    const trigger = getComposerInlineTrigger(
      composerPartsRef.current,
      composerCursorRef.current
    );
    const item = inlinePickerItems[inlinePickerHighlight];
    if (!trigger || !item) {
      if (!inlinePickerLoading) setStatusMsg("No matching inline insert");
      return;
    }

    const part: ComposerPart = {
      type: "at",
      qq: item.qq,
      label: item.label,
    };
    const next = replaceComposerPart(
      composerPartsRef.current,
      trigger.start,
      trigger.end,
      part
    );
    updateComposerDraft(next.parts, next.cursor);
    setInlinePickerDismissed(null);
    setStatusMsg(`Mentioned @${item.label}`);
  }

  async function sendAudio(rawPath: string) {
    const session = activeSession;
    const client = qqRef.current;
    if (!session || !client) {
      setStatusMsg("No active session. Use /session <name>");
      return;
    }

    setStatusMsg(`Reading audio · ${rawPath}`);
    try {
      const audio = await readAudioFile(rawPath);
      const chatType = session.type === "group" ? "group" : "private";
      const messageId = await client.sendMessage(chatType, session.id, [
        {
          type: "record",
          data: { file: audio.base64 },
        },
      ]);
      if (messageId === null) throw new Error(`${protocolLabel} rejected the message`);

      // Keep the local transcript compact and avoid retaining the Base64 body
      // in React state after the request has completed.
      rememberSentMessage(session, messageId, "", [
        { type: "record", data: {} },
      ]);
      setStatusMsg(`Audio sent · ${audio.name}`);
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      setStatusMsg(`Audio failed · ${detail}`);
    }
  }

  // ---- key bindings ----
  useInput((input, key) => {
    if (isComposerNewline(input, key)) return;
    if (key.ctrl && (input === "q" || input === "c")) {
      exit();
      return;
    }

    if (key.escape) {
      if (forwardView) {
        if (forwardStack.length > 1) {
          setForwardStack((current) => current.slice(0, -1));
        } else {
          closeForward();
        }
        setForwardScrollOffset(0);
        setForwardSelectionIndex(null);
      } else if (helpMode) {
        setHelpMode(false);
      } else if (facesMode) {
        closeFaces();
      } else if (modalMode) {
        closeModal();
      } else if (completionOpen) {
        setCompletionDismissed(inputText);
      } else if (inlinePickerOpen && inlineTriggerSignature) {
        setInlinePickerDismissed(inlineTriggerSignature);
      } else {
        setInputText("");
        setReplyTarget(null);
      }
      return;
    }

    if (inlinePickerOpen) {
      if (key.return || (key.tab && !key.shift)) {
        selectInlineItem();
        return;
      }
      if (key.upArrow) {
        moveInlineSelection(-1);
        return;
      }
      if (key.downArrow) {
        moveInlineSelection(1);
        return;
      }
      if (key.pageUp) {
        moveInlineSelection(-3);
        return;
      }
      if (key.pageDown) {
        moveInlineSelection(3);
        return;
      }
    }

    if (helpMode) {
      return;
    }

    if (forwardView) {
      if (key.tab && key.shift) {
        setImageMode((current) => current === "off" ? "inline" : "off");
        setForwardScrollOffset(0);
        return;
      }
      const targets = getForwardTargets(forwardView.nodes);
      if (key.tab) {
        if (targets.length === 0) {
          setStatusMsg("No nested forward in this view");
          return;
        }
        const nextIndex = forwardSelectionIndex === null
          ? 0
          : (forwardSelectionIndex + 1) % targets.length;
        setForwardSelectionIndex(nextIndex);
        setStatusMsg(`Nested forward selected · ${targets[nextIndex].id}`);
        setForwardScrollOffset((offset) =>
          getForwardPanelScrollOffset(
            forwardView.id,
            forwardView.nodes,
            targets[nextIndex].nodeIndex,
            bodyRows,
            termWidth,
            terminalInfo.cellWidth,
            terminalInfo.cellHeight,
            imageMode,
            offset,
            mentionLabels
          )
        );
        return;
      }
      if (key.return) {
        if (targets.length === 0) {
          setStatusMsg("No nested forward in this view");
          return;
        }
        const target = targets[
          forwardSelectionIndex === null
            ? 0
            : Math.min(forwardSelectionIndex, targets.length - 1)
        ];
        openForwardFrame(target.id, true, target.inlineContent);
        return;
      }
      const maxOffset = getForwardPanelMaxOffset(
        forwardView.id,
        forwardView.nodes,
        bodyRows,
        termWidth,
        terminalInfo.cellWidth,
        terminalInfo.cellHeight,
        imageMode,
        mentionLabels
      );
      if (key.upArrow) {
        setForwardScrollOffset((offset) => Math.max(Math.min(offset, maxOffset) - 1, 0));
      } else if (key.downArrow) {
        setForwardScrollOffset((offset) => Math.min(offset + 1, maxOffset));
      } else if (key.pageUp) {
        setForwardScrollOffset((offset) =>
          Math.max(Math.min(offset, maxOffset) - Math.max(Math.floor(bodyRows / 2), 1), 0)
        );
      } else if (key.pageDown) {
        setForwardScrollOffset((offset) =>
          Math.min(offset + Math.max(Math.floor(bodyRows / 2), 1), maxOffset)
        );
      } else if (key.home) {
        setForwardScrollOffset(0);
      } else if (key.end) {
        setForwardScrollOffset(maxOffset);
      }
      return;
    }

    if (facesMode) {
      const total = customFaces.length;
      const layout = getFacePanelLayout(bodyRows, termWidth);

      if (key.return) {
        const selected = customFaces[faceHighlight];
        if (selected) queueSticker(selected);
        else if (!facesLoading) setStatusMsg("No custom face selected");
        return;
      }
      if (!facesLoading && input.toLowerCase() === "r") {
        openFaces(true);
        return;
      }
      if (total === 0) return;
      if (key.upArrow) {
        moveFaceSelection(-layout.columns);
      } else if (key.downArrow) {
        moveFaceSelection(layout.columns);
      } else if (key.leftArrow) {
        moveFaceSelection(-1);
      } else if (key.rightArrow) {
        moveFaceSelection(1);
      } else if (key.pageUp) {
        moveFaceSelection(-layout.visibleCount);
      } else if (key.pageDown) {
        moveFaceSelection(layout.visibleCount);
      } else if (key.home) {
        setFaceSelection(0);
      } else if (key.end) {
        setFaceSelection(total - 1);
      }
      return;
    }

    if (!modalMode && key.ctrl && input.toLowerCase() === "f") {
      openFaces();
      return;
    }

    if (!modalMode && (key.ctrl || key.meta || key.super) && input.toLowerCase() === "v") {
      setStatusMsg("Reading clipboard image...");
      void readClipboardImageAttachments()
        .then((nextAttachments) => {
          let nextParts = composerPartsRef.current;
          let nextCursor = composerCursorRef.current;
          for (const attachment of nextAttachments) {
            const inserted = insertComposerPart(
              nextParts,
              nextCursor,
              { type: "image", attachment }
            );
            nextParts = inserted.parts;
            nextCursor = inserted.cursor;
          }
          updateComposerDraft(nextParts, nextCursor);
          setStatusMsg(
            `${nextAttachments.length} image${nextAttachments.length === 1 ? "" : "s"} attached`
          );
        })
        .catch((error: unknown) => {
          const detail = error instanceof Error ? error.message : String(error);
          setStatusMsg(`Paste failed · ${detail}`);
        });
      return;
    }

    // ---- picker navigation ----
    if (modalMode) {
      const total = filteredContacts.length;
      if (total === 0) {
        // allow typing but block nav when list is empty
        return;
      }
      if (key.upArrow) {
        const next = modalHighlight > 0 ? modalHighlight - 1 : total - 1;
        setModalHighlightKey(sessionKey(filteredContacts[next]));
        setModalScrollOff((prevScroll) =>
          next < prevScroll ? next : prevScroll
        );
        return;
      }
      if (key.downArrow) {
        const next = modalHighlight < total - 1 ? modalHighlight + 1 : 0;
        setModalHighlightKey(sessionKey(filteredContacts[next]));
        setModalScrollOff((prevScroll) =>
          next >= prevScroll + maxModalHeight
            ? next - maxModalHeight + 1
            : prevScroll
        );
        return;
      }
      if (key.pageDown) {
        const next = clamp(
          modalHighlight + maxModalHeight,
          0,
          total - 1
        );
        setModalHighlightKey(sessionKey(filteredContacts[next]));
        setModalScrollOff(
          clamp(
            next - Math.floor(maxModalHeight / 2),
            0,
            Math.max(total - maxModalHeight, 0)
          )
        );
        return;
      }
      if (key.pageUp) {
        const next = clamp(
          modalHighlight - maxModalHeight,
          0,
          total - 1
        );
        setModalHighlightKey(sessionKey(filteredContacts[next]));
        setModalScrollOff(
          clamp(
            next - Math.floor(maxModalHeight / 2),
            0,
            Math.max(total - maxModalHeight, 0)
          )
        );
        return;
      }
      return;
    }

    if (completionOpen) {
      if (key.return && isCompleteCommand(inputText)) {
        handleSubmit();
        return;
      }
      if (key.return || (key.tab && !key.shift)) {
        acceptCompletion();
        return;
      }
      if (key.upArrow || key.downArrow) {
        setCompletionSelection({ input: inputText, index:
          (completionHighlight + (key.upArrow ? -1 : 1) + completionItems.length) % completionItems.length });
        return;
      }
    }

    // Non-empty drafts own vertical cursor movement; PageUp/PageDown still scroll history.
    if ((key.upArrow || key.downArrow) && composerLength(composerPartsRef.current) > 0) return;

    // ---- normal mode keys ----
    const sessionMessages = activeSession
      ? messages.filter((message) => belongsToSession(message, activeSession))
      : [];
    if (key.upArrow && activeSession) {
      const maxOffset = getMaxMessageScrollOffset(
        sessionMessages,
        bodyRows,
        selfId,
        termWidth,
        terminalInfo.cellWidth,
        terminalInfo.cellHeight,
        imageMode,
        messageGap,
        false,
        mentionLabels
      );
      scrollInteractionRef.current += 1;
      setMessageScrollOffsetValue(
        Math.min(messageScrollOffsetRef.current + 1, maxOffset)
      );
      return;
    }
    if (key.downArrow && activeSession) {
      scrollInteractionRef.current += 1;
      setMessageScrollOffsetValue(Math.max(messageScrollOffsetRef.current - 1, 0));
      return;
    }
    if (key.pageUp && activeSession) {
      const maxOffset = getMaxMessageScrollOffset(
        sessionMessages,
        bodyRows,
        selfId,
        termWidth,
        terminalInfo.cellWidth,
        terminalInfo.cellHeight,
        imageMode,
        messageGap,
        false,
        mentionLabels
      );
      const nextOffset = moveMessageScrollOffset(
        sessionMessages,
        bodyRows,
        selfId,
        termWidth,
        terminalInfo.cellWidth,
        terminalInfo.cellHeight,
        imageMode,
        messageGap,
        messageScrollOffsetRef.current,
        "older",
        mentionLabels
      );
      scrollInteractionRef.current += 1;
      setMessageScrollOffsetValue(nextOffset);
      if (nextOffset >= maxOffset) {
        const pagination = historyPaginationRef.current.snapshot(sessionKey(activeSession));
        if (!pagination.initialLoaded) {
          if (!pagination.loading) void loadHistory(activeSession);
        } else if (pagination.hasMore) {
          void loadOlderHistory(activeSession);
        } else if (!pagination.loading) {
          setStatusMsg(`No earlier history · ${activeSession.name}`);
        }
      }
      return;
    }
    if (key.pageDown && activeSession) {
      scrollInteractionRef.current += 1;
      setMessageScrollOffsetValue(
        moveMessageScrollOffset(
          sessionMessages,
          bodyRows,
          selfId,
          termWidth,
          terminalInfo.cellWidth,
          terminalInfo.cellHeight,
          imageMode,
          messageGap,
          messageScrollOffsetRef.current,
          "newer",
          mentionLabels
        )
      );
      return;
    }
    if (key.end && activeSession) {
      scrollInteractionRef.current += 1;
      setMessageScrollOffsetValue(0);
      return;
    }

    if (key.tab && key.shift) {
      setImageMode((current) => current === "off" ? "inline" : "off");
      return;
    }

    if (key.tab && completionEnabled) {
      setCompletionDismissed(null);
      setCompletionSelection({ input: inputText, index: 0 });
      return;
    }

  });

  function handleHome() {
    pendingResumeSessionRef.current = null;
    const previous = activeSessionRef.current;
    if (previous) {
      historyPaginationRef.current.reset(sessionKey(previous));
      unboundedHistorySessionsRef.current.delete(retentionSessionKey(previous));
      storeMessages(messagesRef.current);
    }
    setHelpMode(false);
    closeForward();
    closeFaces();
    closeModal();
    setCompletionDismissed(null);
    setInlinePickerDismissed(null);
    scrollInteractionRef.current += 1;
    setMessageScrollOffsetValue(0);
    setReplyTarget(null);
    setInputText("");
    activeSessionRef.current = null;
    setActiveSession(null);
    onSessionChange?.(null);
    cmuxPreviewRef.current?.clear();
    setStatusMsg("");
  }

  function handleSession(contact: Contact) {
    if (contactsRef.current.some((item) => sessionKey(item) === sessionKey(contact))) {
      pendingResumeSessionRef.current = null;
      const key = sessionKey(contact);
      sessionReadVersionsRef.current.set(key, (sessionReadVersionsRef.current.get(key) || 0) + 1);
      const previous = activeSessionRef.current;
      if (previous && sessionKey(previous) !== key) {
        historyPaginationRef.current.reset(sessionKey(previous));
        unboundedHistorySessionsRef.current.delete(retentionSessionKey(previous));
        storeMessages(messagesRef.current);
      }
      scrollInteractionRef.current += 1;
      setMessageScrollOffsetValue(0);
      setReplyTarget(null);
      setInputText("");
      activeSessionRef.current = contact;
      setActiveSession(contact);
      onSessionChange?.({
        selfId: qqRef.current?.getSelfId() || selfId,
        type: contact.type,
        id: contact.id,
      });
      updateCmuxPreview(contact);
      setUnreadCounts((prev) => clearSessionCount(prev, key));
      for (const [messageKey, message] of pendingMentionMessagesRef.current) {
        if (messageSessionKey(message) === key) {
          pendingMentionMessagesRef.current.delete(messageKey);
        }
      }
      refreshMentionCounts(
        mentionModeRef.current,
        qqRef.current?.getSelfId() || selfId
      );
      void loadHistory(contact);
    }
  }

  async function loadHistory(contact: Contact) {
    const key = sessionKey(contact);
    const pagination = historyPaginationRef.current;
    const request = pagination.beginInitial(key);
    if (!request) return;

    const client = qqRef.current;
    setStatusMsg(`Loading history · ${contact.name}`);
    let history: ChatMessage[] | null = null;
    try {
      if (client) history = await client.getChatHistory(contact, HISTORY_PAGE_SIZE);
    } catch {
      history = null;
    }

    const active = activeSessionRef.current;
    if (!pagination.isCurrent(request)) return;
    if (!active || sessionKey(active) !== key) {
      pagination.complete(request, null);
      return;
    }

    let addedCount = 0;
    if (history !== null) {
      const { messages: merged, added } = mergeHistoryMessages(
        messagesRef.current,
        history.filter((message) => belongsToSession(message, contact))
      );
      addedCount = added.length;
      storeMessages(merged);
    }

    const completion = pagination.complete(
      request,
      history === null ? null : history.length,
      addedCount
    );
    if (!completion) return;

    const sessionMessages = messagesRef.current
      .filter((message) => belongsToSession(message, contact))
      .sort((a, b) => a.timestamp - b.timestamp);
    const latestHistoryMessage = sessionMessages.at(-1) || null;
    if (latestHistoryMessage) {
      recordRecentActivity({ [sessionKey(contact)]: latestHistoryMessage.timestamp });
    }
    updateCmuxPreview(contact, latestHistoryMessage);
    setStatusMsg(
      completion.failed
        ? `History unavailable · ${contact.name}`
        : `${history?.length || 0} history entries · ${contact.name}`
    );
  }

  async function loadOlderHistory(contact: Contact) {
    const key = sessionKey(contact);
    const sessionMessages = messagesRef.current
      .filter((message) => belongsToSession(message, contact))
      .sort((a, b) => a.timestamp - b.timestamp);
    const cursor = earliestHistoryMessage(sessionMessages);
    const pagination = historyPaginationRef.current;
    const request = pagination.beginOlder(key, cursor?.id);
    if (!request) return;

    const scrollVersion = scrollInteractionRef.current;
    const client = qqRef.current;
    setStatusMsg(`Loading earlier history · ${contact.name}`);
    let page: ChatMessage[] | null = null;
    try {
      if (client) {
        page = await client.getChatHistory(
          contact,
          HISTORY_PAGE_SIZE,
          request.beforeMessageId
        );
      }
    } catch {
      page = null;
    }

    if (!pagination.isCurrent(request)) return;
    const active = activeSessionRef.current;
    if (!active || sessionKey(active) !== key) {
      pagination.complete(request, null);
      return;
    }
    if (page === null) {
      pagination.complete(request, null);
      setStatusMsg(`History unavailable · ${contact.name}`);
      return;
    }

    const sessionPage = page.filter((message) => belongsToSession(message, contact));
    const { messages: merged, added } = mergeHistoryMessages(
      messagesRef.current,
      sessionPage
    );
    const addedForSession = added.filter((message) => belongsToSession(message, contact));
    if (addedForSession.length > 0) {
      unboundedHistorySessionsRef.current.add(retentionSessionKey(contact));
      storeMessages(merged);
    }

    const completion = pagination.complete(
      request,
      sessionPage.length,
      addedForSession.length
    );
    if (!completion) return;

    if (addedForSession.length === 0) {
      setStatusMsg(`No earlier history · ${contact.name}`);
      return;
    }

    const currentMessages = messagesRef.current
      .filter((message) => belongsToSession(message, contact))
      .sort((a, b) => a.timestamp - b.timestamp);

    // Prepending leaves the current viewport stable at the same bottom-based
    // offset. If the user has not moved since requesting a page, advance by
    // half a viewport to reveal part of the newly loaded records.
    if (shouldAdvanceHistoryViewport(scrollVersion, scrollInteractionRef.current)) {
      const viewport = messageViewportRef.current;
      setMessageScrollOffsetValue(
        moveMessageScrollOffset(
          currentMessages,
          viewport.bodyRows,
          viewport.selfId,
          viewport.termWidth,
          viewport.cellWidth,
          viewport.cellHeight,
          viewport.imageMode,
          viewport.messageGap,
          messageScrollOffsetRef.current,
          "older",
          viewport.mentionLabels
        )
      );
    }
    setStatusMsg(`${addedForSession.length} earlier messages loaded · ${contact.name}`);
  }

  function rememberSentMessage(
    contact: Contact,
    messageId: number | string,
    content: string,
    segments?: MessageSegment[]
  ) {
    const chatType = contact.type === "group" ? "group" : "private";
    const sent: ChatMessage = {
      id: messageId,
      contactId: contact.id,
      chatType,
      senderId: selfId,
      senderName: nickname || "Me",
      content,
      timestamp: Date.now(),
      isMine: true,
      group_id: contact.type === "group" ? contact.id : undefined,
      segments,
    };
    const key = messageKey(sent);
    if (!messagesRef.current.some((item) => messageKey(item) === key)) {
      storeMessages([...messagesRef.current, sent]);
    }
    recordRecentActivity({ [sessionKey(contact)]: sent.timestamp });
    updateCmuxPreview(contact, sent);
    if (activeSessionRef.current && sessionKey(activeSessionRef.current) === sessionKey(contact)) {
      scrollInteractionRef.current += 1;
      setMessageScrollOffsetValue(0);
    }
  }

  async function handleEcho() {
    const session = activeSession;
    setInputText("");
    if (!session || session.type !== "group") {
      setStatusMsg("/echo only works in a group session");
      return;
    }

    const candidate = findEchoCandidate(
      messagesRef.current,
      session.id,
      ECHO_RECENT_MESSAGE_LIMIT
    );
    if (!candidate) {
      setStatusMsg(`No repeated message in the last ${ECHO_RECENT_MESSAGE_LIMIT} group messages`);
      return;
    }

    const content = cloneEchoContent(candidate.message);
    const client = qqRef.current;
    if (!content || !client) {
      setStatusMsg("Repeated message cannot be echoed");
      return;
    }

    setStatusMsg(`Echoing #${candidate.message.id}...`);
    try {
      const messageId = await client.sendMessage("group", session.id, content);
      if (messageId === null) throw new Error(`${protocolLabel} rejected the message`);
      rememberSentMessage(
        session,
        messageId,
        candidate.message.content,
        Array.isArray(content) ? content : undefined
      );
      setStatusMsg(`Echoed #${candidate.message.id} · ${candidate.count} matches`);
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      setStatusMsg(`Echo failed · ${detail}`);
    }
  }

  // ---- commands ----
  function handleCommand(cmd: string) {
    setCompletionDismissed(null);
    const parts = parseCommandArgs(cmd);
    if (!parts) {
      setInputText("");
      setStatusMsg("Unclosed quote in command");
      return;
    }
    if (parts.length === 0) return;
    const command = parts[0].toLowerCase();
    const args = parts.slice(1).join(" ");

    switch (command) {
      case "/session":
      case "/s": {
        if (!args) {
          openModal(contacts, "");
          return;
        }
        const q = args.toLowerCase();
        const exactSession = contacts.find((contact) => sessionKey(contact) === q);
        if (exactSession) {
          handleSession(exactSession);
          setInputText("");
          break;
        }
        const matched = contacts.filter(
          (c) =>
            c.name.toLowerCase().includes(q) ||
            String(c.id).includes(q)
        );
        if (matched.length === 1) {
          handleSession(matched[0]);
          setInputText("");
        } else {
          openModal(contacts, args);
        }
        break;
      }
      case "/contacts":
      case "/c": {
        openModal(contacts, args.toLowerCase());
        break;
      }
      case "/groups":
      case "/g": {
        const bases = contacts.filter((c) => c.type === "group");
        openModal(bases, args.toLowerCase());
        break;
      }
      case "/friends":
      case "/f": {
        const bases = contacts.filter((c) => c.type === "friend");
        openModal(bases, args.toLowerCase());
        break;
      }
      case "/audio":
      case "/record": {
        if (parts.length !== 2 || !parts[1]) {
          setStatusMsg("Usage: /audio <path>");
          setInputText("");
          break;
        }
        const path = parts[1];
        setInputText("");
        void sendAudio(path);
        break;
      }
      case "/images": {
        const normalized = args.trim().toLowerCase();
        const nextMode = parseImageMode(normalized);
        if (normalized && nextMode === normalized) {
          setImageMode(nextMode);
          setStatusMsg(`Images ${nextMode}`);
        } else {
          setStatusMsg("Usage: /images off|inline");
        }
        setInputText("");
        break;
      }
      case "/mention": {
        const normalized = args.trim().toLowerCase();
        if (!normalized) {
          setStatusMsg(
            `Mention mode ${mentionModeRef.current}`
          );
          setInputText("");
          break;
        }

        const nextMode = parseCmuxMentionMode(normalized);
        if (!nextMode) {
          setStatusMsg("Usage: /mention direct|off|all");
          setInputText("");
          break;
        }

        mentionModeRef.current = nextMode;
        cmuxPreviewRef.current?.setMentionMode(nextMode);
        refreshMentionCounts(
          nextMode,
          qqRef.current?.getSelfId() || selfId
        );
        setStatusMsg(`Mention mode ${nextMode}`);
        setInputText("");
        break;
      }
      case "/faces":
      case "/stickers": {
        const normalized = args.trim().toLowerCase();
        if (normalized && normalized !== "refresh" && normalized !== "reload") {
          setStatusMsg("Usage: /faces [refresh]");
          setInputText("");
          break;
        }
        openFaces(normalized === "refresh" || normalized === "reload", true);
        break;
      }
      case "/echo": {
        if (args.trim()) {
          setInputText("");
          setStatusMsg("Usage: /echo");
          break;
        }
        void handleEcho();
        break;
      }
      case "/reply": {
        const messageId = args.trim().replace(/^#/, "");
        if (!messageId) {
          setStatusMsg("Usage: /reply <message-id>");
          setInputText("");
          break;
        }
        if (!activeSession) {
          setStatusMsg("No active session. Use /session <name>");
          setInputText("");
          break;
        }

        const target = messagesRef.current.find(
          (message) =>
            belongsToSession(message, activeSession) &&
            String(message.id) === messageId
        );
        if (!target) {
          setStatusMsg(`Reply target not found · #${messageId}`);
          setInputText("");
          break;
        }

        const preview = compactMessage(target, { imageMode, mentionLabels })
          .replace(/\s+/g, " ")
          .trim() || "(empty)";
        setReplyTarget({
          sessionKey: sessionKey(activeSession),
          messageId,
          senderName: target.senderName || String(target.senderId),
          preview,
        });
        setInputText("");
        setStatusMsg(`Reply ready · #${messageId}`);
        break;
      }
      case "/forward": {
        const messageId = args.trim().replace(/^#/, "");
        if (!messageId) {
          setStatusMsg("Usage: /forward <message-id>");
          setInputText("");
          break;
        }
        const source = messagesRef.current.find(
          (message) =>
            String(message.id) === messageId &&
            Boolean(getFirstForwardId(message.segments))
        );
        const forwardId = getFirstForwardId(source?.segments);
        if (!forwardId) {
          setStatusMsg(`Forward not found · ${messageId}`);
          setInputText("");
          break;
        }
        setInputText("");
        openForwardFrame(forwardId, false);
        break;
      }
      case "/ui": {
        const normalized = args.trim().toLowerCase();
        const next = normalized
          ? parseUiStyle(normalized)
          : nextUiStyle(uiStyle);
        setInputText("");
        if (!next) {
          setStatusMsg(`Usage: /ui ${UI_STYLES.join("|")}`);
          break;
        }
        setUiStyle(next);
        setStatusMsg(`UI style ${next}`);
        break;
      }
      case "/home": {
        if (args.trim()) {
          setInputText("");
          setStatusMsg("Usage: /home");
          break;
        }
        handleHome();
        break;
      }
      case "/reload":
        loadedRef.current = false;
        setInputText("");
        setStatusMsg("Reloading session index...");
        break;
      case "/help":
      case "/h":
      case "/?":
        setHelpMode(true);
        setInputText("");
        setStatusMsg("Help");
        break;
      case "/quit":
      case "/q":
      case "/exit":
        exit();
        break;
      default:
        setInputText("");
        setStatusMsg(`Unknown command: ${command}. Try /help`);
        break;
    }
  }

  async function handleSend() {
    if (!activeSession || !qqRef.current) {
      setStatusMsg("No active session. Use /session <name>");
      return;
    }

    const chatType = activeSession.type === "group" ? "group" : "private";
    const pendingParts = composerPartsRef.current;
    const text = composerText(pendingParts);
    const pendingReply =
      replyTarget?.sessionKey === sessionKey(activeSession) ? replyTarget : null;

    try {
      const segments: MessageSegment[] = [];
      if (pendingReply) {
        segments.push({
          type: "reply",
          data: { id: pendingReply.messageId },
        });
      }
      for (const part of pendingParts) {
        if (part.type === "text") {
          if (part.text) segments.push({ type: "text", data: { text: part.text } });
        } else if (part.type === "face") {
          segments.push({
            type: "image",
            data: {
              file: part.sticker.file,
              sub_type: "sticker",
              summary: "[动画表情]",
            },
          });
        } else if (part.type === "at") {
          segments.push({
            type: "at",
            data: { qq: part.qq },
          });
        } else {
          segments.push({
            type: "image",
            data: { file: await attachmentToBase64(part.attachment) },
          });
        }
      }
      const message = segments.length === 1 && segments[0].type === "text"
        ? text
        : segments;
      const messageId = await qqRef.current.sendMessage(
        chatType,
        activeSession.id,
        message
      );
      if (messageId === null) throw new Error(`${protocolLabel} rejected the message`);
      setInputText("");
      setReplyTarget(null);
      setStatusMsg("");
      rememberSentMessage(activeSession, messageId, text, segments);
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      setStatusMsg(`Send failed · ${detail}`);
    }
  }

  const unreadTotal = Object.values(unreadCounts).reduce((sum, count) => sum + count, 0);
  const mentionTotal = Object.values(mentionCounts).reduce((sum, count) => sum + count, 0);
  const activeMessages = activeSession
    ? messages.filter((message) => belongsToSession(message, activeSession))
    : [];
  const maxMessageScrollOffset = getMaxMessageScrollOffset(
    activeMessages,
    bodyRows,
    selfId,
    termWidth,
    terminalInfo.cellWidth,
    terminalInfo.cellHeight,
    imageMode,
    messageGap,
    false,
    mentionLabels
  );
  const effectiveMessageScrollOffset = Math.min(
    messageScrollOffset,
    maxMessageScrollOffset
  );

  if (!forwardView && !helpMode && !modalMode && !facesMode && activeSession) {
    return (
      <kit.ChatPage
        state={{
          session: activeSession,
          messages: activeMessages,
          selfId,
          scrollOffset: messageScrollOffset,
          imageMode,
          messageGap,
          connected,
          statusMsg,
          composerParts,
          composerCursor,
          replyTarget,
          unreadTotal,
          mentionTotal,
          completionItems: completionOpen ? completionItems : [],
          completionHighlight,
          inlinePickerOpen,
          inlinePickerQuery: inlineTrigger?.query || "",
          inlinePickerItems,
          inlinePickerHighlight,
          inlinePickerLoading,
          mentionLabels,
          protocolLabel,
        }}
        onInputChange={handleInputChange}
        onCursorChange={handleComposerCursorChange}
        onSubmit={handleSubmit}
        onPaste={handlePaste}
        resolveImageSource={resolveImageSource}
      />
    );
  }

  return (
    <Box flexDirection="column">
      <Box
        flexDirection="column"
        height={bodyRows}
        flexShrink={1}
        overflow="hidden"
      >
        {forwardView ? (
          <kit.ForwardPanel
            forwardId={forwardView.id}
            nodes={forwardView.nodes}
            loading={forwardView.loading}
            scrollOffset={forwardScrollOffset}
            selectedNodeIndex={
              forwardSelectionIndex === null
                ? null
                : getForwardTargets(forwardView.nodes)[forwardSelectionIndex]?.nodeIndex ?? null
            }
            depth={forwardStack.length}
            bodyRows={bodyRows}
            termWidth={termWidth}
            cellWidth={terminalInfo.cellWidth}
            cellHeight={terminalInfo.cellHeight}
            imageMode={imageMode}
            mentionLabels={mentionLabels}
            resolveImageSource={resolveImageSource}
          />
        ) : helpMode ? (
          <kit.HelpPanel />
        ) : modalMode ? (
          <kit.SessionPicker
            contacts={filteredContacts}
            highlightIndex={modalHighlight}
            scrollOffset={modalScrollOff}
            maxHeight={maxModalHeight}
            unreadCounts={unreadCounts}
            mentionCounts={mentionCounts}
            lastMessageByContact={lastMessageByContact}
            pinnedSessions={pinnedSessions}
            selfId={selfId}
            termWidth={termWidth}
            unreadTotal={unreadTotal}
            mentionTotal={mentionTotal}
          />
        ) : facesMode ? (
          <kit.FacePanel
            items={customFaces}
            capability={faceCapability}
            loading={facesLoading}
            loadPhase={faceLoadPhase}
            requestedCount={customFaceProviderRef.current.count}
            cacheReady={faceCacheReady}
            highlightIndex={faceHighlight}
            scrollOffset={faceScrollOffset}
            bodyRows={bodyRows}
            termWidth={termWidth}
            statusMsg={statusMsg}
            resolveImageSource={resolveImageSource}
          />
        ) : !activeSession ? (
          <kit.EmptyState
            activeSession={activeSession}
            connected={connected}
            termWidth={termWidth}
            protocolLabel={protocolLabel}
          />
        ) : activeMessages.length > 0 ? (
          <kit.MessageList
            messages={activeMessages}
            selfId={selfId}
            activeSession={activeSession}
            termWidth={termWidth}
            cellWidth={terminalInfo.cellWidth}
            cellHeight={terminalInfo.cellHeight}
            bodyRows={bodyRows}
            imageMode={imageMode}
            scrollOffset={effectiveMessageScrollOffset}
            messageGap={messageGap}
            mentionLabels={mentionLabels}
            resolveImageSource={resolveImageSource}
          />
        ) : null}
      </Box>

      <kit.Composer
        parts={composerParts}
        cursorOffset={composerCursor}
        onChange={handleInputChange}
        onCursorChange={handleComposerCursorChange}
        onSubmit={handleSubmit}
        onPaste={handlePaste}
        helpMode={helpMode}
        modalMode={modalMode}
        facesMode={facesMode}
        forwardMode={Boolean(forwardView)}
        activeSession={activeSession}
        statusMsg={statusMsg}
        replyTarget={replyTarget}
        connected={connected}
        unreadTotal={unreadTotal}
        mentionTotal={mentionTotal}
        termWidth={termWidth}
        imageMode={imageMode}
        completionItems={completionOpen ? completionItems : []}
        completionHighlight={completionHighlight}
        inlinePickerOpen={inlinePickerOpen}
        inlinePickerQuery={inlineTrigger?.query || ""}
        inlinePickerItems={inlinePickerItems}
        inlinePickerHighlight={inlinePickerHighlight}
        inlinePickerLoading={inlinePickerLoading}
        protocolLabel={protocolLabel}
      />
    </Box>
  );
}
