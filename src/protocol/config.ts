import type {
  MilkyEventTransport,
  ProtocolConfig,
  ProtocolName,
} from "./types.js";

export const DEFAULT_PROTOCOL: ProtocolName = "milky";
export const DEFAULT_MILKY_URL = "http://localhost:3010";
export const DEFAULT_ONEBOT_WS_URL = "ws://localhost:3001";

const PROTOCOL_ALIASES: Record<string, ProtocolName> = {
  milky: "milky",
  onebot: "onebot11",
  onebot11: "onebot11",
  "onebot-11": "onebot11",
  "onebot_11": "onebot11",
  "onebot-v11": "onebot11",
  "onebot_v11": "onebot11",
  ob11: "onebot11",
};

export function parseProtocolName(value: string | undefined): ProtocolName | null {
  const normalized = value?.trim().toLowerCase();
  if (!normalized) return null;
  return PROTOCOL_ALIASES[normalized] ?? null;
}

export function protocolLabel(protocol: ProtocolName): string {
  return protocol === "milky" ? "Milky" : "OneBot v11";
}

export function parseMilkyEventTransport(
  value: string | undefined
): MilkyEventTransport {
  return value?.trim().toLowerCase() === "sse" ? "sse" : "ws";
}

/**
 * Resolve the active protocol configuration.
 *
 * Milky is the first-class default protocol:
 * 1. Explicit CLI flag (`--protocol`)
 * 2. Explicit env (`QQ_CLI_PROTOCOL`)
 * 3. Presence of `MILKY_URL` -> Milky
 * 4. Presence of `ONEBOT_WS_URL` (without `MILKY_URL`) -> OneBot v11 fallback
 * 5. Default -> Milky (`http://localhost:3010`)
 */
export function resolveProtocolConfig(options?: {
  protocolArg?: string;
  env?: NodeJS.ProcessEnv;
}): ProtocolConfig {
  const env = options?.env ?? process.env;
  const explicit =
    parseProtocolName(options?.protocolArg) ??
    parseProtocolName(env.QQ_CLI_PROTOCOL);

  const milkyUrl = env.MILKY_URL?.trim();
  const onebotWsUrl = env.ONEBOT_WS_URL?.trim();

  const protocol: ProtocolName = explicit
    ?? (milkyUrl ? "milky" : onebotWsUrl ? "onebot11" : DEFAULT_PROTOCOL);

  if (protocol === "milky") {
    const accessToken = env.MILKY_ACCESS_TOKEN?.trim() || undefined;
    return {
      protocol: "milky",
      label: protocolLabel("milky"),
      endpoint: milkyUrl || DEFAULT_MILKY_URL,
      ...(accessToken ? { accessToken } : {}),
      eventTransport: parseMilkyEventTransport(env.MILKY_EVENT_TRANSPORT),
    };
  }

  const accessToken = env.ONEBOT_ACCESS_TOKEN?.trim() || undefined;
  return {
    protocol: "onebot11",
    label: protocolLabel("onebot11"),
    endpoint: onebotWsUrl || DEFAULT_ONEBOT_WS_URL,
    ...(accessToken ? { accessToken } : {}),
  };
}
