import { styleText } from "node:util";
import {
  fuzzyFilter,
  Input,
  matchesKey,
  SelectList,
  truncateToWidth,
  visibleWidth,
  type Component,
  type Focusable,
  type SelectItem,
  type SelectListTheme,
} from "@earendil-works/pi-tui";

// A list you search by typing: the search line stays put, and so do the
// columns, whatever is left in the list.
type PickerInput = {
  items: Array<SelectItem>;
  heading: string; // over the descriptions, or empty
  current: string | null; // the one the arrow starts on
  prompt: string; // before what you type
  placeholder: string; // until you type
  rows: number; // how many to show at once
  theme: SelectListTheme;
  onPick: (value: string) => void;
  onErase: () => void; // Delete, with nothing typed
};
class Picker implements Component, Focusable {
  private readonly input: PickerInput;
  private readonly search: Input;
  private list: SelectList;
  private isEmpty = false;

  constructor(input: PickerInput) {
    this.input = input;
    this.search = new Input({
      prompt: ` ${input.prompt}`,
      placeholder: input.placeholder,
      placeholderStyle: input.theme.description,
    });
    this.list = this.listOf(input.items);
    const index = input.items.findIndex((item: SelectItem): boolean => {
      return item.value === input.current;
    });
    this.list.setSelectedIndex(Math.max(0, index));
  }

  get focused(): boolean {
    return this.search.focused;
  }

  set focused(isFocused: boolean) {
    this.search.focused = isFocused;
  }

  // What you typed so far.
  get typed(): string {
    return this.search.getValue();
  }

  handleInput(key: string): void {
    const isForList =
      matchesKey(key, "up") ||
      matchesKey(key, "down") ||
      matchesKey(key, "enter");
    if (isForList) {
      this.list.handleInput(key);
      return;
    }
    const before = this.search.getValue();
    if (before === "" && matchesKey(key, "backspace")) {
      this.input.onErase();
      return;
    }
    this.search.handleInput(key);
    const words = this.search.getValue();
    if (words === before) {
      return;
    }
    const found = fuzzyFilter(this.input.items, words, (item): string => {
      return item.label;
    });
    this.isEmpty = found.length === 0;
    this.list = this.listOf(found);
  }

  invalidate(): void {}

  render(width: number): Array<string> {
    const lines = [...this.search.render(width), ""];
    if (this.isEmpty) {
      return [...lines, styleText("gray", " Nothing matches.")];
    }
    if (this.input.heading !== "") {
      const start = " ".repeat(this.column() + 3); // the arrow's two, and ours
      const heading = truncateToWidth(start + this.input.heading, width, "");
      lines.push(this.input.theme.description(heading));
    }
    for (const line of this.list.render(width - 1)) {
      lines.push(` ${line}`); // in line with the title
    }
    return lines;
  }

  // How wide the names are, with the gap after them.
  private column(): number {
    const widths = this.input.items.map((item: SelectItem): number => {
      return visibleWidth(item.label) + 4;
    });
    return Math.min(60, Math.max(...widths));
  }

  private listOf(items: Array<SelectItem>): SelectList {
    const column = this.column();
    const list = new SelectList(items, this.input.rows, this.input.theme, {
      minPrimaryColumnWidth: column,
      maxPrimaryColumnWidth: column,
    });
    list.onSelect = (item: SelectItem): void => {
      this.input.onPick(item.value);
    };
    return list;
  }
}

export { Picker };
