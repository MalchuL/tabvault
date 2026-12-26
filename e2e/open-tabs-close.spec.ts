import { expect, test } from "@playwright/test";

test("the Open Tabs Close button only activates on an explicit unmodified gesture", async ({
  page,
}) => {
  await page.addInitScript(() => {
    const event = { addListener() {}, removeListener() {} };
    Object.assign(window, {
      chrome: {
        runtime: { id: "open-tabs-test" },
        storage: {
          local: { get: async () => ({ "tabvault-storage-mode": "local" }) },
        },
        tabs: {
          query: async () => [
            {
              id: 1,
              windowId: 1,
              groupId: -1,
              index: 0,
              title: "Test tab",
              url: "about:blank",
            },
          ],
          remove: async () => {
            const count = Number(document.body.dataset.removeCalls ?? 0);
            document.body.dataset.removeCalls = String(count + 1);
          },
          onCreated: event,
          onRemoved: event,
          onUpdated: event,
          onMoved: event,
          onAttached: event,
          onDetached: event,
          onActivated: event,
          onReplaced: event,
        },
        windows: {
          getAll: async () => [{ id: 1 }],
          getCurrent: async () => ({ id: 1 }),
          onCreated: event,
          onRemoved: event,
          onFocusChanged: event,
        },
        tabGroups: {
          query: async () => [],
          onCreated: event,
          onUpdated: event,
          onRemoved: event,
          onMoved: event,
        },
      },
    });
    document.addEventListener("DOMContentLoaded", () => {
      document.body.dataset.removeCalls = "0";
    });
  });
  await page.goto("/popup.html");
  await page.getByRole("button", { name: "Switch to List view" }).click();
  const close = page.getByRole("button", { name: "Close Test tab" });
  await close.focus();
  for (const chord of [
    "Alt+Shift",
    "Control+Space",
    "Meta+Space",
    "Shift+Enter",
    "Control+Enter",
  ]) {
    await page.keyboard.press(chord);
  }
  await page.keyboard.down("Control");
  await page.keyboard.down("Space");
  await page.keyboard.up("Control");
  await page.keyboard.up("Space");
  await page.keyboard.down("Space");
  await page.keyboard.down("Control");
  await page.keyboard.up("Space");
  await page.keyboard.up("Control");
  const prevented = await close.evaluate(button =>
    [
      { type: "keydown", key: "Enter", repeat: true },
      { type: "keydown", key: "Enter", isComposing: true },
      { type: "keyup", key: "Process", code: "Space" },
    ].map(
      ({ type, ...data }) =>
        !button.dispatchEvent(
          new KeyboardEvent(type, { ...data, bubbles: true, cancelable: true })
        )
    )
  );
  expect(prevented).toEqual([true, true, true]);
  await expect(page.locator("body")).toHaveAttribute("data-remove-calls", "0");
  await close.press("Enter");
  await expect(page.locator("body")).toHaveAttribute("data-remove-calls", "1");
  await close.press("Space");
  await expect(page.locator("body")).toHaveAttribute("data-remove-calls", "2");
  await close.click();
  await expect(page.locator("body")).toHaveAttribute("data-remove-calls", "3");
});
