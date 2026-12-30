import {
  setKeybindings,
  TuiAltScreen,
  type Terminal,
} from "@earendil-works/pi-tui";
import { beforeEach, expect, it } from "vite-plus/test";
import { KEYS, MessageBox } from "./message-box.tui.ts";

const UNDO = "\u001b[122;9u"; // Cmd+Z
const REDO = "\u001b[122;10u"; // Cmd+Shift+Z

let box: MessageBox;
beforeEach((): void => {
  setKeybindings(KEYS);
  const same = (text: string): string => {
    return text;
  };
  const terminal = { columns: 80, rows: 24 } as Terminal; // never started
  box = new MessageBox(new TuiAltScreen(terminal), {
    borderColor: same,
    selectList: {
      selectedPrefix: same,
      selectedText: same,
      description: same,
      scrollInfo: same,
      noMatch: same,
    },
  });
  for (const key of "one two") {
    box.handleInput(key);
  }
});

it("undoes with Cmd+Z and redoes with Cmd+Shift+Z", () => {
  box.handleInput(UNDO);
  expect(box.getText()).toBe("one");
  box.handleInput(UNDO);
  expect(box.getText()).toBe("");
  box.handleInput(REDO);
  expect(box.getText()).toBe("one");
  box.handleInput(REDO);
  expect(box.getText()).toBe("one two");
  box.handleInput(REDO); // nothing left
  expect(box.getText()).toBe("one two");
  box.handleInput(UNDO); // a redo can be undone
  expect(box.getText()).toBe("one");
});

it("has nothing to redo once you type again", () => {
  box.handleInput(UNDO);
  box.handleInput("!");
  box.handleInput(REDO);
  expect(box.getText()).toBe("one!");
});

it("brings a long paste back whole", () => {
  const pasted = "a line\n".repeat(30).trim();
  box.handleInput(`\u001b[200~${pasted}\u001b[201~`);
  box.handleInput(UNDO);
  box.handleInput(REDO);
  expect(box.getExpandedText()).toBe(`one two${pasted}`);
});

it("deletes the line with Cmd+Delete, with or without Shift", () => {
  for (const key of ["\u001b[127;9u", "\u001b[127;10u"]) {
    box.setText("one two");
    box.handleInput(key);
    expect(box.getText()).toBe("");
  }
});
