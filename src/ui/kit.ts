import { ChatPage as CodexChatPage } from "./codex/ChatPage.js";
import { Composer as CodexComposer } from "./codex/Composer.js";
import { EmptyState as CodexEmptyState } from "./codex/EmptyState.js";
import { FacePanel as CodexFacePanel } from "./codex/FacePanel.js";
import { ForwardPanel as CodexForwardPanel } from "./codex/ForwardPanel.js";
import { HelpPanel as CodexHelpPanel } from "./codex/HelpPanel.js";
import { MessageList as CodexMessageList } from "./codex/MessageList.js";
import { SessionPicker as CodexSessionPicker } from "./codex/SessionPicker.js";
import { ChatPage as QoderChatPage } from "./qoder/ChatPage.js";
import { Composer as QoderComposer } from "./qoder/Composer.js";
import { EmptyState as QoderEmptyState } from "./qoder/EmptyState.js";
import { FacePanel as QoderFacePanel } from "./qoder/FacePanel.js";
import { ForwardPanel as QoderForwardPanel } from "./qoder/ForwardPanel.js";
import { HelpPanel as QoderHelpPanel } from "./qoder/HelpPanel.js";
import { MessageList as QoderMessageList } from "./qoder/MessageList.js";
import { SessionPicker as QoderSessionPicker } from "./qoder/SessionPicker.js";
import { ChatPage as ClaudeCodeChatPage } from "./claude_code/ChatPage.js";
import { Composer as ClaudeCodeComposer } from "./claude_code/Composer.js";
import { EmptyState as ClaudeCodeEmptyState } from "./claude_code/EmptyState.js";
import { FacePanel as ClaudeCodeFacePanel } from "./claude_code/FacePanel.js";
import { ForwardPanel as ClaudeCodeForwardPanel } from "./claude_code/ForwardPanel.js";
import { HelpPanel as ClaudeCodeHelpPanel } from "./claude_code/HelpPanel.js";
import { MessageList as ClaudeCodeMessageList } from "./claude_code/MessageList.js";
import { SessionPicker as ClaudeCodeSessionPicker } from "./claude_code/SessionPicker.js";
import { ChatPage as AgyChatPage } from "./agy/ChatPage.js";
import { Composer as AgyComposer } from "./agy/Composer.js";
import { EmptyState as AgyEmptyState } from "./agy/EmptyState.js";
import { FacePanel as AgyFacePanel } from "./agy/FacePanel.js";
import { ForwardPanel as AgyForwardPanel } from "./agy/ForwardPanel.js";
import { HelpPanel as AgyHelpPanel } from "./agy/HelpPanel.js";
import { MessageList as AgyMessageList } from "./agy/MessageList.js";
import { SessionPicker as AgySessionPicker } from "./agy/SessionPicker.js";
import { useUiStyle } from "./theme.js";
import type { UiStyle } from "../config.js";

const codexKit = {
  ChatPage: CodexChatPage,
  Composer: CodexComposer,
  EmptyState: CodexEmptyState,
  FacePanel: CodexFacePanel,
  ForwardPanel: CodexForwardPanel,
  HelpPanel: CodexHelpPanel,
  MessageList: CodexMessageList,
  SessionPicker: CodexSessionPicker,
};

const qoderKit = {
  ChatPage: QoderChatPage,
  Composer: QoderComposer,
  EmptyState: QoderEmptyState,
  FacePanel: QoderFacePanel,
  ForwardPanel: QoderForwardPanel,
  HelpPanel: QoderHelpPanel,
  MessageList: QoderMessageList,
  SessionPicker: QoderSessionPicker,
};

const claudeCodeKit = {
  ChatPage: ClaudeCodeChatPage,
  Composer: ClaudeCodeComposer,
  EmptyState: ClaudeCodeEmptyState,
  FacePanel: ClaudeCodeFacePanel,
  ForwardPanel: ClaudeCodeForwardPanel,
  HelpPanel: ClaudeCodeHelpPanel,
  MessageList: ClaudeCodeMessageList,
  SessionPicker: ClaudeCodeSessionPicker,
};

const agyKit = {
  ChatPage: AgyChatPage,
  Composer: AgyComposer,
  EmptyState: AgyEmptyState,
  FacePanel: AgyFacePanel,
  ForwardPanel: AgyForwardPanel,
  HelpPanel: AgyHelpPanel,
  MessageList: AgyMessageList,
  SessionPicker: AgySessionPicker,
};

export type UiKit = typeof codexKit;

const KITS: Record<UiStyle, UiKit> = {
  codex: codexKit,
  qoder: qoderKit,
  claude_code: claudeCodeKit,
  agy: agyKit,
};

export function useUiKit(): UiKit {
  const { style } = useUiStyle();
  return KITS[style];
}
