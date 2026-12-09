import React from "react";
import { homedir } from "node:os";
import { Box, Text } from "ink";
import type { Contact } from "../../types.js";
import { truncateCells } from "../../terminal-text.js";
import { ACCENT, DIM, SPARK_GLYPH } from "./palette.js";

interface EmptyStateProps {
  activeSession: Contact | null;
  connected: boolean;
  termWidth: number;
  protocolLabel?: string;
}

function displayCwd() {
  const cwd = process.cwd();
  const home = homedir();
  return cwd === home || cwd.startsWith(`${home}/`) ? `~${cwd.slice(home.length)}` : cwd;
}

const TIPS = [
  "Run /session to open a session, or /contacts to search",
  "Use @ to mention, Ctrl+F for faces, Shift+Tab for images",
  "Press ? or run /help for commands and shortcuts",
];

/** Connection state is reported by the composer's activity line, not here. */
export function EmptyState({ activeSession, termWidth }: EmptyStateProps) {
  const boxWidth = Math.min(Math.max(termWidth - 2, 20), 60);
  const innerWidth = boxWidth - 4;
  const subtitle = activeSession
    ? `${activeSession.type === "group" ? "group" : "direct"} · ${activeSession.name}`
    : "/help for help, /session to pick a session";

  return (
    <Box flexDirection="column" paddingX={1} paddingTop={1}>
      <Box
        width={boxWidth}
        borderStyle="round"
        borderColor={ACCENT}
        paddingX={1}
        flexDirection="column"
      >
        <Text wrap="truncate-end">
          <Text color={ACCENT}>{`${SPARK_GLYPH} `}</Text>
          <Text>Welcome to </Text>
          <Text bold>qq-cli</Text>
          <Text>!</Text>
        </Text>
        <Text> </Text>
        <Text color={DIM} wrap="truncate-end">
          {truncateCells(`  ${subtitle}`, innerWidth)}
        </Text>
        <Text> </Text>
        <Text color={DIM} wrap="truncate-end">
          {truncateCells(`  cwd: ${displayCwd()}`, innerWidth)}
        </Text>
      </Box>

      <Box flexDirection="column" marginTop={1} paddingLeft={1}>
        <Text color={DIM}>Tips for getting started:</Text>
        <Text> </Text>
        {TIPS.map((tip, index) => (
          <Text key={tip} color={DIM} wrap="truncate-end">
            {truncateCells(`${index + 1}. ${tip}`, Math.max(termWidth - 4, 10))}
          </Text>
        ))}
      </Box>
    </Box>
  );
}
