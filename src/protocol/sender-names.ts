import type { ChatMessage, GroupMember } from "../types.js";

export function normalizeDisplayName(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const name = value.trim();
  return name || undefined;
}

export class SenderNameResolver {
  private friendRemarks = new Map<string, string>();
  private groupMemberCache = new Map<number, Map<string, GroupMember>>();

  clearFriendRemarks() {
    this.friendRemarks.clear();
  }

  setFriendRemark(userId: string, remark: string) {
    const normalized = normalizeDisplayName(remark);
    if (normalized) {
      this.friendRemarks.set(userId, normalized);
    }
  }

  getFriendRemark(userId: string): string | undefined {
    return normalizeDisplayName(this.friendRemarks.get(userId));
  }

  setGroupMembers(groupId: number, members: readonly GroupMember[]) {
    this.groupMemberCache.set(
      groupId,
      new Map(members.map((member) => [member.userId, member]))
    );
  }

  resolve(
    senderId: number,
    groupId: number | undefined,
    sources: {
      remark?: unknown;
      nickname?: unknown;
      card?: unknown;
      fallback?: unknown;
    }
  ): string {
    const member = groupId === undefined
      ? undefined
      : this.groupMemberCache.get(groupId)?.get(String(senderId));
    const groupCard = groupId === undefined
      ? undefined
      : normalizeDisplayName(member?.card) || normalizeDisplayName(sources.card);

    return normalizeDisplayName(this.friendRemarks.get(String(senderId))) ||
      normalizeDisplayName(sources.remark) ||
      groupCard ||
      normalizeDisplayName(sources.nickname) ||
      normalizeDisplayName(member?.nickname) ||
      normalizeDisplayName(sources.fallback) ||
      String(senderId);
  }

  refreshMessages(messages: readonly ChatMessage[]): ChatMessage[] {
    return messages.map((message) => {
      const senderName = this.resolve(
        message.senderId,
        message.chatType === "group" ? message.group_id : undefined,
        {
          nickname: message.senderNickname,
          card: message.senderCard,
          fallback: message.senderName,
        }
      );
      return senderName === message.senderName
        ? message
        : { ...message, senderName };
    });
  }
}
