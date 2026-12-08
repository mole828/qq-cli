import React from "react";
import { homedir } from "node:os";
import { Box, Text } from "ink";
import type { Contact } from "../../types.js";
import { truncateCells } from "../../terminal-text.js";
import { ACCENT, BORDER, DIM, SELECT_GLYPH } from "./palette.js";

interface EmptyStateProps {
  activeSession: Contact | null;
  connected: boolean;
  termWidth: number;
}

/** 12×10 pixel grid for the Antigravity rainbow "A" glyph, rendered in 5 half-block rows. */
const LOGO_PIXELS: ReadonlyArray<ReadonlyArray<string | null>> = [
  [null, null, null, null, null, "#F08829", "#EE6730", null, null, null, null, null],
  [null, null, null, null, "#D5A82B", "#F48629", "#F16731", "#ED4D33", null, null, null, null],
  [null, null, null, "#93BB3D", "#ACAB36", "#DD8E35", "#F46F2E", "#F75F2F", "#EC4A3A", null, null, null],
  [null, null, null, "#7BBE45", "#6AAB54", "#C68A44", "#ED6D3F", "#DD5B49", "#DC454F", null, null, null],
  [null, null, "#71BA47", "#65BA51", "#529F84", "#5286AA", "#7768A7", "#6964BB", "#8F539E", "#91518D", null, null],
  [null, null, "#75BE4A", "#4AB075", "#388CD9", null, null, "#4173E0", "#6563C8", "#8459AB", null, null],
  [null, null, "#56BC71", "#3BA5A1", null, null, null, null, "#4175E7", "#6068D2", null, null],
  [null, "#62BF89", "#57B2CF", "#3F9ED7", null, null, null, null, "#357DFA", "#4176ED", "#5A6DDD", null],
  [null, "#60C099", "#59ADF4", null, null, null, null, null, null, "#317AFA", "#3F76F2", null],
  ["#5CB0F3", "#59ADF4", null, null, null, null, null, null, null, null, "#3177F8", "#3679FC"],
];

function RainbowLogo() {
  const rowPairs = Math.floor(LOGO_PIXELS.length / 2);
  return (
    <Box flexDirection="column" flexShrink={0} marginRight={3}>
      {Array.from({ length: rowPairs }, (_, pairIndex) => {
        const topRow = LOGO_PIXELS[pairIndex * 2];
        const bottomRow = LOGO_PIXELS[pairIndex * 2 + 1];
        return (
          <Text key={pairIndex}>
            {topRow.map((top, colIndex) => {
              const bottom = bottomRow[colIndex];
              if (top && bottom) {
                return (
                  <Text key={colIndex} color={top} backgroundColor={bottom}>
                    ▀
                  </Text>
                );
              }
              if (top) {
                return (
                  <Text key={colIndex} color={top}>
                    ▀
                  </Text>
                );
              }
              if (bottom) {
                return (
                  <Text key={colIndex} color={bottom}>
                    ▄
                  </Text>
                );
              }
              return <Text key={colIndex}> </Text>;
            })}
          </Text>
        );
      })}
    </Box>
  );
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

export function EmptyState({ activeSession, connected, termWidth }: EmptyStateProps) {
  const showLogo = termWidth >= 46;
  const infoWidth = Math.max(termWidth - (showLogo ? 18 : 4), 12);
  const dividerWidth = Math.min(Math.max(termWidth - 2, 16), 54);
  const sessionLine = activeSession
    ? `${activeSession.type === "group" ? "group" : "direct"} · ${activeSession.name}`
    : connected
    ? "OneBot v11 · online"
    : "OneBot v11 · connecting…";
  const hintLine = activeSession
    ? "local session is empty · type below to send"
    : "/session to pick · /help for commands";

  return (
    <Box flexDirection="column" paddingX={1} paddingTop={1}>
      <Box flexDirection="row">
        {showLogo && <RainbowLogo />}
        <Box flexDirection="column" overflow="hidden">
          <Text color={ACCENT} bold wrap="truncate-end">
            {truncateCells("qq-cli · agy", infoWidth)}
          </Text>
          <Text color={DIM} wrap="truncate-end">
            {truncateCells(sessionLine, infoWidth)}
          </Text>
          <Text color={DIM} wrap="truncate-end">
            {truncateCells(hintLine, infoWidth)}
          </Text>
          <Text color={DIM} wrap="truncate-end">
            {truncateCells(displayCwd(), infoWidth)}
          </Text>
        </Box>
      </Box>

      <Box marginTop={1} height={1} overflow="hidden">
        <Text color={BORDER}>{"─".repeat(dividerWidth)}</Text>
      </Box>

      <Box flexDirection="column" marginTop={1}>
        <Text color={DIM} wrap="truncate-end">
          {`${SELECT_GLYPH} Tips for getting started`}
        </Text>
        <Box flexDirection="column" paddingLeft={2}>
          {TIPS.map((tip, index) => (
            <Text key={tip} color={DIM} wrap="truncate-end">
              {truncateCells(`${index + 1}. ${tip}`, Math.max(termWidth - 4, 10))}
            </Text>
          ))}
        </Box>
      </Box>
    </Box>
  );
}
