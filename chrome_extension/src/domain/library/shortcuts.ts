type ShortcutEvent = Pick<
  KeyboardEvent,
  | "key"
  | "code"
  | "isComposing"
  | "repeat"
  | "altKey"
  | "ctrlKey"
  | "metaKey"
  | "shiftKey"
>;

/**
 * Match an unmodified key outside an IME session.
 * Letter bindings use physical codes so changing layouts preserves their meaning.
 * @param {ShortcutEvent} event - Keyboard event from a DOM or React handler.
 * @param {string} shortcut - Named key such as Enter, or physical code such as KeyS.
 * @returns {boolean} Whether a fresh keyboard press matches the shortcut.
 */
export function isShortcutMatch(event: ShortcutEvent, shortcut: string) {
  if (
    event.isComposing ||
    event.key === "Process" ||
    event.repeat ||
    event.altKey ||
    event.ctrlKey ||
    event.metaKey ||
    event.shiftKey ||
    ["Alt", "Control", "Meta", "Shift"].includes(event.key)
  )
    return false;
  return shortcut.startsWith("Key")
    ? event.code === shortcut
    : event.key === shortcut;
}
