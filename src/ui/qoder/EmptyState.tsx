import React from "react";
import { Box, Text } from "ink";
import type { Contact } from "../../types.js";
import { ACCENT, DIM, WARN } from "./palette.js";
import { truncateCells } from "../../terminal-text.js";

interface EmptyStateProps {
  activeSession: Contact | null;
  connected: boolean;
  termWidth: number;
  protocolLabel?: string;
}

export function EmptyState({
  activeSession,
  connected,
  termWidth,
  protocolLabel = "Milky",
}: EmptyStateProps) {
  if (activeSession) {
    return (
      <Box flexDirection="column" paddingX={1} paddingY={1}>
        <Text bold>
          · {truncateCells(activeSession.name, Math.max(termWidth - 6, 10))}
        </Text>
        <Text color={DIM}>
          └ local session is empty. Type below to append a message.
        </Text>
      </Box>
    );
  }

  return (
    <Box flexDirection="column" paddingX={1} paddingY={1}>
      <Text color={connected ? ACCENT : WARN} bold>
        · {connected ? "Ready" : "Connecting"}
      </Text>
      <Text color={DIM}>
        └{" "}
        {connected
          ? "Use /session to select a session, /contacts to search, or /help."
          : protocolLabel === "Milky"
            ? "Waiting for Milky connection. Check MILKY_URL if this stays here."
            : `Waiting for ${protocolLabel} connection. Check ONEBOT_WS_URL if this stays here.`}
      </Text>
    </Box>
  );
}
