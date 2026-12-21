import { describe, expect, it } from "vitest";
import { textWidth } from "./columns.ts";
import { forYouView } from "./render.ts";
import { visibleWidth } from "./screen.ts";
import { colorDepth, createTheme, GLYPHS, ICONS, MESH_NIGHT, ROLES, type IconName } from "./theme.ts";

// eslint-disable-next-line no-control-regex -- an escape
const ESC = /\x1b/;

describe("colorDepth", () => {
  it("reads COLORTERM, TERM and NO_COLOR", () => {
    expect(colorDepth({ COLORTERM: "truecolor", TERM: "xterm-256color" })).toBe("truecolor");
    expect(colorDepth({ COLORTERM: "24bit", TERM: "tmux-256color" })).toBe("truecolor");
    expect(colorDepth({ TERM: "xterm-direct" })).toBe("truecolor");
    expect(colorDepth({ TERM: "tmux-256color" })).toBe("256");
    expect(colorDepth({ TERM: "screen-256color" })).toBe("256");
    expect(colorDepth({ TERM: "xterm" })).toBe("16");
    expect(colorDepth({})).toBe("16");
    expect(colorDepth({ TERM: "dumb", COLORTERM: "truecolor" })).toBe("none");
    expect(colorDepth({ NO_COLOR: "1", COLORTERM: "truecolor" })).toBe("none");
    expect(colorDepth({ NO_COLOR: "", TERM: "xterm-256color" })).toBe("256");
  });
});

describe("palette", () => {
  it("names eight roles with a fallback at every depth (text keeps the terminal default)", () => {
    expect(ROLES).toHaveLength(8);
    for (const r of ROLES) {
      const s = MESH_NIGHT.colors[r];
      if (r === "text") continue;
      expect(s.hex).toMatch(/^#[0-9a-f]{6}$/);
      expect(s.c256).toBeGreaterThanOrEqual(16);
      expect(s.c16).toBeDefined();
    }
  });

  it("uses truecolor, 256 or 16-colour codes by depth", () => {
    expect(createTheme({ COLORTERM: "truecolor" }).fg("accent", "x")).toBe("\x1b[38;2;122;162;247mx\x1b[0m");
    expect(createTheme({ TERM: "xterm-256color" }).fg("accent", "x")).toBe("\x1b[38;5;111mx\x1b[0m");
    expect(createTheme({ TERM: "xterm" }).fg("accent", "x")).toBe("\x1b[94mx\x1b[0m");
    expect(createTheme({ TERM: "xterm" }).bgCode("selection")).toBe("\x1b[100m");
    expect(createTheme({ COLORTERM: "truecolor" }).bgCode("selection")).toBe("\x1b[48;2;40;48;64m");
    expect(createTheme({ COLORTERM: "truecolor" }).fg("text", "plain")).toBe("plain");
  });

  it("writes no escape at all under NO_COLOR", () => {
    const t = createTheme({ NO_COLOR: "1", COLORTERM: "truecolor" });
    expect(t.depth).toBe("none");
    const all = [
      ...ROLES.map((r) => t.fg(r, "x")),
      t.bold("b", "warn"),
      t.dim("d"),
      t.rule(5),
      t.ctx(90),
      t.selected("row", 10),
      ...(Object.keys(ICONS) as IconName[]).map((n) => t.icon(n)),
    ];
    for (const s of all) expect(s).not.toMatch(ESC);
    expect(t.selected("row", 10)).toBe("row       ");
    expect(t.icon("needsYou")).toBe("●");
  });
});

describe("selected row", () => {
  it("tints the background over the whole width and keeps the tint after resets inside the line", () => {
    const t = createTheme({ TERM: "xterm-256color" });
    const line = `› ${t.icon("needsYou")} auth-fix ${t.dim("api-server")}`;
    const sel = t.selected(line, 40);
    expect(sel.startsWith("\x1b[48;5;236m")).toBe(true);
    expect(sel.endsWith("\x1b[0m")).toBe(true);
    expect(visibleWidth(sel)).toBe(40);
    // Every reset inside the row is followed by the tint again.
    const inner = sel.slice(0, -4);
    // eslint-disable-next-line no-control-regex -- an SGR reset
    for (const m of inner.matchAll(/\x1b\[0m/g)) expect(inner.slice((m.index ?? 0) + 4).startsWith("\x1b[48;5;236m")).toBe(true);
    expect(sel).not.toContain("\x1b[7m");
  });
});

describe("icons", () => {
  it("are the v2 glyphs, one column each, coloured by role", () => {
    const t = createTheme({ TERM: "xterm-256color" });
    expect((["needsYou", "working", "stalled", "unread", "idle", "decision", "aide", "failed", "upkeep"] as IconName[]).map((n) => ICONS[n].glyph).join("")).toBe("●◐◌✓○◇◆✗▲");
    for (const n of Object.keys(ICONS) as IconName[]) {
      expect(textWidth(ICONS[n].glyph)).toBe(1);
      expect(textWidth(ICONS[n].ascii)).toBe(1);
    }
    expect(t.icon("failed")).toBe("\x1b[38;5;204m✗\x1b[0m");
    expect(t.icon("needsYou")).toBe("\x1b[38;5;179m●\x1b[0m");
    expect(t.icon("upkeep")).toBe("\x1b[38;5;149m▲\x1b[0m");
  });

  it("test_RL62_REQ33_debrief_icon: ≡ in the accent role, = in ASCII; ? stays for hub questions", () => {
    expect(ICONS.debrief).toEqual({ glyph: "≡", ascii: "=", role: "accent" });
    expect(ICONS.question.glyph).toBe("?");
    expect(createTheme({ TERM: "xterm-256color" }).icon("debrief")).toBe("\x1b[38;5;111m≡\x1b[0m");
    expect(createTheme({ MESH_TUI_ASCII: "1", NO_COLOR: "1" }).icon("debrief")).toBe("=");
    expect(forYouView({ key: "debrief:G1.debrief", kind: "debrief" }).icon).toBe("debrief");
    expect(forYouView({ key: "attention:G1.debrief", kind: "debrief_overdue" }).icon).toBe("debrief");
    expect(forYouView({ key: "q:7", kind: "question" }).icon).toBe("question");
  });

  it("are ASCII under MESH_TUI_ASCII=1, rules and dividers too", () => {
    const t = createTheme({ MESH_TUI_ASCII: "1", NO_COLOR: "1" });
    expect(t.ascii).toBe(true);
    expect((Object.keys(ICONS) as IconName[]).map((n) => t.icon(n)).join("")).toBe("*~.vo+#x^?>=>");
    for (const s of (Object.keys(ICONS) as IconName[]).map((n) => t.icon(n))) expect(s).toMatch(/^[\x20-\x7e]$/);
    expect(t.rule(4)).toBe("----");
    expect(t.glyph("divider")).toBe("|");
    expect(createTheme({}).glyph("divider")).toBe(GLYPHS.divider.glyph);
    expect(createTheme({ MESH_TUI_ASCII: "1" }, { ascii: false }).ascii).toBe(false);
  });
});

describe("ctx colour", () => {
  it("is warn from 70 %, bad from 85 %", () => {
    const t = createTheme({ TERM: "xterm" });
    expect(t.ctx(69.4)).toBe("69%");
    expect(t.ctx(70)).toBe("\x1b[33m70%\x1b[0m");
    expect(t.ctx(85, " 85%")).toBe("\x1b[31m 85%\x1b[0m");
  });
});

describe("text helpers", () => {
  it("dims metadata and bolds with a role", () => {
    const t = createTheme({ TERM: "xterm-256color" });
    expect(t.dim("12m")).toBe("\x1b[38;5;245m12m\x1b[0m");
    expect(t.bold("NEEDS YOU", "warn")).toBe("\x1b[1m\x1b[38;5;179mNEEDS YOU\x1b[0m");
    expect(t.rule(3)).toBe("\x1b[38;5;238m───\x1b[0m");
  });
});
