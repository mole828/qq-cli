export type ImageMode = "off" | "inline";
/** Selectable UI styles, in `/ui` cycle order. Each mimics one AI coding CLI. */
export const UI_STYLES = ["codex", "qoder", "claude_code", "agy"] as const;
export type UiStyle = (typeof UI_STYLES)[number];
export const DEFAULT_UI_STYLE: UiStyle = "agy";

/** Older or alternative spellings, kept so existing configs keep working. */
const UI_STYLE_ALIASES: Record<string, UiStyle> = {
  classic: "codex",
  "claude-code": "claude_code",
  claude: "claude_code",
  cc: "claude_code",
  antigravity: "agy",
  "antigravity-cli": "agy",
  antigravity_cli: "agy",
};

const DEFAULT_MESSAGE_GAP = 0;

export function parseUiStyle(value: string | undefined): UiStyle | null {
  const normalized = value?.trim().toLowerCase();
  if (!normalized) return null;
  if ((UI_STYLES as readonly string[]).includes(normalized)) {
    return normalized as UiStyle;
  }

  return UI_STYLE_ALIASES[normalized] ?? null;
}

export function nextUiStyle(current: UiStyle): UiStyle {
  return UI_STYLES[(UI_STYLES.indexOf(current) + 1) % UI_STYLES.length];
}

export function getInitialUiStyle(): UiStyle {
  return parseUiStyle(process.env.QQ_CLI_UI) ?? DEFAULT_UI_STYLE;
}

export function parseImageMode(value: string | undefined): ImageMode {
  const normalized = value?.trim().toLowerCase();
  if (
    normalized === "off" ||
    normalized === "inline"
  ) {
    return normalized;
  }

  return "off";
}

export function getInitialImageMode(): ImageMode {
  return parseImageMode(process.env.QQ_CLI_IMAGE_MODE);
}

export function parseMessageGap(value: string | undefined): number {
  if (value === undefined) return DEFAULT_MESSAGE_GAP;

  const parsed = Number.parseInt(value.trim(), 10);
  if (!Number.isFinite(parsed)) return DEFAULT_MESSAGE_GAP;

  return Math.max(parsed, 0);
}

export function getInitialMessageGap(): number {
  return parseMessageGap(process.env.QQ_CLI_MESSAGE_GAP);
}
