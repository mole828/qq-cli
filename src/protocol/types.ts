import type {
  ChatMessage,
  Contact,
  ForwardNode,
  GroupMember,
  MessageSegment,
} from "../types.js";

export type ProtocolName = "milky" | "onebot11";

export type MilkyEventTransport = "ws" | "sse";

export interface ProtocolConfig {
  protocol: ProtocolName;
  label: string;
  endpoint: string;
  accessToken?: string;
  eventTransport?: MilkyEventTransport;
}

export interface ProtocolCapabilities {
  readonly recentContacts: boolean;
  readonly pinnedContacts: boolean;
  readonly customFaces: boolean;
}

export interface MessageContext {
  chatType: "private" | "group";
  contactId: number;
}

export interface LoginInfo {
  user_id: number;
  nickname: string;
}

export interface RecentContactActivity {
  contact: Contact;
  timestamp: number;
}

export interface ProtocolClient {
  readonly protocol: ProtocolName;
  readonly protocolLabel: string;
  readonly capabilities: ProtocolCapabilities;

  onMessage(cb: (msg: ChatMessage) => void): void;
  onContacts(cb: (contacts: Contact[]) => void): void;
  onStatus(cb: (connected: boolean) => void): void;
  onSenderNamesChanged(cb: () => void): void;

  connect(): void;
  disconnect(): void;

  refreshMessageSenderNames(messages: readonly ChatMessage[]): ChatMessage[];

  getLoginInfo(): Promise<LoginInfo>;
  getSelfId(): number;
  getNickname(): string;

  getFriendList(): Promise<Contact[]>;
  getGroupList(): Promise<Contact[]>;
  getGroupMemberList(groupId: number): Promise<GroupMember[]>;
  getPinnedContacts(): Promise<Contact[]>;
  getRecentContactActivity(count: number): Promise<RecentContactActivity[]>;

  getChatHistory(
    contact: Contact,
    count?: number,
    beforeMessageId?: number | string
  ): Promise<ChatMessage[] | null>;

  getMessageSenderId(
    messageId: string,
    context?: MessageContext
  ): Promise<number | null>;

  sendMessage(
    chatType: "private" | "group",
    targetId: number,
    content: string | MessageSegment[]
  ): Promise<number | string | null>;

  getForwardMessage(
    id: string,
    inlineContent?: unknown
  ): Promise<ForwardNode[] | null>;

  getImageUrl(file: string): Promise<string | null>;

  getCustomFaces(count?: number, action?: string): Promise<string[] | null>;
}
