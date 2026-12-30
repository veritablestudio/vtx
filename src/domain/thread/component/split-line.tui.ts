import {
  truncateToWidth,
  visibleWidth,
  type Component,
} from "@earendil-works/pi-tui";

// One line with something at each end: the left from the very edge, the right
// a space in. In a narrow window only the one that matters most stays, cut to
// fit.
type SplitLineInput = {
  left: string;
  right: string;
  keep: "left" | "right";
};
class SplitLine implements Component {
  private input: SplitLineInput = { left: "", right: "", keep: "right" };

  set(input: SplitLineInput): void {
    this.input = input;
  }

  invalidate(): void {}

  render(width: number): Array<string> {
    const { left, right, keep } = this.input;
    const room = Math.max(1, width - 1);
    const gap = room - visibleWidth(left) - visibleWidth(right);
    if (gap >= 2) {
      return [`${left}${" ".repeat(gap)}${right}`];
    }
    if (keep === "left") {
      return [truncateToWidth(left, room, "…")];
    }
    const cut = truncateToWidth(right, room - 1, "…");
    return [`${" ".repeat(Math.max(0, room - visibleWidth(cut)))}${cut}`];
  }
}

export { SplitLine };
