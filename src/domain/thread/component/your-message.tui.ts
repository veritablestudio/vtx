import { styleText } from "node:util";
import {
  visibleWidth,
  wrapTextWithAnsi,
  type Component,
  type RgbColor,
  type TerminalColors,
} from "@earendil-works/pi-tui";

// Something you said: blue, on a soft strip across the screen. The strip's
// color comes later, once the terminal has said what its own colors are.
class YourMessage implements Component {
  private readonly text: string;
  private readonly strip: () => RgbColor | null;

  constructor(text: string, strip: () => RgbColor | null) {
    this.text = text;
    this.strip = strip;
  }

  invalidate(): void {}

  render(width: number): Array<string> {
    const strip = this.strip();
    const room = Math.max(1, width - 2); // a space at each end
    return wrapTextWithAnsi(this.text, room).map((line: string): string => {
      const rest = " ".repeat(Math.max(0, room - visibleWidth(line)));
      const words = ` ${styleText("blue", line)}${rest} `;
      if (strip === null) {
        return words;
      }
      const { r, g, b } = strip;
      return `\u001b[48;2;${r};${g};${b}m${words}\u001b[49m`;
    });
  }
}

// The terminal's background with a little of its blue in it, so it's soft in
// a light theme and a dark one. Null when the terminal didn't say.
function stripFor({
  background,
  foreground,
  palette,
}: TerminalColors): RgbColor | null {
  const tint = palette?.[4] ?? foreground;
  if (background === undefined || tint === undefined) {
    return null;
  }
  const mix = (from: number, to: number): number => {
    return Math.round(from + (to - from) * 0.12);
  };
  return {
    r: mix(background.r, tint.r),
    g: mix(background.g, tint.g),
    b: mix(background.b, tint.b),
  };
}

export { stripFor, YourMessage };
