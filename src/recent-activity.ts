import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import type { ChatMessage, Contact } from "./types.js";

const RECENT_ACTIVITY_VERSION = 1;
const MAX_PERSISTED_SESSIONS_PER_ACCOUNT = 500;
const SESSION_KEY_PATTERN = /^(?:friend|group):\d+$/;

interface PersistedRecentActivityFile {
  version: number;
  accounts: Record<string, Record<string, number>>;
}

function recentActivityPath() {
  const dir = process.env.QQ_CLI_CONFIG_DIR || join(homedir(), ".qq-cli");
  return join(dir, "recent-activity.json");
}

function normalizeTimestamp(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) {
    return null;
  }
  return Math.floor(value);
}

function sanitizeActivityMap(raw: unknown): Record<string, number> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return {};
  }
  const result: Record<string, number> = {};
  for (const [key, value] of Object.entries(raw)) {
    if (!SESSION_KEY_PATTERN.test(key)) continue;
    const timestamp = normalizeTimestamp(value);
    if (timestamp !== null) {
      result[key] = timestamp;
    }
  }
  return result;
}

function trimActivityMap(
  activity: Record<string, number>,
  limit = MAX_PERSISTED_SESSIONS_PER_ACCOUNT
): Record<string, number> {
  const entries = Object.entries(activity)
    .filter(
      ([key, value]) =>
        SESSION_KEY_PATTERN.test(key) && normalizeTimestamp(value) !== null
    )
    .sort((a, b) => b[1] - a[1])
    .slice(0, limit);
  return Object.fromEntries(entries);
}

function readAllAccounts(): Record<string, Record<string, number>> {
  try {
    const parsed = JSON.parse(readFileSync(recentActivityPath(), "utf8"));
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return {};
    }
    const rawAccounts = (parsed as Partial<PersistedRecentActivityFile>).accounts;
    if (!rawAccounts || typeof rawAccounts !== "object" || Array.isArray(rawAccounts)) {
      return {};
    }
    const accounts: Record<string, Record<string, number>> = {};
    for (const [accountId, map] of Object.entries(rawAccounts)) {
      if (!/^\d+$/.test(accountId)) continue;
      const sanitized = sanitizeActivityMap(map);
      if (Object.keys(sanitized).length > 0) {
        accounts[accountId] = sanitized;
      }
    }
    return accounts;
  } catch {
    return {};
  }
}

export function readRecentActivity(selfId: number): Record<string, number> {
  if (!Number.isSafeInteger(selfId) || selfId <= 0) return {};
  const accounts = readAllAccounts();
  return accounts[String(selfId)] ?? {};
}

export function mergeRecentActivity(
  base: Record<string, number>,
  updates: Record<string, number>
): { next: Record<string, number>; changed: boolean } {
  let changed = false;
  let next = base;

  for (const [key, rawTimestamp] of Object.entries(updates)) {
    if (!SESSION_KEY_PATTERN.test(key)) continue;
    const timestamp = normalizeTimestamp(rawTimestamp);
    if (timestamp === null) continue;
    const current = base[key] || 0;
    if (timestamp > current) {
      if (!changed) {
        next = { ...base };
        changed = true;
      }
      next[key] = timestamp;
    }
  }

  return { next, changed };
}

export function writeRecentActivity(
  selfId: number,
  activity: Record<string, number>
): void {
  if (!Number.isSafeInteger(selfId) || selfId <= 0) return;
  try {
    const filePath = recentActivityPath();
    mkdirSync(dirname(filePath), { recursive: true });
    const accounts = readAllAccounts();
    const merged = mergeRecentActivity(
      accounts[String(selfId)] ?? {},
      activity
    ).next;
    accounts[String(selfId)] = trimActivityMap(merged);
    const payload: PersistedRecentActivityFile = {
      version: RECENT_ACTIVITY_VERSION,
      accounts,
    };
    writeFileSync(filePath, `${JSON.stringify(payload, null, 2)}\n`, "utf8");
  } catch {
    // Persistence is best-effort; sorting continues using in-memory state.
  }
}

export function contactSessionKey(contact: Pick<Contact, "type" | "id">): string {
  return `${contact.type}:${contact.id}`;
}

export function buildPinnedOrderMap(
  pinnedContacts: readonly Pick<Contact, "type" | "id">[]
): Record<string, number> {
  const order: Record<string, number> = {};
  pinnedContacts.forEach((contact, index) => {
    const key = contactSessionKey(contact);
    if (order[key] === undefined) {
      order[key] = index;
    }
  });
  return order;
}

export function sortContactsForPicker(
  list: readonly Contact[],
  options: {
    pinnedOrder?: Readonly<Record<string, number>>;
    recentActivityAt?: Readonly<Record<string, number>>;
    lastMessageByContact?: ReadonlyMap<string, Pick<ChatMessage, "timestamp">>;
  } = {}
): Contact[] {
  const pinnedOrder = options.pinnedOrder ?? {};
  const recentActivityAt = options.recentActivityAt ?? {};
  const lastMessageByContact = options.lastMessageByContact;

  return [...list].sort((a, b) => {
    const aKey = contactSessionKey(a);
    const bKey = contactSessionKey(b);
    const aPinRank = pinnedOrder[aKey];
    const bPinRank = pinnedOrder[bKey];
    const aPinned = aPinRank !== undefined;
    const bPinned = bPinRank !== undefined;

    if (aPinned !== bPinned) {
      return aPinned ? -1 : 1;
    }

    const aTime = Math.max(
      recentActivityAt[aKey] || 0,
      lastMessageByContact?.get(aKey)?.timestamp || 0
    );
    const bTime = Math.max(
      recentActivityAt[bKey] || 0,
      lastMessageByContact?.get(bKey)?.timestamp || 0
    );

    if (aTime !== bTime) {
      return bTime - aTime;
    }

    if (aPinned && bPinned) {
      return aPinRank - bPinRank;
    }

    return 0;
  });
}
