import "./env.js";
import { installReactPerfMeasureGuard } from "./react-perf-guard.js";
import React, { useCallback, useState } from "react";
import { render, useWindowSize } from "ink";
import {
  InkPictureProvider,
  type TerminalInfo,
} from "ink-picture";
import { App } from "./App.js";
import { getInitialImageMode, parseImageMode, parseMessageGap } from "./config.js";
import { HistoryApp } from "./HistoryApp.js";
import { readChatHistory } from "./history-file.js";
import { RestartOnResume } from "./RestartOnResume.js";
import { resolveUiStyle, ThemeProvider } from "./ui/theme.js";
import { readUiStyleConfig } from "./ui-config.js";

interface TerminalInfoSample {
  info: TerminalInfo;
  columns: number;
  rows: number;
}

function sameTerminalInfo(a: TerminalInfo, b: TerminalInfo) {
  return (Object.keys(a) as Array<keyof TerminalInfo>).every(
    (key) => a[key] === b[key]
  );
}

function ResponsivePictureProvider({ children }: { children: React.ReactNode }) {
  const { columns, rows } = useWindowSize();
  const [sample, setSample] = useState<TerminalInfoSample | null>(null);

  const handleTerminalInfo = useCallback(
    (info: TerminalInfo) => {
      setSample((current) => {
        if (
          current &&
          current.columns === columns &&
          current.rows === rows &&
          sameTerminalInfo(current.info, info)
        ) {
          return current;
        }

        return { info, columns, rows };
      });
    },
    [columns, rows]
  );

  return (
    <InkPictureProvider
      terminalInfo={sample?.info}
      onTerminalInfoDetection={handleTerminalInfo}
    >
      {children}
    </InkPictureProvider>
  );
}

function getOption(name: string) {
  const exactIndex = process.argv.indexOf(name);
  if (exactIndex >= 0) return process.argv[exactIndex + 1];
  const prefix = `${name}=`;
  return process.argv.find((argument) => argument.startsWith(prefix))?.slice(prefix.length);
}

const historyPath = getOption("--history");
const offsetValue = Number.parseInt(getOption("--offset") || "0", 10);
const initialOffset = Number.isFinite(offsetValue) ? Math.max(offsetValue, 0) : 0;
const imageModeArgument = getOption("--image-mode");
const imageMode = imageModeArgument
  ? parseImageMode(imageModeArgument)
  : getInitialImageMode();
const messageGap = parseMessageGap(
  getOption("--message-gap") ?? process.env.QQ_CLI_MESSAGE_GAP
);
const uiStyle = resolveUiStyle(
  getOption("--ui"),
  process.env.QQ_CLI_UI,
  readUiStyleConfig()
);
const protocolArg = getOption("--protocol");
const history = historyPath ? await readChatHistory(historyPath) : null;

installReactPerfMeasureGuard();

render(
  <ThemeProvider initialStyle={uiStyle}>
    <RestartOnResume>
      {(resumeSession, onSessionChange) => (
        <ResponsivePictureProvider>
          {history ? (
            <HistoryApp
              history={history}
              initialOffset={initialOffset}
              initialImageMode={imageMode}
              messageGap={messageGap}
            />
          ) : (
            <App
              resumeSession={resumeSession}
              onSessionChange={onSessionChange}
              protocolArg={protocolArg}
            />
          )}
        </ResponsivePictureProvider>
      )}
    </RestartOnResume>
  </ThemeProvider>
);
