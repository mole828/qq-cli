import React from "react";
import { Box, Text } from "ink";
import { ACCENT, DIM, SELECT_GLYPH, TEXT } from "./palette.js";

export const HELP_ROWS = [
  ["/session <name|id>", "Open the session picker or jump to one match"],
  ["/home", "Return to the home screen and close the active session"],
  ["/contacts [query]", "Search all indexed sessions"],
  ["/groups [query]", "Search channel sessions"],
  ["/friends [query]", "Search direct sessions"],
  ["/audio <path>", "Send a standalone audio message"],
  ["/images off|inline", "Set image display mode"],
  ["/mention <mode>", "Set mention mode: direct, off, or all"],
  ["/faces [refresh]", "Add custom faces to the composer when supported"],
  ["/echo", "Repeat the latest duplicate message in a group"],
  ["/forward <message-id>", "Inspect a merged forward message"],
  ["Tab · Enter", "Select and open nested forward nodes"],
  ["/reply <msgId>", "Set the current session's reply target"],
  ["/ui [codex|qoder|claude_code|agy]", "Switch the terminal UI style"],
  ["/reload", "Reload account info and session index"],
  ["/help · ?", "Show this command panel (? in an empty composer)"],
  ["Tab / Enter", "Accept completion; commands, sessions, IDs, audio paths"],
  ["↑↓ · Esc", "Select completion · close candidates without clearing input"],
  ["Enter / Shift+Enter", "Send message / insert newline"],
  ["Shift+Tab", "Toggle inline images"],
  ["↑ / ↓", "Move draft cursor; scroll history when empty"],
  ["PageUp / PageDown", "Move through message history by half a page"],
  ["End", "Jump to the latest message"],
  ["Cmd+←/→ · Ctrl+A/E", "Jump to the start or end of the composer"],
  ["Ctrl+F", "Open custom faces at the current composer cursor"],
  ["@", "Open group-member mentions at the cursor"],
  ["Esc", "Close panel or clear input"],
  ["Cmd+V / Ctrl+V", "Attach image from the macOS clipboard"],
  ["Backspace", "Remove the last image or face when input is empty"],
  ["Ctrl+Q / Ctrl+C", "Quit"],
  ["/exit", "Quit normally"],
] as const;

export function HelpPanel() {
  return (
    <Box flexDirection="column" paddingX={1} paddingY={1}>
      <Text>
        <Text color={DIM}>{`${SELECT_GLYPH} `}</Text>
        <Text color={TEXT} bold>Shortcuts</Text>
        <Text color={DIM}> · Esc to close</Text>
      </Text>
      <Box marginTop={1} flexDirection="column">
        {HELP_ROWS.map(([keyName, description]) => (
          <Box key={keyName}>
            <Box width={24}>
              <Text color={ACCENT}>  {keyName}</Text>
            </Box>
            <Text color={DIM}>{description}</Text>
          </Box>
        ))}
      </Box>
    </Box>
  );
}
