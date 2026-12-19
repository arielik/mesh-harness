// RL-58 T1: a small terminal for TUI tests. The screen layer writes only the lines that changed, at cursor
// positions, so a test reads what the screen shows now instead of the bytes of one frame. It knows what
// src/cli/tui/screen.ts and the TUI write: CUP (H), ED (J, 2J), EL (K, 2K), SGR and private modes (ignored),
// OSC (skipped), CR and LF. Wide characters take two cells.

import { cpWidth } from "../../src/cli/tui/columns.ts";

export class VtScreen {
  private cells: string[][] = [];
  private r = 0;
  private c = 0;
  private readonly size: () => { width: number; height: number };
  constructor(size: () => { width: number; height: number }) {
    this.size = size;
    this.fit();
  }

  private fit(): { width: number; height: number } {
    const { width, height } = this.size();
    while (this.cells.length < height) this.cells.push([]);
    if (this.cells.length > height) this.cells.length = height;
    for (const row of this.cells) if (row.length > width) row.length = width;
    return { width, height };
  }

  private clearLine(row: number, from: number): void {
    const line = this.cells[row];
    if (line) line.length = Math.min(line.length, from);
  }

  write(data: string): void {
    const { width, height } = this.fit();
    let i = 0;
    while (i < data.length) {
      const ch = data[i] as string;
      if (ch === "\x1b") {
        const rest = data.slice(i);
        // eslint-disable-next-line no-control-regex -- terminal sequences
        const csi = /^\x1b\[([0-9;?<>=]*)([ -/]*)([@-~])/.exec(rest);
        if (csi) {
          const params = csi[1] ?? "";
          const final = csi[3];
          if (!params.startsWith("?")) {
            const nums = params.split(";").map((n) => (n === "" ? undefined : Number(n)));
            if (final === "H" || final === "f") {
              this.r = Math.min(height - 1, Math.max(0, (nums[0] ?? 1) - 1));
              this.c = Math.min(width - 1, Math.max(0, (nums[1] ?? 1) - 1));
            } else if (final === "J") {
              const n = nums[0] ?? 0;
              if (n === 2 || n === 3) for (let r = 0; r < height; r++) this.clearLine(r, 0);
              else {
                this.clearLine(this.r, this.c);
                for (let r = this.r + 1; r < height; r++) this.clearLine(r, 0);
              }
            } else if (final === "K") {
              const n = nums[0] ?? 0;
              this.clearLine(this.r, n === 2 ? 0 : this.c);
            }
          }
          i += csi[0].length;
          continue;
        }
        // eslint-disable-next-line no-control-regex -- OSC to BEL or ST
        const osc = /^\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)?/.exec(rest);
        if (osc) {
          i += osc[0].length;
          continue;
        }
        i += 2;
        continue;
      }
      if (ch === "\r") {
        this.c = 0;
        i++;
        continue;
      }
      if (ch === "\n") {
        this.r = Math.min(height - 1, this.r + 1);
        this.c = 0;
        i++;
        continue;
      }
      const cp = data.codePointAt(i) as number;
      const len = cp > 0xffff ? 2 : 1;
      const w = cpWidth(cp);
      const line = this.cells[this.r] as string[];
      if (this.c + Math.max(1, w) <= width) {
        while (line.length < this.c) line.push(" ");
        line[this.c] = data.slice(i, i + len);
        if (w === 2) line[this.c + 1] = "";
        this.c += w;
      }
      i += len;
    }
  }

  /** The screen as text: one line per row, trailing spaces cut. */
  text(): string {
    this.fit();
    return this.cells.map((row) => row.map((x) => x ?? " ").join("").trimEnd()).join("\n");
  }

  /** One row as text. */
  line(row: number): string {
    return (this.cells[row] ?? []).join("").trimEnd();
  }
}

/** The text of raw writes: a cursor move to a line start becomes a line break, other escapes go. */
export function plainText(raw: string): string {
  // eslint-disable-next-line no-control-regex -- terminal sequences
  return raw.replace(/\x1b\[\d+;\d+H/g, "\n").replace(/\x1b\[[0-9;?]*[A-Za-z]/g, "").replace(/\x1b[()][A-Z0-9]/g, "");
}
