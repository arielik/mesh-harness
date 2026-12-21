/**
 * RL-59 WP6: the theme. One named palette of eight roles in truecolor, with 256-colour and 16-colour fallbacks
 * chosen from COLORTERM and TERM, and no colour at all under NO_COLOR or TERM=dumb. Helpers draw a selected row as a
 * background tint (not inverse video), dim metadata, and the state icons of the v2 design, which MESH_TUI_ASCII=1
 * swaps for ASCII.
 *
 * Generic: roles and icons are named for what they mean on screen, not for mesh data.
 */
import { visibleWidth } from "./screen.ts";

export type Role = "text" | "dim" | "accent" | "warn" | "bad" | "good" | "selection" | "rule";
export const ROLES: readonly Role[] = ["text", "dim", "accent", "warn", "bad", "good", "selection", "rule"];

/** How many colours the terminal shows. */
export type ColorDepth = "none" | "16" | "256" | "truecolor";

/** One palette colour at each depth. No hex means the terminal's own default (foreground for text). */
export interface Swatch {
  hex?: string | undefined;
  /** xterm 256-colour index. */
  c256?: number | undefined;
  /** SGR foreground code of the 16-colour set (30-37, 90-97); background is this + 10. */
  c16?: number | undefined;
}

export interface Palette {
  name: string;
  colors: Record<Role, Swatch>;
}

/**
 * "mesh night": tuned for dark terminals. Text keeps the terminal's own foreground so a light terminal stays
 * readable; every other role is a colour with a 256 and a 16-colour fallback.
 */
export const MESH_NIGHT: Palette = {
  name: "mesh night",
  colors: {
    text: {},
    dim: { hex: "#7c8494", c256: 245, c16: 90 },
    accent: { hex: "#7aa2f7", c256: 111, c16: 94 },
    warn: { hex: "#e0af68", c256: 179, c16: 33 },
    bad: { hex: "#f7768e", c256: 204, c16: 31 },
    good: { hex: "#9ece6a", c256: 149, c16: 32 },
    selection: { hex: "#283040", c256: 236, c16: 90 },
    rule: { hex: "#3b4252", c256: 238, c16: 90 },
  },
};

/**
 * The colour depth from the environment: NO_COLOR (non-empty) or TERM=dumb → none; COLORTERM truecolor or 24bit, or
 * a TERM ending in -direct → truecolor; a TERM with 256color → 256; else 16.
 */
export function colorDepth(env: Record<string, string | undefined>): ColorDepth {
  if (env.NO_COLOR !== undefined && env.NO_COLOR !== "") return "none";
  const term = env.TERM ?? "";
  if (term === "dumb") return "none";
  const ct = (env.COLORTERM ?? "").toLowerCase();
  if (ct === "truecolor" || ct === "24bit") return "truecolor";
  if (/-direct\b/.test(term)) return "truecolor";
  if (/256col/.test(term)) return "256";
  return "16";
}

/** State icons of the v2 design. Each has a glyph, an ASCII stand-in of the same width (1) and a colour role. */
export type IconName =
  | "needsYou"
  | "working"
  | "stalled"
  | "unread"
  | "idle"
  | "decision"
  | "aide"
  | "failed"
  | "upkeep"
  | "question"
  | "offer"
  | "debrief"
  | "cursor";

export const ICONS: Record<IconName, { glyph: string; ascii: string; role: Role }> = {
  needsYou: { glyph: "●", ascii: "*", role: "warn" },
  working: { glyph: "◐", ascii: "~", role: "accent" },
  stalled: { glyph: "◌", ascii: ".", role: "bad" },
  unread: { glyph: "✓", ascii: "v", role: "good" },
  idle: { glyph: "○", ascii: "o", role: "dim" },
  decision: { glyph: "◇", ascii: "+", role: "warn" },
  aide: { glyph: "◆", ascii: "#", role: "accent" },
  failed: { glyph: "✗", ascii: "x", role: "bad" },
  upkeep: { glyph: "▲", ascii: "^", role: "good" },
  question: { glyph: "?", ascii: "?", role: "warn" },
  offer: { glyph: "→", ascii: ">", role: "accent" },
  /** RL-62 REQ-62-33: a debrief (`?` stays for hub questions). */
  debrief: { glyph: "≡", ascii: "=", role: "accent" },
  cursor: { glyph: "›", ascii: ">", role: "accent" },
};

/** Line glyphs: a rule, a vertical divider, the middle dot used between fields. */
export const GLYPHS = {
  rule: { glyph: "─", ascii: "-" },
  divider: { glyph: "│", ascii: "|" },
  dot: { glyph: "·", ascii: "." },
} as const;

export interface ThemeOptions {
  palette?: Palette | undefined;
  /** Overrides the depth read from the environment. */
  depth?: ColorDepth | undefined;
  /** Overrides MESH_TUI_ASCII. */
  ascii?: boolean | undefined;
}

const RESET = "\x1b[0m";

export interface Theme {
  readonly palette: Palette;
  readonly depth: ColorDepth;
  readonly ascii: boolean;
  /** The SGR sequence that sets a role as foreground ("" for text and under no colour). */
  fgCode(role: Role): string;
  /** The SGR sequence that sets a role as background ("" when none). */
  bgCode(role: Role): string;
  /** Text in a role's colour, then reset. */
  fg(role: Role, text: string): string;
  /** Text in bold (and in a role's colour when given), then reset; plain text under no colour. */
  bold(text: string, role?: Role): string;
  /** Metadata: the dim role. */
  dim(text: string): string;
  /** A state icon, coloured, or its ASCII stand-in under MESH_TUI_ASCII=1. */
  icon(name: IconName): string;
  /** The bare glyph of an icon or line glyph, no colour. */
  glyph(name: IconName | keyof typeof GLYPHS): string;
  /** A horizontal rule of width columns in the rule role. */
  rule(width: number): string;
  /**
   * A selected row: the line padded to width and drawn on the selection tint. Resets inside the line keep the
   * tint. Under no colour the line comes back padded and unchanged (the cursor glyph marks the row).
   */
  selected(line: string, width: number): string;
  /** A context percentage in colour: warn at 70 % and over, bad at 85 % and over (v2). */
  ctx(percent: number, text?: string): string;
}

function hexRgb(hex: string): [number, number, number] {
  const n = Number.parseInt(hex.replace(/^#/, ""), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function code(s: Swatch, depth: ColorDepth, bg: boolean): string {
  if (depth === "none") return "";
  if (depth === "truecolor" && s.hex) return `\x1b[${bg ? 48 : 38};2;${hexRgb(s.hex).join(";")}m`;
  if ((depth === "truecolor" || depth === "256") && s.c256 !== undefined) return `\x1b[${bg ? 48 : 38};5;${s.c256}m`;
  if (s.c16 !== undefined) return `\x1b[${s.c16 + (bg ? 10 : 0)}m`;
  return "";
}

/** Build a theme from the environment (COLORTERM, TERM, NO_COLOR, MESH_TUI_ASCII) and options. */
export function createTheme(env: Record<string, string | undefined>, opts: ThemeOptions = {}): Theme {
  const palette = opts.palette ?? MESH_NIGHT;
  const depth = opts.depth ?? colorDepth(env);
  const ascii = opts.ascii ?? env.MESH_TUI_ASCII === "1";
  const fgCodes = {} as Record<Role, string>;
  const bgCodes = {} as Record<Role, string>;
  for (const r of ROLES) {
    fgCodes[r] = code(palette.colors[r], depth, false);
    bgCodes[r] = code(palette.colors[r], depth, true);
  }
  const fg = (role: Role, text: string): string => (fgCodes[role] ? fgCodes[role] + text + RESET : text);
  const glyph = (name: IconName | keyof typeof GLYPHS): string => {
    const g = name in ICONS ? ICONS[name as IconName] : GLYPHS[name as keyof typeof GLYPHS];
    return ascii ? g.ascii : g.glyph;
  };
  return {
    palette,
    depth,
    ascii,
    fgCode: (role) => fgCodes[role],
    bgCode: (role) => bgCodes[role],
    fg,
    bold: (text, role) => (depth === "none" ? text : `\x1b[1m${role ? fgCodes[role] : ""}${text}${RESET}`),
    dim: (text) => fg("dim", text),
    icon: (name) => fg(ICONS[name].role, glyph(name)),
    glyph,
    rule: (width) => fg("rule", glyph("rule").repeat(Math.max(0, width))),
    selected: (line, width) => {
      const pad = Math.max(0, width - visibleWidth(line));
      const bg = bgCodes.selection;
      if (!bg) return line + " ".repeat(pad);
      // eslint-disable-next-line no-control-regex -- an SGR reset
      const body = line.replace(/\x1b\[0?m/g, RESET + bg);
      return bg + body + " ".repeat(pad) + RESET;
    },
    ctx: (percent, text) => fg(percent >= 85 ? "bad" : percent >= 70 ? "warn" : "text", text ?? `${Math.round(percent)}%`),
  };
}
