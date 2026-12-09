import React from "react";
import { homedir } from "node:os";
import { Box, Text } from "ink";
import type { Contact } from "../../types.js";
import { truncateCells } from "../../terminal-text.js";
import { ACCENT, BORDER, DIM, FAINT, SELECT_GLYPH } from "./palette.js";

interface EmptyStateProps {
  activeSession: Contact | null;
  connected: boolean;
  termWidth: number;
  protocolLabel?: string;
}

/**
 * 12×10 pixel grid for the Antigravity "A" mark rendered in 5 half-block rows,
 * using softened low-glare gradient tones to keep the welcome screen calm.
 */
const LOGO_PIXELS: ReadonlyArray<ReadonlyArray<string | null>> = [
  [null, null, null, null, null, "#B86E2B", "#B5542E", null, null, null, null, null],
  [null, null, null, null, "#A3832D", "#BA6C2B", "#B8552E", "#B34332", null, null, null, null],
  [null, null, null, "#739138", "#868534", "#AA7133", "#BA5B2D", "#BC4F2E", "#B24036", null, null, null],
  [null, null, null, "#62943E", "#578649", "#9A6E3B", "#B55A38", "#AA4C40", "#A83D45", null, null, null],
  [null, null, "#5B913F", "#529146", "#457E6B", "#456B86", "#605584", "#565293", "#71467C", "#72446F", null, null],
  [null, null, "#5E9442", "#40895E", "#3470A8", null, null, "#3A5EAD", "#53529D", "#694B86", null, null],
  [null, null, "#49925C", "#36817E", null, null, null, null, "#3A60B2", "#4F55A4", null, null],
  [null, "#51956E", "#4A8BA0", "#397DA7", null, null, null, null, "#3266C0", "#3A61B7", "#4B59AC", null],
  [null, "#509679", "#4B88BE", null, null, null, null, null, null, "#2F64C0", "#3861BB", null],
  ["#4D8ABD", "#4B88BE", null, null, null, null, null, null, null, null, "#2F62BE", "#3364C2"],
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

export function EmptyState({
  activeSession,
  connected,
  termWidth,
  protocolLabel = "Milky",
}: EmptyStateProps) {
  const showLogo = termWidth >= 46;
  const infoWidth = Math.max(termWidth - (showLogo ? 18 : 4), 12);
  const dividerWidth = Math.min(Math.max(termWidth - 2, 16), 54);
  const sessionLine = activeSession
    ? `${activeSession.type === "group" ? "group" : "direct"} · ${activeSession.name}`
    : connected
    ? `${protocolLabel} · online`
    : `${protocolLabel} · connecting…`;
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
          <Text color={FAINT} wrap="truncate-end">
            {truncateCells(sessionLine, infoWidth)}
          </Text>
          <Text color={FAINT} wrap="truncate-end">
            {truncateCells(hintLine, infoWidth)}
          </Text>
          <Text color={FAINT} wrap="truncate-end">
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
            <Text key={tip} color={FAINT} wrap="truncate-end">
              {truncateCells(`${index + 1}. ${tip}`, Math.max(termWidth - 4, 10))}
            </Text>
          ))}
        </Box>
      </Box>
    </Box>
  );
}
