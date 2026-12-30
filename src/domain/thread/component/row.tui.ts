import { styleText } from "node:util";
import { wrapTextWithAnsi, type Component } from "@earendil-works/pi-tui";

const NAME_COLUMN = 9; // "compact" and a gap
const HANG = 2; // a wrapped line goes in further than a new one

// Two columns, a name and what goes with it: a tool call and its lines, or a
// reply's model and cost.
type RowInput = { name: string; lines: Array<string> };
class Row implements Component {
  private readonly input: RowInput;

  constructor(input: RowInput) {
    this.input = { ...input, lines: [...input.lines] };
  }

  // One more line below, such as why a tool call failed.
  addLine(line: string): void {
    this.input.lines.push(line);
  }

  invalidate(): void {}

  render(width: number): Array<string> {
    const { name, lines } = this.input;
    const room = Math.max(10, width - NAME_COLUMN - HANG - 2);
    const drawn: Array<string> = [];
    for (const line of lines) {
      for (const [index, part] of wrapTextWithAnsi(line, room).entries()) {
        let left = "";
        if (drawn.length === 0) {
          left = name;
        }
        let hang = "";
        if (index > 0) {
          hang = " ".repeat(HANG);
        }
        const text = ` ${left.padEnd(NAME_COLUMN)}${hang}${part}`;
        drawn.push(styleText("gray", text));
      }
    }
    return drawn;
  }
}

export { Row };
