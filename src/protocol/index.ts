import { resolveProtocolConfig } from "./config.js";
import { MilkyClient } from "./milky-client.js";
import { OneBot11Client } from "./onebot11-client.js";
import type { ProtocolClient, ProtocolConfig } from "./types.js";

export type {
  LoginInfo,
  MessageContext,
  MilkyEventTransport,
  ProtocolCapabilities,
  ProtocolClient,
  ProtocolConfig,
  ProtocolName,
  RecentContactActivity,
} from "./types.js";
export {
  DEFAULT_MILKY_URL,
  DEFAULT_ONEBOT_WS_URL,
  DEFAULT_PROTOCOL,
  parseMilkyEventTransport,
  parseProtocolName,
  protocolLabel,
  resolveProtocolConfig,
} from "./config.js";
export {
  MilkyClient,
  normalizeMilkyIncomingSegment,
  resolveMilkyEndpoints,
  type MilkyApiResponse,
  type MilkyClientOptions,
} from "./milky-client.js";
export {
  OneBot11Client,
  type OneBot11ClientOptions,
} from "./onebot11-client.js";

export function createProtocolClient(
  options?: ProtocolConfig | { protocolArg?: string; env?: NodeJS.ProcessEnv }
): ProtocolClient {
  const config: ProtocolConfig =
    options && "protocol" in options
      ? options
      : resolveProtocolConfig(options);

  if (config.protocol === "milky") {
    return new MilkyClient({
      endpoint: config.endpoint,
      accessToken: config.accessToken,
      eventTransport: config.eventTransport,
    });
  }

  return new OneBot11Client({
    endpoint: config.endpoint,
    accessToken: config.accessToken,
  });
}
