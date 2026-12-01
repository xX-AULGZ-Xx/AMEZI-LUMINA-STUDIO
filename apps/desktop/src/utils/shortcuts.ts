/**
 * Phase 56: Layout-Independent Keyboard Shortcut Helpers (100% EN + TH Keyboard Support).
 * Uses physical `e.code` so shortcuts work identically whether Windows is on English or Thai layout!
 */

export function isEditableTarget(el: Element | null): boolean {
  if (!el) return false;
  if (
    el instanceof HTMLInputElement ||
    el instanceof HTMLTextAreaElement ||
    el instanceof HTMLSelectElement
  ) {
    return true;
  }
  return (el as HTMLElement).isContentEditable === true;
}

const CODE_MAP: Record<string, string> = {
  BracketLeft: "[",
  BracketRight: "]",
  Backslash: "\\",
  Quote: "'",
  Comma: ",",
  Period: ".",
  Slash: "/",
  Equal: "=",
  Minus: "-",
  Space: "space",
  Enter: "enter",
  NumpadEnter: "enter",
  Escape: "escape",
  Tab: "tab",
  Backspace: "backspace",
  Delete: "delete",
  ArrowLeft: "arrowleft",
  ArrowRight: "arrowright",
  ArrowUp: "arrowup",
  ArrowDown: "arrowdown",
};

/**
 * Returns a normalized lowercase physical key name independent of OS keyboard language (EN/TH):
 * - KeyA..KeyZ -> "a".."z"
 * - Digit0..Digit9 / Numpad0..Numpad9 -> "0".."9"
 * - F1..F12 -> "f1".."f12"
 * - Punctuation & navigation -> "[", "]", "\\", "'", ",", "/", "=", "-", "space", "escape", etc.
 */
export function getPhysicalKey(e: KeyboardEvent): string {
  const code = e.code || "";
  if (code.startsWith("Key") && code.length === 4) {
    return code[3].toLowerCase();
  }
  if (code.startsWith("Digit") && code.length === 6) {
    return code[5];
  }
  if (code.startsWith("Numpad") && code.length === 7 && code[6] >= "0" && code[6] <= "9") {
    return code[6];
  }
  if (/^F\d{1,2}$/.test(code)) {
    return code.toLowerCase();
  }
  if (code in CODE_MAP) {
    return CODE_MAP[code];
  }
  return (e.key || "").toLowerCase();
}
