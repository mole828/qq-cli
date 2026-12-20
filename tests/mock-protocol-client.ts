import type {
  LoginInfo,
  MessageContext,
  ProtocolCapabilities,
  ProtocolClient,
  ProtocolName,
  RecentContactActivity,
} from "../src/protocol/index.js";
import type {
  ChatMessage,
  Contact,
  ForwardNode,
  GroupMember,
  MessageSegment,
} from "../src/types.js";

export interface MockProtocolClientOverrides {
  protocol?: ProtocolName;
  protocolLabel?: string;
  capabilities?: ProtocolCapabilities;
  connect?: (emitStatus: (connected: boolean) => void) => void;
  disconnect?: () => void;
  getLoginInfo?: () => Promise<LoginInfo>;
  getSelfId?: () => number;
  getNickname?: () => string;
  getFriendList?: () => Promise<Contact[]>;
  getGroupList?: () => Promise<Contact[]>;
  getGroupMemberList?: (groupId: number) => Promise<GroupMember[]>;
  getPinnedContacts?: () => Promise<Contact[]>;
  getRecentContactActivity?: (count: number) => Promise<RecentContactActivity[]>;
  getChatHistory?: (
    contact: Contact,
    count?: number,
    beforeMessageId?: number | string
  ) => Promise<ChatMessage[] | null>;
  getMessageSenderId?: (
    messageId: string,
    context?: MessageContext
  ) => Promise<number | null>;
  sendMessage?: (
    chatType: "private" | "group",
    targetId: number,
    content: string | MessageSegment[]
  ) => Promise<number | string | null>;
  getForwardMessage?: (
    id: string,
    inlineContent?: unknown
  ) => Promise<ForwardNode[] | null>;
  getImageUrl?: (file: string) => Promise<string | null>;
  getCustomFaces?: (count?: number, action?: string) => Promise<string[] | null>;
  onMessageRegistered?: (emit: (msg: ChatMessage) => void) => void;
}

export function createMockProtocolClient(
  overrides: MockProtocolClientOverrides = {}
): ProtocolClient {
  let onStatusCb: ((connected: boolean) => void) | null = null;
  let onMessageCb: ((msg: ChatMessage) => void) | null = null;

  return {
    protocol: overrides.protocol ?? "milky",
    protocolLabel: overrides.protocolLabel ?? "Milky",
    capabilities: overrides.capabilities ?? {
      recentContacts: false,
      pinnedContacts: true,
      customFaces: true,
    },
    onMessage(cb) {
      onMessageCb = cb;
      overrides.onMessageRegistered?.(cb);
    },
    onContacts() {},
    onStatus(cb) {
      onStatusCb = cb;
    },
    onSenderNamesChanged() {},
    connect() {
      if (overrides.connect) {
        overrides.connect((connected) => onStatusCb?.(connected));
      } else {
        onStatusCb?.(true);
      }
    },
    disconnect() {
      overrides.disconnect?.();
    },
    refreshMessageSenderNames(messages) {
      return [...messages];
    },
    async getLoginInfo() {
      return overrides.getLoginInfo
        ? overrides.getLoginInfo()
        : { user_id: 1, nickname: "Me" };
    },
    getSelfId() {
      return overrides.getSelfId ? overrides.getSelfId() : 1;
    },
    getNickname() {
      return overrides.getNickname ? overrides.getNickname() : "Me";
    },
    async getFriendList() {
      return overrides.getFriendList ? overrides.getFriendList() : [];
    },
    async getGroupList() {
      return overrides.getGroupList ? overrides.getGroupList() : [];
    },
    async getGroupMemberList(groupId) {
      return overrides.getGroupMemberList
        ? overrides.getGroupMemberList(groupId)
        : [];
    },
    async getPinnedContacts() {
      return overrides.getPinnedContacts
        ? overrides.getPinnedContacts()
        : [];
    },
    async getRecentContactActivity(count) {
      return overrides.getRecentContactActivity
        ? overrides.getRecentContactActivity(count)
        : [];
    },
    async getChatHistory(contact, count, beforeMessageId) {
      return overrides.getChatHistory
        ? overrides.getChatHistory(contact, count, beforeMessageId)
        : [];
    },
    async getMessageSenderId(messageId, context) {
      return overrides.getMessageSenderId
        ? overrides.getMessageSenderId(messageId, context)
        : null;
    },
    async sendMessage(chatType, targetId, content) {
      return overrides.sendMessage
        ? overrides.sendMessage(chatType, targetId, content)
        : 1;
    },
    async getForwardMessage(id, inlineContent) {
      return overrides.getForwardMessage
        ? overrides.getForwardMessage(id, inlineContent)
        : null;
    },
    async getImageUrl(file) {
      return overrides.getImageUrl ? overrides.getImageUrl(file) : null;
    },
    async getCustomFaces(count, action) {
      return overrides.getCustomFaces
        ? overrides.getCustomFaces(count, action)
        : null;
    },
    // Keep reference so unused variable lint does not complain.
    ...(onMessageCb ? {} : {}),
  };
}
