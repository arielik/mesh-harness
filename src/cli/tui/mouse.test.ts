import { describe, expect, it } from "vitest";
import { disableMouse, enableMouse, extractMouse, isMouse, MOUSE_OFF, MOUSE_ON, parseMouse } from "./mouse.ts";

describe("mouse modes", () => {
  it("asks for press/release in SGR form and turns it off again", () => {
    const writes: string[] = [];
    const out = { write: (d: string) => writes.push(d) };
    enableMouse(out);
    disableMouse(out);
    expect(writes).toEqual([MOUSE_ON, MOUSE_OFF]);
    expect(MOUSE_ON).toBe("\x1b[?1000h\x1b[?1006h");
    expect(MOUSE_OFF).toBe("\x1b[?1006l\x1b[?1000l");
  });
});

describe("parseMouse", () => {
  it("reads a left press and release with 0-based row and col", () => {
    expect(parseMouse("\x1b[<0;1;1M")).toEqual({ kind: "press", row: 0, col: 0, button: 0, delta: 0, shift: false, alt: false, ctrl: false });
    expect(parseMouse("\x1b[<0;12;5m")).toMatchObject({ kind: "release", row: 4, col: 11, button: 0 });
    expect(parseMouse("\x1b[<2;3;4M")).toMatchObject({ kind: "press", button: 2 });
  });

  it("reads the wheel", () => {
    expect(parseMouse("\x1b[<64;10;20M")).toMatchObject({ kind: "wheel", delta: -1, row: 19, col: 9 });
    expect(parseMouse("\x1b[<65;10;20M")).toMatchObject({ kind: "wheel", delta: 1 });
  });

  it("reads modifiers and motion", () => {
    expect(parseMouse("\x1b[<4;1;1M")).toMatchObject({ shift: true, alt: false, ctrl: false });
    expect(parseMouse("\x1b[<16;1;1M")).toMatchObject({ ctrl: true });
    expect(parseMouse("\x1b[<69;1;1M")).toMatchObject({ kind: "wheel", delta: 1, shift: true });
    expect(parseMouse("\x1b[<32;5;5M")).toMatchObject({ kind: "move", button: 0 });
  });

  it("refuses anything that is not exactly one report", () => {
    expect(parseMouse("\x1b[A")).toBeUndefined();
    expect(parseMouse("\x1b[<0;1;1")).toBeUndefined();
    expect(parseMouse("\x1b[<0;0;1M")).toBeUndefined();
    expect(parseMouse("x\x1b[<0;1;1M")).toBeUndefined();
    expect(isMouse("\x1b[<0;1;1M")).toBe(true);
    expect(isMouse("\x1b[B")).toBe(false);
  });
});

describe("extractMouse", () => {
  it("takes reports out of a chunk and leaves the keys in order", () => {
    const { events, rest } = extractMouse("j\x1b[<0;3;2M\x1b[<0;3;2mk\x1b[<65;1;1M\x1b[B");
    expect(events.map((e) => e.kind)).toEqual(["press", "release", "wheel"]);
    expect(rest).toBe("jk\x1b[B");
  });

  it("leaves a report cut at the end of the chunk for the carry buffer", () => {
    const { events, rest } = extractMouse("\x1b[<0;3;2Mq\x1b[<0;3");
    expect(events).toHaveLength(1);
    expect(rest).toBe("q\x1b[<0;3");
  });

  it("returns the chunk as it is when it has no report", () => {
    const chunk = "\x1b[A\x1b[B";
    expect(extractMouse(chunk)).toEqual({ events: [], rest: chunk });
  });
});
