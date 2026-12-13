import { expect, test } from "vitest";
import { isShortcutMatch } from "./shortcuts";

const key = {
  key: "Enter",
  code: "Enter",
  isComposing: false,
  repeat: false,
  altKey: false,
  ctrlKey: false,
  metaKey: false,
  shiftKey: false,
};

test("letter shortcuts match their physical key in English and Russian", () => {
  expect(isShortcutMatch({ ...key, key: "s", code: "KeyS" }, "KeyS")).toBe(
    true
  );
  expect(isShortcutMatch({ ...key, key: "ы", code: "KeyS" }, "KeyS")).toBe(
    true
  );
});

test("library search suppresses composition, repeat and modifier events", () => {
  expect(isShortcutMatch(key, "Enter")).toBe(true);
  expect(isShortcutMatch({ ...key, isComposing: true }, "Enter")).toBe(false);
  expect(isShortcutMatch({ ...key, key: "Process" }, "Enter")).toBe(false);
  expect(isShortcutMatch({ ...key, repeat: true }, "Enter")).toBe(false);
  expect(isShortcutMatch({ ...key, altKey: true }, "Enter")).toBe(false);
  expect(
    isShortcutMatch({ ...key, key: "Shift", code: "ShiftLeft" }, "Shift")
  ).toBe(false);
});
