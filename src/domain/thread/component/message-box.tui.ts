import {
  Editor,
  KeybindingsManager,
  matchesKey,
  TUI_KEYBINDINGS,
} from "@earendil-works/pi-tui";

// pi-tui's keys, and the ones a Mac has for the same things.
const KEYS = new KeybindingsManager(TUI_KEYBINDINGS, {
  "tui.editor.undo": ["ctrl+-", "super+z"],
  "tui.editor.deleteToLineStart": [
    "ctrl+u",
    "super+backspace",
    "shift+super+backspace",
  ],
  "tui.editor.deleteWordBackward": [
    "ctrl+w",
    "alt+backspace",
    "shift+alt+backspace",
  ],
});

// The box you type in: pi-tui's, with a redo.
class MessageBox extends Editor {
  // What each undo took away, the latest last. Typing starts it over.
  private undone: Array<string> = [];

  override handleInput(key: string): void {
    if (matchesKey(key, "super+shift+z") || matchesKey(key, "ctrl+.")) {
      const text = this.undone.pop();
      if (text !== undefined) {
        this.setText(text);
      }
      return;
    }
    const before = this.getText();
    const whole = this.getExpandedText(); // with long pastes written out
    super.handleInput(key);
    if (this.getText() === before) {
      return;
    }
    if (KEYS.matches(key, "tui.editor.undo")) {
      this.undone.push(whole);
      return;
    }
    this.undone = [];
  }
}

export { KEYS, MessageBox };
