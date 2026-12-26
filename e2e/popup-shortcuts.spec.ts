import { expect, test } from "@playwright/test";
import { schemaV5Vault } from "./schema-v5-fixture";

test.beforeEach(async ({ page }) => {
  await page.addInitScript(vault => {
    const tabs = [
      {
        id: 11,
        windowId: 5,
        index: 0,
        groupId: -1,
        active: true,
        url: "https://example.com/active",
      },
      {
        id: 12,
        windowId: 5,
        index: 1,
        groupId: -1,
        url: "https://example.com/right",
      },
    ];
    const event = { addListener() {}, removeListener() {} };
    const stored: Record<string, unknown> = {
      "tabvault-v3": vault,
      "tabvault.recentCollections": ["empty", "research"],
    };
    const calls: unknown[] = [];
    const storageListeners: Array<
      Parameters<typeof chrome.storage.onChanged.addListener>[0]
    > = [];
    Object.assign(window, {
      popupCalls: calls,
      chrome: {
        tabs: {
          query: async () => tabs,
          onCreated: event,
          onRemoved: event,
          onUpdated: event,
          onMoved: event,
          onAttached: event,
          onDetached: event,
          onActivated: event,
          onReplaced: event,
          create: async (properties: unknown) => calls.push(properties),
          remove: async (id: number) => calls.push({ removed: id }),
        },
        windows: {
          getAll: async () => [{ id: 5, focused: true }],
          getCurrent: async () => ({ id: 5 }),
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
        runtime: {
          id: "popup-test",
          onMessage: event,
          getURL: (path: string) => path,
          sendMessage: async (message: {
            type: string;
            closeAfterSave?: boolean;
            undoToken?: string;
          }) => {
            if (message.type === "TABVAULT_GET_CLOSE_UNDO") {
              const { "tabvault.closedTabs": entries } =
                await chrome.storage.session.get("tabvault.closedTabs");
              const latest = Object.entries<{
                expiresAt: number;
                pending?: true;
                tabs: unknown[];
              }>(entries ?? {})
                .filter(
                  ([, entry]) => !entry.pending && entry.expiresAt > Date.now()
                )
                .sort(([, a], [, b]) => b.expiresAt - a.expiresAt)[0];
              return latest
                ? {
                    undoToken: latest[0],
                    expiresAt: latest[1].expiresAt,
                    closedCount: latest[1].tabs.length,
                  }
                : null;
            }
            calls.push(message);
            if (message.type === "TABVAULT_UNDO_CLOSE") {
              const { "tabvault.closedTabs": entries } =
                await chrome.storage.session.get("tabvault.closedTabs");
              const entry = entries[message.undoToken!];
              delete entries[message.undoToken!];
              await chrome.storage.session.set({
                "tabvault.closedTabs": entries,
              });
              return { success: true, restoredCount: entry.tabs.length };
            }
            if (message.closeAfterSave) {
              await chrome.tabs.remove(12);
              await chrome.storage.session.set({
                "tabvault.closedTabs": {
                  "restore-12": {
                    tabs: [tabs[1]],
                    expiresAt: Date.now() + 10_000,
                  },
                },
              });
              return {
                success: true,
                savedCount: 1,
                closedCount: 1,
                undoToken: "restore-12",
              };
            }
            return { success: true, savedCount: 1, closedCount: 0 };
          },
        },
        storage: {
          onChanged: {
            addListener: (listener: (typeof storageListeners)[number]) =>
              storageListeners.push(listener),
            removeListener: (listener: (typeof storageListeners)[number]) => {
              const index = storageListeners.indexOf(listener);
              if (index >= 0) storageListeners.splice(index, 1);
            },
          },
          session: {
            get: async (key: string) => ({
              [key]: JSON.parse(sessionStorage.getItem(key) ?? "null"),
            }),
            set: async (values: Record<string, unknown>) => {
              for (const [key, newValue] of Object.entries(values)) {
                sessionStorage.setItem(key, JSON.stringify(newValue));
                for (const listener of storageListeners)
                  listener({ [key]: { newValue } }, "session");
              }
            },
          },
          local: {
            get: async () => stored,
            set: async (values: Record<string, unknown>) =>
              Object.assign(stored, values),
          },
        },
        permissions: { contains: async () => false },
      },
    });
  }, schemaV5Vault);
  await page.goto("/popup.html");
  await expect(page.getByText("2 open")).toBeVisible();
});

test("quick save shows only icons and counts and disables an empty range", async ({
  page,
}) => {
  const capture = page.getByRole("group", {
    name: "Save tabs from this window",
  });
  await expect(page.getByRole("heading", { name: "Save tabs" })).toBeVisible();
  await expect(capture).toHaveAccessibleDescription(
    "Tabs close after they are saved."
  );
  for (const [label, count] of [
    ["Left tabs", 0],
    ["All tabs", 2],
    ["Right tabs", 1],
    ["Selected tabs", 1],
  ] as const) {
    const button = capture.getByRole("button", {
      name: new RegExp(`^Save ${label}`, "i"),
    });
    await expect(button.locator("svg")).toBeVisible();
    await expect(button).toHaveText(String(count));
    await expect(button).toHaveAccessibleDescription(String(count));
    await expect(button).toHaveAttribute("title", /Save the|Save all/);
    if (count === 0) await expect(button).toBeDisabled();
    else await expect(button).toBeEnabled();
  }
  await page.getByLabel("Close tabs after saving").uncheck();
  await expect(capture).toHaveAccessibleDescription(
    "Tabs stay open after saving."
  );
  for (const width of [800, 584, 360, 320]) {
    await page.setViewportSize({ width, height: 500 });
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth)
    ).toBe(width);
    await expect(
      capture.getByRole("button", { name: /Save selected tabs/i })
    ).toBeInViewport();
    const bounds = await capture
      .locator("select, input, [data-selection]")
      .evaluateAll(controls =>
        controls.map(control => {
          const { top, bottom, left, right } = control.getBoundingClientRect();
          return { top, bottom, left, right };
        })
      );
    expect(bounds).toHaveLength(6);
    expect(Math.max(...bounds.map(box => box.top))).toBeLessThan(
      Math.min(...bounds.map(box => box.bottom))
    );
    for (let i = 1; i < bounds.length; i++)
      expect(bounds[i].left).toBeGreaterThanOrEqual(bounds[i - 1].right);
    const current = await page
      .getByRole("button", { name: "Save current tab to Unassigned" })
      .boundingBox();
    expect(current!.y + current!.height).toBeLessThanOrEqual(
      Math.min(...bounds.map(box => box.top))
    );
  }
});

test("popup ignores accidental save activations and offers undo after a click", async ({
  page,
}) => {
  const close = page.getByLabel("Close tabs after saving");
  const save = page.getByRole("button", {
    name: /^Save right tabs/i,
  });
  await expect(close).toBeChecked();
  await save.focus();
  for (const key of [
    "Alt+Shift",
    "Control+Shift",
    "Meta+Space",
    "Control+Enter",
    "Space",
  ]) {
    await page.keyboard.press(key);
  }
  await save.evaluate(button => (button as HTMLButtonElement).click());
  for (const unsafeKey of [
    { key: "Process", isComposing: true },
    { key: "Enter", isComposing: true },
    { key: "Enter", repeat: true },
  ]) {
    const prevented = await save.evaluate(
      (button, init) =>
        !button.dispatchEvent(
          new KeyboardEvent("keydown", {
            code: "Enter",
            bubbles: true,
            cancelable: true,
            ...init,
          })
        ),
      unsafeKey
    );
    expect(prevented).toBe(true);
  }
  await expect
    .poll(() => page.evaluate(() => Reflect.get(window, "popupCalls")))
    .toEqual([]);

  await save.click();
  await expect(page.getByText("1 saved, 1 closed.")).toBeVisible();
  await page.getByRole("button", { name: "Restore 1 closed tab" }).click();
  await expect(page.getByText("Restored 1 tab(s).")).toBeVisible();
  await expect
    .poll(() => page.evaluate(() => Reflect.get(window, "popupCalls")))
    .toEqual([
      {
        type: "TABVAULT_SAVE_TABS",
        tabs: [
          {
            id: 12,
            windowId: 5,
            index: 1,
            groupId: -1,
            url: "https://example.com/right",
          },
        ],
        destination: { kind: "session" },
        closeAfterSave: true,
      },
      { removed: 12 },
      { type: "TABVAULT_UNDO_CLOSE", undoToken: "restore-12" },
    ]);
});

test("unmodified Enter on a focused popup save button can close tabs", async ({
  page,
}) => {
  const save = page.getByRole("button", {
    name: /^Save right tabs/i,
  });
  await expect(page.getByLabel("Close tabs after saving")).toBeChecked();
  await save.press("Enter");
  await expect(
    page.getByRole("button", { name: "Restore 1 closed tab" })
  ).toBeVisible();
  expect(await page.evaluate(() => Reflect.get(window, "popupCalls"))).toEqual([
    {
      type: "TABVAULT_SAVE_TABS",
      tabs: [
        {
          id: 12,
          windowId: 5,
          index: 1,
          groupId: -1,
          url: "https://example.com/right",
        },
      ],
      destination: { kind: "session" },
      closeAfterSave: true,
    },
    { removed: 12 },
  ]);
});

test("popup quick destinations show manual and session collections only", async ({
  page,
}) => {
  const options = page
    .getByLabel("Save to", { exact: true })
    .locator("optgroup option");
  await expect(options).toHaveCount(2);
  await expect(options.nth(0)).toHaveAttribute("value", "group:research");
  await expect(options.nth(1)).toHaveAttribute("value", "group:session");
});

test("Right saves into an existing collection from the same popup", async ({
  page,
}) => {
  await page.getByLabel("Save to", { exact: true }).selectOption("picker");
  await expect(page.getByLabel("Close tabs after saving")).not.toBeChecked();
  const tabsBefore = page.context().pages().length;
  await page
    .getByRole("button", {
      name: /^Save right tabs/i,
    })
    .click();
  const dialog = page.getByRole("dialog", { name: "Save tabs to TabVault" });
  await expect(dialog.getByText("Will save 1 tab.")).toBeVisible();
  await expect(
    dialog.getByLabel("Destination").locator("option:checked")
  ).toHaveText("New collection");
  await dialog
    .getByLabel("Destination", { exact: true })
    .selectOption("existing");
  await expect(dialog.getByRole("button", { name: "Unassigned" })).toHaveCount(
    0
  );
  await dialog.getByRole("button", { name: /^Research/ }).click();
  await dialog.getByRole("button", { name: "Save tabs", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page).toHaveURL(/\/popup\.html$/);
  expect(page.context().pages()).toHaveLength(tabsBefore);
  expect(await page.evaluate(() => Reflect.get(window, "popupCalls"))).toEqual([
    {
      type: "TABVAULT_SAVE_TABS",
      tabs: [
        {
          id: 12,
          windowId: 5,
          index: 1,
          groupId: -1,
          url: "https://example.com/right",
        },
      ],
      destination: { kind: "existing", groupId: "research" },
      closeAfterSave: false,
    },
  ]);
});

test("the current-tab button sends an explicit Unassigned destination and keeps the tab open", async ({
  page,
}) => {
  await page.getByLabel("Save to", { exact: true }).selectOption("picker");
  await page.getByLabel("Close tabs after saving").check();
  await page
    .getByRole("button", { name: "Save current tab to Unassigned" })
    .press("Enter");
  await expect(page.getByText("Saved to Unassigned.")).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByLabel("Save to", { exact: true })).toHaveValue(
    "picker"
  );
  await expect
    .poll(() => page.evaluate(() => Reflect.get(window, "popupCalls")))
    .toEqual([
      {
        type: "TABVAULT_SAVE_TABS",
        tabs: [
          {
            id: 11,
            windowId: 5,
            active: true,
            index: 0,
            groupId: -1,
            url: "https://example.com/active",
          },
        ],
        destination: { kind: "existing", groupId: null, order: "prepend" },
        closeAfterSave: false,
      },
    ]);
});

test("reopening the popup keeps only the time remaining on the original undo", async ({
  page,
}) => {
  const start = new Date("2026-12-07T12:00:00Z");
  await page.clock.install({ time: start });
  await page.clock.pauseAt(new Date(start.getTime() + 1000));
  const restore = page.getByRole("button", { name: "Restore 1 closed tab" });
  await page
    .getByRole("button", {
      name: /^Save right tabs/i,
    })
    .click();
  await expect(page.getByText("1 saved, 1 closed.")).toBeVisible();

  await page.clock.runFor(9_999);
  await page.reload();
  await expect(restore).toBeVisible();
  await page.clock.runFor(1);
  await expect(restore).toBeHidden();

  // An expired entry stays invisible even before the worker's next cleanup.
  await page.reload();
  await expect(page.getByLabel("Save to", { exact: true })).toBeEnabled();
  await expect(restore).toBeHidden();
  expect(
    await page.evaluate(() => sessionStorage.getItem("tabvault.closedTabs"))
  ).toContain("restore-12");
});

test("a reopened popup picks up a close that finishes after initial load", async ({
  page,
}) => {
  await page.reload();
  await expect(page.getByLabel("Save to", { exact: true })).toBeEnabled();
  await page.evaluate(async () => {
    const now = Date.now();
    await chrome.storage.session.set({
      "tabvault.closedTabs": {
        newer: { expiresAt: now + 10_000, tabs: [{}, {}] },
        older: { expiresAt: now + 8_000, tabs: [{}] },
      },
    });
  });
  const restore = page.getByRole("button", { name: "Restore 2 closed tabs" });
  await expect(restore).toBeVisible();
  await restore.click();
  await expect(page.getByText("Restored 2 tab(s).")).toBeVisible();
  await expect(restore).toBeHidden();
  await expect(
    page.getByRole("button", { name: "Restore 1 closed tab" })
  ).toBeVisible();
  expect(await page.evaluate(() => Reflect.get(window, "popupCalls"))).toEqual([
    { type: "TABVAULT_UNDO_CLOSE", undoToken: "newer" },
  ]);
});
