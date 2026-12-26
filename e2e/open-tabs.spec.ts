import { expect, test, type Page } from "@playwright/test";
import { schemaV5Vault } from "./schema-v5-fixture";

type CaptureRequest = {
  type: "TABVAULT_SAVE_TABS";
  tabs: chrome.tabs.Tab[];
  destination: { kind: string; groupId?: string | null; name?: string };
  closeAfterSave: boolean;
};

type BrowserFixture = {
  addTab: (tab: chrome.tabs.Tab) => void;
  updateTab: (id: number, patch: Partial<chrome.tabs.Tab>) => void;
  captures: CaptureRequest[];
  activated: number[];
  focusedWindows: number[];
  removed: number[];
  restored: chrome.tabs.CreateProperties[];
  failWrite: boolean;
};

declare global {
  interface Window {
    openTabsFixture: BrowserFixture;
  }
}

async function installBrowserFixture(page: Page) {
  await page.addInitScript(vault => {
    const event = <Args extends unknown[] = []>() => {
      const listeners = new Set<(...args: Args) => void>();
      return {
        addListener: (listener: (...args: Args) => void) =>
          listeners.add(listener),
        removeListener: (listener: (...args: Args) => void) =>
          listeners.delete(listener),
        emit: (...args: Args) =>
          listeners.forEach(listener => listener(...args)),
      };
    };
    const local = {
      "tabvault-v3": vault,
      "tabvault-storage-mode": "local",
      "tabvault.recentCollections": ["research", "deleted"],
    };
    const tabs = [
      {
        id: 11,
        windowId: 1,
        index: 0,
        groupId: 21,
        active: true,
        pinned: true,
        title: "Alpha article",
        url: "https://example.com/alpha",
      },
      {
        id: 12,
        windowId: 1,
        index: 1,
        groupId: 22,
        title: "Beta article",
        pinned: false,
        url: "https://example.com/beta",
      },
      {
        id: 13,
        windowId: 1,
        index: 2,
        groupId: -1,
        title: "Browser settings",
        url: "chrome://settings/",
      },
      {
        id: 14,
        windowId: 2,
        index: 0,
        groupId: -1,
        title: "Existing article",
        url: vault.library.tabs[0].content.url,
      },
    ] as chrome.tabs.Tab[];
    const windows = [
      { id: 2, focused: false },
      { id: 1, focused: true },
    ];
    const groups = [
      { id: 21, windowId: 1, title: "Writing", color: "blue" },
      { id: 22, windowId: 1, title: "Planning", color: "green" },
    ];
    const onCreated = event();
    const onUpdated = event();
    const onRemoved = event();
    const onAttached = event();
    const onStorageChanged = event<[Record<string, unknown>, string]>();
    const makeStorage = (data: Record<string, unknown>, area: string) => ({
      get: async (key: string | string[]) =>
        Object.fromEntries(
          (Array.isArray(key) ? key : [key]).map(name => [
            name,
            structuredClone(data[name]),
          ])
        ),
      set: async (values: Record<string, unknown>) => {
        if (area === "local" && fixture.failWrite && "tabvault-v3" in values)
          throw new Error("Local storage write rejected");
        Object.assign(data, structuredClone(values));
        onStorageChanged.emit(values, area);
      },
      remove: async (key: string) => {
        delete data[key];
        onStorageChanged.emit({ [key]: {} }, area);
      },
    });
    const fixture: BrowserFixture = {
      captures: [],
      activated: [],
      focusedWindows: [],
      removed: [],
      restored: [],
      failWrite: false,
      addTab(tab) {
        tabs.push(tab);
        onCreated.emit();
      },
      updateTab(id, patch) {
        const tab = tabs.find(tab => tab.id === id)!;
        Object.assign(tab, patch);
        if (patch.windowId !== undefined) onAttached.emit();
        else onUpdated.emit();
      },
    };
    window.openTabsFixture = fixture;
    Object.defineProperty(globalThis, "chrome", {
      configurable: true,
      value: {
        storage: {
          local: makeStorage(local, "local"),
          session: makeStorage({}, "session"),
          onChanged: onStorageChanged,
        },
        runtime: {
          id: "tabvault-test",
          getURL: (path: string) => path,
          onMessage: event(),
          sendMessage: async (
            message:
              | CaptureRequest
              | { type: "TABVAULT_REFRESH_LIBRARY" }
              | { type: "TABVAULT_UNDO_CLOSE"; undoToken: string }
          ) => {
            try {
              if (message.type === "TABVAULT_REFRESH_LIBRARY")
                return { success: true };
              const workerPath = "/src/extension/tab-capture.ts";
              const worker = await import(workerPath);
              if (message.type === "TABVAULT_UNDO_CLOSE")
                return await worker.undoCloseTabs(message.undoToken);
              if (message.type === "TABVAULT_SAVE_TABS") {
                fixture.captures.push(structuredClone(message));
                return await worker.saveTabs(message);
              }
            } catch (error) {
              return { success: false, error: (error as Error).message };
            }
          },
        },
        tabs: {
          query: async (query: chrome.tabs.QueryInfo) =>
            structuredClone(
              query.currentWindow
                ? tabs.filter(tab => tab.windowId === 1)
                : tabs
            ),
          update: async (id: number, patch: Partial<chrome.tabs.Tab>) => {
            if (patch.active) fixture.activated.push(id);
            fixture.updateTab(id, patch);
            return tabs.find(tab => tab.id === id);
          },
          get: async (id: number) =>
            structuredClone(tabs.find(tab => tab.id === id)),
          remove: async (id: number) => {
            const index = tabs.findIndex(tab => tab.id === id);
            if (index < 0) throw new Error("Tab not found");
            fixture.removed.push(id);
            tabs.splice(index, 1);
            onRemoved.emit();
          },
          create: async (properties: chrome.tabs.CreateProperties) => {
            fixture.restored.push(properties);
            const tab = {
              ...properties,
              title: properties.url?.endsWith("/alpha")
                ? "Alpha article"
                : "Beta article",
              id: 100 + fixture.restored.length,
              groupId: -1,
            } as chrome.tabs.Tab;
            fixture.addTab(tab);
            return tab;
          },
          onCreated,
          onUpdated,
          onRemoved,
          onAttached,
          onActivated: event(),
          onMoved: event(),
          onDetached: event(),
          onReplaced: event(),
        },
        windows: {
          getAll: async () => windows,
          getCurrent: async () => windows[1],
          update: async (id: number) => fixture.focusedWindows.push(id),
          get: async (id: number) => windows.find(window => window.id === id),
          onCreated: event(),
          onRemoved: event(),
          onFocusChanged: event(),
        },
        permissions: { contains: async () => false },
        tabGroups: {
          query: async () => groups,
          onCreated: event(),
          onUpdated: event(),
          onRemoved: event(),
          onMoved: event(),
        },
      },
    });
  }, schemaV5Vault);
}

async function openTabs(page: Page) {
  await installBrowserFixture(page);
  await page.setViewportSize({ width: 584, height: 600 });
  await page.goto("/popup.html");
  await expect(
    page.getByRole("region", { name: "Open tab list" })
  ).toBeVisible();
}

const savedState = (page: Page) =>
  page.evaluate(
    async () =>
      (await chrome.storage.local.get("tabvault-v3"))[
        "tabvault-v3"
      ] as typeof schemaV5Vault
  );

test("the sidebar saves the active tab first in Unassigned while the library loads", async ({
  page,
}) => {
  await installBrowserFixture(page);
  let release!: () => void;
  const pending = new Promise<void>(resolve => {
    release = resolve;
  });
  await page.route("**/pages/Home.tsx*", async route => {
    await pending;
    await route.continue();
  });
  try {
    await page.goto("/", { waitUntil: "domcontentloaded" });
    await expect(
      page.getByRole("status", { name: "Loading page" })
    ).toBeVisible();
    await page.getByRole("button", { name: /^Save active tab/ }).click();
    await expect(
      page.getByText("Saved to [Unassigned]", { exact: true })
    ).toBeVisible();
    const { library } = await savedState(page);
    expect(library.vaultGroups).toEqual(schemaV5Vault.library.vaultGroups);
    expect(
      library.tabs.find(tab => tab.content.title === "Alpha article")?.placement
    ).toEqual({ groupId: null, position: 0 });
    expect(
      library.tabs.find(tab => tab.id === "t-1001")?.placement.position
    ).toBe(1);
    expect(await page.evaluate(() => openTabsFixture.removed)).toEqual([]);
  } finally {
    release();
  }
  await expect(page.getByRole("link", { name: "Alpha article" })).toBeVisible();
});

test("shows all windows immediately and highlights title and URL matches", async ({
  page,
}) => {
  await openTabs(page);
  const list = page.getByRole("region", { name: "Open tab list" });
  const first = list.getByRole("heading", { name: /^Current window/ });
  const second = list.getByRole("heading", { name: /^\[Unnamed window 2\]/ });
  await expect(first).toBeInViewport();
  await expect(second).toBeInViewport();
  await expect(list.getByRole("heading", { name: /^Writing/ })).toBeVisible();
  await expect(list.getByRole("heading", { name: /^Planning/ })).toBeVisible();
  const search = page.getByRole("searchbox", { name: "Search open tabs" });
  await search.fill("alpha");
  const alpha = list.getByRole("button", { name: "Switch to Alpha article" });
  await expect(
    alpha.locator("mark").filter({ hasText: /^alpha$/i })
  ).toHaveCount(2);
  await search.fill("/alpha");
  await expect(alpha.locator("mark")).toHaveText("/alpha");
  const beta = page.getByRole("button", { name: "Switch to Beta article" });
  await expect(beta).toBeVisible();
  await expect(list.getByRole("listitem").filter({ has: beta })).toHaveCSS(
    "opacity",
    "0.35"
  );
  const matchesOnly = page.getByRole("button", {
    name: "Show matching tabs only",
  });
  await expect(matchesOnly).toHaveAttribute("aria-pressed", "false");
  await matchesOnly.click();
  await expect(matchesOnly).toHaveAttribute("aria-pressed", "true");
  await expect(beta).toHaveCount(0);
  await alpha.hover();
  await expect(page.getByRole("tooltip")).toContainText(
    "https://example.com/alpha"
  );
  await search.hover();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("tooltip")).toHaveCount(0);
  await alpha.focus();
  await expect(page.getByRole("tooltip")).toContainText(
    "https://example.com/alpha"
  );

  await search.clear();
  await list
    .getByRole("button", { name: "Switch to Existing article" })
    .click();
  expect(
    await page.evaluate(() => ({
      tabs: openTabsFixture.activated,
      windows: openTabsFixture.focusedWindows,
    }))
  ).toEqual({ tabs: [14], windows: [2] });
});

for (const view of ["List", "Block"]) {
  test(`${view} search counts tabs and moves focus between matches in both directions`, async ({
    page,
  }) => {
    await openTabs(page);
    if (view === "Block")
      await page.getByRole("button", { name: "Switch to Block view" }).click();
    const search = page.getByRole("searchbox", { name: "Search open tabs" });
    const count = page.getByRole("status", { name: "Matching tabs" });
    const next = page.getByRole("button", { name: "Next match" });
    const previous = page.getByRole("button", { name: "Previous match" });
    const alpha = page.getByRole("button", { name: "Switch to Alpha article" });
    const beta = page.getByRole("button", { name: "Switch to Beta article" });
    const existing = page.getByRole("button", {
      name: "Switch to Existing article",
    });
    await expect(count).toHaveCount(0);
    await search.fill("article");
    await expect(count).toHaveText("1 of 3");
    await expect(search).toBeFocused();
    await page.setViewportSize({ width: 360, height: 600 });
    const field = (await search.boundingBox())!;
    const counter = (await count.boundingBox())!;
    expect(counter.x).toBeGreaterThanOrEqual(field.x + field.width);
    expect(counter.y).toBeLessThan(field.y + field.height);
    await expect(next).toBeInViewport({ ratio: 1 });
    const active = page.locator("[data-current-match]");
    await expect(active).toHaveCount(1);
    await expect(active).toHaveCSS("outline-style", "solid");
    const matches = page.locator("[data-match]");
    await expect(matches).toHaveCount(3);
    const background = (element: HTMLElement) =>
      getComputedStyle(element).backgroundColor;
    const settings = page.getByRole("button", {
      name: "Switch to Browser settings",
    });
    const dimmed =
      view === "List"
        ? page.getByRole("listitem").filter({ has: settings })
        : settings;
    await expect(dimmed).toHaveCSS("opacity", "0.35");
    const passiveMatches = page.locator(
      "[data-match]:not([data-current-match])"
    );
    const passiveBackgrounds = await passiveMatches.evaluateAll(elements =>
      elements.map(element => getComputedStyle(element).backgroundColor)
    );
    expect(passiveBackgrounds).toHaveLength(2);
    expect(passiveBackgrounds[0]).toBe(passiveBackgrounds[1]);
    expect(passiveBackgrounds[0]).not.toBe(await dimmed.evaluate(background));
    expect(await active.evaluate(background)).not.toBe(passiveBackgrounds[0]);
    await next.click();
    await expect(beta).toBeFocused();
    await expect(count).toHaveText("2 of 3");
    await expect(
      page.locator("[data-current-match]:focus, [data-current-match] :focus")
    ).toHaveAttribute("data-open-tab", "12");
    await previous.click();
    await expect(alpha).toBeFocused();
    await alpha.press("ArrowUp");
    await expect(existing).toBeFocused();
    await expect(count).toHaveText("3 of 3");
    await next.click();
    await expect(alpha).toBeFocused();
    await alpha.dispatchEvent("keydown", { key: "ArrowDown", repeat: true });
    await expect(beta).toBeFocused();
    await page.getByRole("button", { name: "Show matching tabs only" }).click();
    await expect(count).toHaveText("2 of 3");
    await page.evaluate(() =>
      openTabsFixture.updateTab(11, { title: "Alpha revised" })
    );
    await expect(count).toHaveText("1 of 2");
    await expect(active).toHaveCount(1);
    await expect(page.getByText("0 selected", { exact: true })).toBeAttached();
    expect(await page.evaluate(() => openTabsFixture.activated)).toEqual([]);
    await search.fill("no such title or url");
    await expect(count).toHaveText("0 matches");
    await expect(previous).toBeDisabled();
    await expect(next).toBeDisabled();
    await search.clear();
    await expect(next).toHaveCount(0);
    await expect(count).toHaveCount(0);
    await expect(active).toHaveCount(0);
    await expect(dimmed).toHaveCSS("opacity", "1");
    if (view === "List")
      await page.getByRole("checkbox", { name: "Select Beta article" }).click();
    else await beta.click({ button: "right" });
    await expect(dimmed).toHaveCSS("opacity", "0.35");
    await page.emulateMedia({ reducedMotion: "reduce" });
    await search.fill("beta");
    await expect(active).toHaveCSS("animation-name", "none");
    await search.press("ArrowDown");
    await expect(beta).toBeFocused();
  });
}

test("hovering through a tab tip shows the next row and leaving dismisses it", async ({
  page,
}) => {
  await openTabs(page);
  await page.evaluate(() => openTabsFixture.updateTab(12, { groupId: 21 }));
  await expect(page.getByRole("heading", { name: /^Planning/ })).toHaveCount(0);
  const first = page.getByRole("button", { name: "Switch to Alpha article" });
  const next = page.getByRole("button", { name: "Switch to Beta article" });
  const tip = page.getByRole("tooltip");
  await first.hover({ position: { x: 8, y: 12 } });
  await expect(tip).toHaveText([/example\.com\/alpha/]);
  // Move the real pointer to the next favicon even if the previous tip covers it.
  const bounds = (await next.boundingBox())!;
  await page.mouse.move(bounds.x + 8, bounds.y + 5);
  await expect(tip).toHaveText([/example\.com\/beta/]);
  await page.getByRole("searchbox", { name: "Search open tabs" }).hover();
  await expect(tip).toHaveCount(0);
  const recent = page.getByRole("button", { name: "Select recent tabs" });
  await recent.hover();
  await expect(tip).toHaveText([/last 15 minutes/]);
  await page.mouse.move(1, 1);
  await expect(tip).toHaveCount(0);
});

test("a narrow popup shows a readable title and shortened URL on hover and keyboard focus", async ({
  page,
}) => {
  await openTabs(page);
  await page.setViewportSize({ width: 360, height: 600 });
  const url =
    "https://example.com/handbook/typescript/reference/guides/control-flow/narrowing?returnTo=%2Fdocumentation%2Fexamples&section=control-flow-analysis&edition=typescript-handbook";
  await page.evaluate(url => openTabsFixture.updateTab(11, { url }), url);
  await page.getByRole("button", { name: "Switch to Block view" }).click();
  const alpha = page.getByRole("button", { name: "Switch to Alpha article" });
  const content = page.locator('[data-slot="tooltip-content"]:visible');
  await alpha.hover();
  await expect(content).toContainText("Alpha article");
  await expect(content).toContainText("example.com");
  await expect(content).toContainText("…");
  await expect(content).not.toContainText(url);
  const bounds = (await content.boundingBox())!;
  expect(bounds.x).toBeGreaterThanOrEqual(0);
  expect(bounds.x + bounds.width).toBeLessThanOrEqual(360);
  const search = page.getByRole("searchbox", { name: "Search open tabs" });
  await search.hover();
  await expect(content).toHaveCount(0);
  await search.fill("returnTo");
  await search.press("ArrowDown");
  await expect(alpha).toBeFocused();
  await expect(content).toContainText("Alpha article");
  await expect(content).not.toContainText(url);
});

test("keeps literal search and quick selection usable at popup widths", async ({
  page,
}) => {
  await openTabs(page);
  const section = page.getByRole("region", { name: "Open tabs", exact: true });
  const search = section.getByRole("searchbox", { name: "Search open tabs" });
  const filter = section.getByRole("button", {
    name: "Show matching tabs only",
  });
  const layout = section.getByRole("button", { name: "Switch to Block view" });
  const duplicates = section.getByRole("button", {
    name: "Select duplicate open tabs",
  });
  const recent = section.getByRole("button", { name: "Select recent tabs" });
  const bulk = section.getByRole("group", { name: "Tab selection actions" });
  const count = bulk.getByRole("status");
  const clear = bulk.getByRole("button", { name: "Clear selection" });

  await expect(
    section.getByRole("heading", { name: "Open tabs" })
  ).toBeVisible();
  await expect(section.getByText("All windows")).toBeVisible();
  await expect(search).toHaveCount(1);
  await expect(count).toHaveText("0 selected");
  await expect(clear).toHaveCount(0);
  for (const width of [584, 360]) {
    await page.setViewportSize({ width, height: 600 });
    const field = (await search.boundingBox())!;
    expect(field.width).toBeGreaterThanOrEqual(150);
    expect(field.width).toBeLessThanOrEqual(180);
    expect(field.height).toBeGreaterThanOrEqual(26);
    expect(field.height).toBeLessThanOrEqual(28);
    for (const button of [filter, layout]) {
      expect((await button.boundingBox())!.y).toBeCloseTo(field.y, 0);
      await expect(button).toBeInViewport({ ratio: 1 });
    }
    await expect(duplicates).toBeInViewport({ ratio: 1 });
    await expect(recent).toBeInViewport({ ratio: 1 });
  }

  await page.evaluate(() => {
    openTabsFixture.updateTab(11, {
      title: "Alpha article [draft]",
      lastAccessed: Date.now(),
    });
    openTabsFixture.updateTab(12, { url: "https://example.com/alpha" });
  });
  await search.fill("[draft]");
  await expect(search).toBeFocused();
  await expect(section.locator("mark")).toHaveText("[draft]");
  await search.press("Tab");
  await expect(
    section.getByRole("button", { name: "Previous match" })
  ).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(
    section.getByRole("button", { name: "Next match" })
  ).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(filter).toBeFocused();
  await filter.press("Space");
  await expect(filter).toHaveAttribute("aria-pressed", "true");

  await duplicates.press("Enter");
  await expect(search).toHaveValue("");
  await expect(filter).toHaveAttribute("aria-pressed", "false");
  await expect(
    section.getByRole("checkbox", { name: "Select Beta article" })
  ).toBeChecked();
  await expect(count).toHaveText("1 selected");
  await expect(
    bulk.getByRole("button", { name: "Save selected" })
  ).toBeInViewport({ ratio: 1 });
  await recent.press("Enter");
  await expect(
    section.getByRole("checkbox", { name: "Select Alpha article [draft]" })
  ).toBeChecked();
  await expect(
    section.getByRole("checkbox", { name: "Select Beta article" })
  ).not.toBeChecked();
  await clear.press("Enter");
  await expect(count).toHaveText("0 selected");
  await expect(clear).toHaveCount(0);
  await expect(search).toBeFocused();
});

test("saves a Chrome group as a new collection and keeps the browser tab open", async ({
  page,
}) => {
  await openTabs(page);
  await expect(page.getByRole("heading", { name: /^Writing/ })).toBeVisible();
  await expect(page.getByRole("heading", { name: /^Planning/ })).toBeVisible();
  await expect(
    page.getByRole("heading", { name: /^\[Unnamed window 2\]/ })
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Save group", exact: true })
    .first()
    .click();
  const dialog = page.getByRole("dialog");
  await expect(
    dialog.getByLabel("Destination").locator("option:checked")
  ).toHaveText("Unassigned");
  await dialog.getByLabel("Destination").selectOption("new");
  await expect(
    dialog.getByRole("textbox", { name: "Collection name" })
  ).toHaveValue("Writing");
  await expect(
    dialog.getByRole("checkbox", { name: "Close saved tabs after saving" })
  ).not.toBeChecked();
  await dialog
    .getByRole("textbox", { name: "Collection name" })
    .fill("Writing archive");
  await dialog.getByRole("button", { name: "Save tabs", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Switch to Alpha article" })
  ).toBeVisible();
  const vault = await savedState(page);
  const created = vault.library.vaultGroups.find(
    group => group.details.name === "Writing archive"
  );
  expect(created?.details).toMatchObject({
    category: "manual",
    accent: "blue",
  });
  expect(
    vault.library.tabs.find(tab => tab.content.title === "Alpha article")
      ?.placement.groupId
  ).toBe(created?.id);
  expect(await page.evaluate(() => openTabsFixture.removed)).toEqual([]);
});

test("uses recents and searches session destinations, confirming duplicates before capture", async ({
  page,
}) => {
  await openTabs(page);
  const search = page.getByRole("searchbox", { name: "Search open tabs" });
  await search.fill("Existing article");
  // Both the window header and the row offer quick destinations.
  await page
    .getByRole("button", { name: "Save to…", exact: true })
    .last()
    .click();
  await expect(page.getByRole("menuitem", { name: /^Research/ })).toBeVisible();
  await page
    .getByRole("menuitem", { name: "Existing collections" })
    .press("ArrowRight");
  const collections = page.getByRole("textbox", { name: "Search collections" });
  await expect(collections).toBeFocused();
  await collections.fill("session");
  await collections.press("ArrowDown");
  await expect(
    page.getByRole("menuitem", { name: /^Session Aug/ })
  ).toBeFocused();
  await page.keyboard.press("Enter");
  const dialog = page.getByRole("dialog");
  await expect(
    dialog.getByText("1 tab is already in the library.")
  ).toBeVisible();
  expect(await page.evaluate(() => openTabsFixture.captures)).toEqual([]);
  await dialog.getByRole("button", { name: "Save anyway" }).click();
  await expect(dialog).toHaveCount(0);
  const tabs = (await savedState(page)).library.tabs;
  const duplicates = tabs.filter(
    tab => tab.content.url === schemaV5Vault.library.tabs[0].content.url
  );
  expect(duplicates).toHaveLength(3);
  expect(
    duplicates.filter(tab => tab.placement.groupId === "session")
  ).toHaveLength(2);
  expect(await page.evaluate(() => openTabsFixture.removed)).toEqual([]);
});

test("Save window captures only the chosen window and can retry a failed write", async ({
  page,
}) => {
  await openTabs(page);
  const row = page.getByRole("listitem").filter({
    has: page.getByRole("heading", { name: /^\[Unnamed window 2\]/ }),
  });
  const save = row.getByRole("button", { name: "Save window", exact: true });
  await page.evaluate(() => {
    openTabsFixture.failWrite = true;
  });
  await save.click();
  await expect(page.getByText("Local storage write rejected")).toBeVisible();
  await page.evaluate(() => {
    openTabsFixture.failWrite = false;
  });
  await save.click();
  await expect(page.getByText("Saved 1 tab", { exact: true })).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  const { library } = await savedState(page);
  const [session] = library.vaultGroups;
  expect(session.details).toMatchObject({
    name: expect.stringMatching(/^Session /),
    category: "session",
  });
  expect(
    library.tabs
      .filter(tab => tab.placement.groupId === session.id)
      .map(tab => tab.content.title)
  ).toEqual(["Existing article"]);
  expect(await page.evaluate(() => openTabsFixture.removed)).toEqual([]);
});

test("splits a window, reports internal pages, and restores closed pinned tabs", async ({
  page,
}) => {
  await openTabs(page);
  await page
    .getByRole("button", { name: "Save to…", exact: true })
    .first()
    .click();
  await page.getByRole("menuitem", { name: "New collection…" }).click();
  const dialog = page.getByRole("dialog");
  await expect(
    dialog.getByText(/Will save 2 tabs.*Skipping 1 browser/)
  ).toBeVisible();
  await dialog.getByLabel("Destination", { exact: true }).selectOption("split");
  await dialog
    .getByRole("checkbox", { name: "Close saved tabs after saving" })
    .check();
  await dialog.getByRole("button", { name: "Save and close tabs" }).click();
  await expect(
    page.getByRole("button", { name: "Switch to Alpha article" })
  ).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Switch to Browser settings" })
  ).toBeVisible();
  await expect(
    page.getByText("Saved 2 tabs · closed 2 · skipped 1")
  ).toBeVisible();
  const vault = await savedState(page);
  expect(
    vault.library.vaultGroups
      .filter(group => ["Writing", "Planning"].includes(group.details.name))
      .map(group => group.details.accent)
      .sort()
  ).toEqual(["blue", "green"]);
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Switch to Alpha article" }).first()
  ).toBeVisible();
  expect(await page.evaluate(() => openTabsFixture.restored)).toEqual([
    {
      url: "https://example.com/alpha",
      pinned: true,
      index: 0,
      active: false,
      windowId: 1,
    },
    {
      url: "https://example.com/beta",
      pinned: false,
      index: 1,
      active: false,
      windowId: 1,
    },
  ]);
});

test("refreshes live rows, keeps selection on modifier keys and preserves tabs on a failed write", async ({
  page,
}) => {
  await openTabs(page);
  await page
    .getByRole("button", { name: "Switch to Alpha article" })
    .click({ modifiers: ["Control"] });
  await page
    .getByRole("checkbox", { name: "Select Beta article" })
    .click({ modifiers: ["Shift"] });
  await expect(page.getByText("2 selected", { exact: true })).toBeVisible();
  await page
    .getByRole("button", { name: "Pin selected tabs", exact: true })
    .click();
  await expect(
    page.getByRole("button", { name: "Unpin selected tabs", exact: true })
  ).toBeEnabled();
  const beta = page.getByRole("listitem").filter({
    has: page.getByRole("button", { name: "Switch to Beta article" }),
  });
  await expect(beta.getByRole("img", { name: "Pinned" })).toBeVisible();
  await page
    .getByRole("button", { name: "Save selected", exact: true })
    .focus();
  for (const keys of [
    "Alt+Shift",
    "Control+Shift",
    "Meta+Space",
    "Control+Space",
  ])
    await page.keyboard.press(keys);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByText("2 selected", { exact: true })).toBeVisible();
  expect(await page.evaluate(() => openTabsFixture.captures)).toEqual([]);
  await page.evaluate(() => {
    openTabsFixture.updateTab(11, { title: "Alpha updated" });
    openTabsFixture.updateTab(12, { windowId: 2, groupId: -1 });
    openTabsFixture.addTab({
      id: 15,
      index: 1,
      windowId: 1,
      groupId: -1,
      title: "New article",
      url: "https://example.com/new",
    } as chrome.tabs.Tab);
    openTabsFixture.failWrite = true;
  });
  await expect(
    page.getByRole("button", { name: "Switch to Alpha updated" })
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Switch to New article" })
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Save selected", exact: true })
    .click();
  const dialog = page.getByRole("dialog");
  await dialog
    .getByRole("checkbox", { name: "Close saved tabs after saving" })
    .check();
  await dialog.getByRole("button", { name: "Save and close tabs" }).click();
  await expect(dialog.getByRole("alert")).toHaveText(
    "Local storage write rejected"
  );
  expect(
    await page.evaluate(() =>
      openTabsFixture.captures[0].tabs.map(tab => tab.id)
    )
  ).toEqual([11, 12]);
  expect(await page.evaluate(() => openTabsFixture.removed)).toEqual([]);
});

test("expires the Undo action even while the notification is hovered", async ({
  page,
}) => {
  await page.clock.install();
  await openTabs(page);
  await page
    .getByRole("button", { name: "Save group", exact: true })
    .first()
    .click();
  const dialog = page.getByRole("dialog");
  await dialog
    .getByRole("checkbox", { name: "Close saved tabs after saving" })
    .check();
  await dialog.getByRole("button", { name: "Save and close tabs" }).click();
  const undo = page.getByRole("button", { name: "Undo", exact: true });
  await undo.hover();
  const { library } = await savedState(page);
  expect(library.vaultGroups).toEqual(schemaV5Vault.library.vaultGroups);
  expect(
    library.tabs.find(tab => tab.content.title === "Alpha article")?.placement
  ).toEqual({ groupId: null, position: 0 });
  await page.clock.fastForward(10_001);
  await expect(undo).toHaveCount(0);
  expect(await page.evaluate(() => openTabsFixture.removed)).toEqual([11]);
  expect(await page.evaluate(() => openTabsFixture.restored)).toEqual([]);
});

test("quick-saves an individual tab as unassigned without closing it", async ({
  page,
}) => {
  await openTabs(page);
  const row = page.getByRole("listitem").filter({
    has: page.getByRole("button", { name: "Switch to Alpha article" }),
  });
  await row.getByRole("button", { name: "Save to…", exact: true }).click();
  await expect(page.getByRole("menuitem").first()).toHaveText("Unassigned");
  await page.getByRole("menuitem", { name: "New collection…" }).click();
  const dialog = page.getByRole("dialog");
  await expect(
    dialog.getByLabel("Destination").locator("option:checked")
  ).toHaveText("New collection");
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await row.getByRole("button", { name: "Save to…", exact: true }).click();
  await page.getByRole("menuitem", { name: "Unassigned", exact: true }).click();
  await expect(page.getByText("Saved 1 tab", { exact: true })).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(row).toBeVisible();
  expect(
    (await savedState(page)).library.tabs.find(
      tab => tab.content.title === "Alpha article"
    )?.placement.groupId
  ).toBeNull();
  expect(await page.evaluate(() => openTabsFixture.removed)).toEqual([]);
});

test("range saves use the chosen collection even for one eligible tab", async ({
  page,
}) => {
  await openTabs(page);
  const destination = page.getByLabel("Save to", { exact: true });
  const all = page.getByRole("button", {
    name: "Save all tabs in this window",
  });
  await page.getByLabel("Close tabs after saving").uncheck();
  await expect(destination.locator("option:checked")).toHaveText("New session");
  await all.click();
  await expect(page.getByText("2 saved, 0 closed. 1 skipped.")).toBeVisible();
  const batch = await savedState(page);
  const [session] = batch.library.vaultGroups.filter(
    group =>
      !schemaV5Vault.library.vaultGroups.some(
        original => original.id === group.id
      )
  );
  expect(session.details.category).toBe("session");
  expect(
    batch.library.tabs
      .filter(tab => tab.placement.groupId === session.id)
      .map(tab => tab.content.title)
      .sort()
  ).toEqual(["Alpha article", "Beta article"]);

  await page.evaluate(() =>
    openTabsFixture.updateTab(12, { url: "chrome://extensions/" })
  );
  await all.click();
  await expect(page.getByText("1 saved, 0 closed. 2 skipped.")).toBeVisible();
  const single = await savedState(page);
  const created = single.library.vaultGroups.find(
    group =>
      !batch.library.vaultGroups.some(previous => previous.id === group.id)
  );
  expect(created?.details.category).toBe("session");
  expect(
    single.library.tabs
      .filter(tab => tab.placement.groupId === created?.id)
      .map(tab => tab.content.title)
  ).toEqual(["Alpha article"]);
  await destination.selectOption("group:research");
  await page.getByLabel("Close tabs after saving").check();
  const current = page.getByRole("button", {
    name: "Save current tab to Unassigned",
  });
  await current.click();
  await expect(page.getByText("Saved to Unassigned.")).toBeVisible();
  const fixed = await savedState(page);
  expect(
    fixed.library.tabs.find(
      tab =>
        tab.content.title === "Alpha article" && tab.placement.groupId === null
    )?.placement.position
  ).toBe(0);
  expect(fixed.library.vaultGroups).toEqual(single.library.vaultGroups);
  expect(await page.evaluate(() => openTabsFixture.removed)).toEqual([]);
  await expect(destination).toHaveValue("group:research");
  await all.click();
  await expect(page.getByText("1 saved, 1 closed. 2 skipped.")).toBeVisible();
  const chosen = await savedState(page);
  expect(
    chosen.library.tabs.some(
      tab =>
        tab.content.title === "Alpha article" &&
        tab.placement.groupId === "research"
    )
  ).toBe(true);
  await expect(current).toBeDisabled();
});

test("short popups keep search matches reachable with save and sync notices", async ({
  page,
}) => {
  await openTabs(page);
  await page.setViewportSize({ width: 320, height: 400 });
  await page.getByLabel("Close tabs after saving").uncheck();
  await page
    .getByRole("button", { name: "Save all tabs in this window" })
    .click();
  await expect(page.getByText("2 saved, 0 closed. 1 skipped.")).toBeVisible();
  await page.evaluate(() =>
    chrome.storage.local.set({
      "tabvault-sync-status": {
        state: "pending",
        error: "Offline",
        localSavedAt: Date.now(),
      },
    })
  );
  await expect(page.getByRole("alert")).toContainText("Sync paused");
  await page.getByRole("checkbox", { name: "Select Alpha article" }).click();
  const search = page.getByRole("searchbox", { name: "Search open tabs" });
  await search.fill("article");
  const first = page.getByRole("button", { name: "Switch to Alpha article" });
  const last = page.getByRole("button", { name: "Switch to Existing article" });
  await expect(first).toBeInViewport({ ratio: 1 });
  await search.press("ArrowUp");
  await expect(last).toBeInViewport({ ratio: 1 });
  await page.getByRole("button", { name: "Switch to Block view" }).click();
  await expect(last).toBeInViewport({ ratio: 1 });
});

test("the current window can still be renamed in a narrow popup", async ({
  page,
}) => {
  await openTabs(page);
  await page.setViewportSize({ width: 320, height: 500 });
  const rename = page
    .getByRole("heading", { name: /^Current window/ })
    .getByRole("button", { name: "Rename [unnamed window 1]" });
  await expect(rename).toBeVisible();
  expect((await rename.boundingBox())!.width).toBeGreaterThan(30);
  await rename.click();
  await expect(
    page.getByRole("textbox", { name: "Window name" })
  ).toBeFocused();
});

test("window names are prefilled and save on click-away or Tab in both views", async ({
  page,
}) => {
  await openTabs(page);
  const field = page.getByRole("textbox", { name: "Window name" });
  const currentName = page.getByRole("button", {
    name: "Rename [unnamed window 1]",
  });
  const projectName = page.getByRole("button", { name: "Rename project desk" });
  const search = page.getByRole("searchbox", { name: "Search open tabs" });
  const storedName = () =>
    page.evaluate(
      async () =>
        (await chrome.storage.session.get("tabvault.openWindowName.1"))[
          "tabvault.openWindowName.1"
        ]
    );
  await expect(currentName.locator("svg")).toBeVisible();
  await currentName.click();
  await expect(field).toBeFocused();
  await expect(field).toHaveValue("");
  await expect(field).toHaveAttribute("placeholder", "[Unnamed window 1]");
  await search.click();
  await expect(field).toHaveCount(0);
  expect(await storedName()).toBeUndefined();
  await currentName.click();
  await field.fill("  Project desk  ");
  await field.press("Alt+Shift");
  await field.dispatchEvent("keydown", { key: "Enter", isComposing: true });
  await expect(field).toHaveValue("  Project desk  ");
  await page.getByRole("button", { name: "Switch to Block view" }).click();
  await expect(projectName).toBeVisible();
  expect(await storedName()).toBe("Project desk");
  await projectName.press("Space");
  await expect(field).toBeFocused();
  await expect(field).toHaveValue("Project desk");
  expect(
    await field.evaluate((input: HTMLInputElement) => [
      input.selectionStart,
      input.selectionEnd,
    ])
  ).toEqual([0, "Project desk".length]);
  await field.fill("Discard this edit");
  await field.press("Escape");
  await expect(projectName).toBeFocused();
  expect(await storedName()).toBe("Project desk");
  const otherName = page.getByRole("button", {
    name: "Rename [unnamed window 2]",
  });
  await otherName.click();
  await expect(field).toHaveValue("");
  await expect(field).toHaveAttribute("placeholder", "[Unnamed window 2]");
  await field.fill("Reading");
  await field.press("Tab");
  await expect(
    page.getByRole("button", { name: "Switch to Existing article" })
  ).toBeFocused();
  await expect(
    page.getByRole("button", { name: "Rename reading" })
  ).toBeVisible();
  expect(await page.evaluate(() => openTabsFixture.focusedWindows)).toEqual([]);
  await page
    .getByRole("heading", { name: /^Reading/ })
    .getByRole("button", { name: "Focus reading" })
    .click();
  await expect
    .poll(() => page.evaluate(() => openTabsFixture.focusedWindows))
    .toEqual([2]);
  await expect(field).toHaveCount(0);
  await projectName.press("Enter");
  await expect(field).toHaveValue("Project desk");
  await field.fill("  ");
  await field.press("Enter");
  await expect(currentName).toBeFocused();
  expect(await storedName()).toBeUndefined();
});

test("a failed click-away rename keeps the draft for retry and the clicked field focused", async ({
  page,
}) => {
  await openTabs(page);
  await page.evaluate(() => {
    const storage = chrome.storage.session;
    const set = storage.set.bind(storage);
    storage.set = async () => {
      storage.set = set;
      throw new Error("Session storage is unavailable");
    };
  });
  await page.getByRole("button", { name: "Rename [unnamed window 1]" }).click();
  const field = page.getByRole("textbox", { name: "Window name" });
  const search = page.getByRole("searchbox", { name: "Search open tabs" });
  await field.fill("Research");
  await search.click();
  await expect(page.getByText("Could not rename window")).toBeVisible();
  await expect(search).toBeFocused();
  await expect(field).toHaveValue("Research");
  await field.press("Enter");
  await expect(
    page.getByRole("button", { name: "Rename research" })
  ).toBeFocused();
});

test("compact window cards keep their footer directly below their own tabs", async ({
  page,
}) => {
  await openTabs(page);
  const list = page.getByRole("region", { name: "Open tab list" });
  const listName = list.getByRole("button", {
    name: "Rename [unnamed window 1]",
  });
  const listTab = page.getByRole("button", {
    name: "Switch to Browser settings",
  });
  await expect(list.getByRole("listitem").filter({ has: listTab })).toHaveCSS(
    "height",
    "32px"
  );
  await expect(listTab.locator("svg").first()).toHaveCSS("width", "20px");
  await expect(listTab).toHaveCSS("gap", "4px");
  await listName.press("Tab");
  await expect(
    list.getByRole("button", { name: "New tab in [unnamed window 1]" })
  ).toBeFocused();

  await page.getByRole("button", { name: "Switch to Block view" }).click();
  const blocks = page.getByRole("region", { name: "Open tab blocks" });
  const lastTile = blocks.getByRole("button", {
    name: "Switch to Browser settings",
  });
  const otherTile = blocks.getByRole("button", {
    name: "Switch to Existing article",
  });
  const newTab = blocks.getByRole("button", {
    name: "New tab in [unnamed window 1]",
  });
  const otherNewTab = blocks.getByRole("button", {
    name: "New tab in [unnamed window 2]",
  });
  await expect(
    blocks.getByRole("button", { name: "Save group", exact: true })
  ).toHaveCount(2);
  const firstTileBounds = (await lastTile.boundingBox())!;
  const secondTileBounds = (await otherTile.boundingBox())!;
  const firstActionBounds = (await newTab.boundingBox())!;
  const secondActionBounds = (await otherNewTab.boundingBox())!;
  expect(firstTileBounds).toMatchObject({ width: 28, height: 28 });
  expect((await lastTile.locator("svg").boundingBox())!.width).toBe(21);
  await expect(blocks.locator(".open-tab-tiles").first()).toHaveCSS(
    "gap",
    "4px"
  );
  expect(firstActionBounds).toMatchObject({ width: 28, height: 21 });
  expect(firstTileBounds.y).toBeGreaterThan(secondTileBounds.y);
  expect(firstActionBounds.y).toBeGreaterThan(
    firstTileBounds.y + firstTileBounds.height
  );
  expect(secondActionBounds.y).toBeLessThan(firstActionBounds.y);
  for (const card of await blocks.locator(".open-tab-card").all()) {
    const runs = (await card.locator(".open-tab-runs").boundingBox())!;
    const footer = (await card.locator("footer").boundingBox())!;
    expect(footer.height).toBeCloseTo(24, 0);
    expect(footer.y).toBeCloseTo(runs.y + runs.height, 0);
  }

  await lastTile.press("Tab");
  await expect(newTab).toBeFocused();
  const footer = blocks.locator("footer").filter({
    has: page.getByRole("button", { name: "New tab in [unnamed window 1]" }),
  });
  await expect(footer.getByRole("button", { name: /^Focus / })).toHaveCount(0);
  for (const name of ["Save window", "Save to…", "Close [unnamed window 1]"]) {
    await page.keyboard.press("Tab");
    await expect(
      footer.getByRole("button", { name, exact: true })
    ).toBeFocused();
  }
  await otherTile.press("Tab");
  await expect(otherNewTab).toBeFocused();

  const group = blocks.locator(".open-tab-group").first();
  const checkbox = group.getByRole("checkbox");
  await checkbox.click();
  const tile = group.locator('[data-open-tab][aria-pressed="true"]').first();
  const groupBounds = (await group.boundingBox())!;
  const checkboxBounds = (await checkbox.boundingBox())!;
  const tileBounds = (await tile.boundingBox())!;
  expect(checkboxBounds.x - groupBounds.x).toBeGreaterThanOrEqual(8);
  expect(tileBounds.x - groupBounds.x).toBeGreaterThanOrEqual(8);
  expect(
    groupBounds.y + groupBounds.height - tileBounds.y - tileBounds.height
  ).toBeGreaterThanOrEqual(6);
});

test("Block view preserves the shared search and tab selection and remembers its layout", async ({
  page,
}) => {
  await openTabs(page);
  const search = page.getByRole("searchbox", { name: "Search open tabs" });
  await search.fill("alpha");
  await page.getByRole("checkbox", { name: "Select Alpha article" }).click();
  await page.getByRole("button", { name: "Switch to Block view" }).click();

  const blocks = page.getByRole("region", { name: "Open tab blocks" });
  const alpha = blocks.getByRole("button", { name: "Switch to Alpha article" });
  const beta = blocks.getByRole("button", { name: "Switch to Beta article" });
  await expect(search).toHaveValue("alpha");
  await expect(alpha).toHaveAttribute("aria-pressed", "true");
  await expect(alpha).toHaveAttribute("aria-current", "true");
  await expect(alpha).toHaveAttribute("data-match", "true");
  await expect(beta).toHaveAttribute("data-dimmed", "true");
  await expect(blocks.getByRole("heading", { name: /^Writing/ })).toBeVisible();
  await expect(
    blocks.getByRole("heading", { name: /^Planning/ })
  ).toBeVisible();
  await expect(blocks.getByRole("img", { name: "blue" })).toBeVisible();
  await expect(blocks.getByRole("img", { name: "green" })).toBeVisible();
  await expect(alpha.locator("svg")).toBeVisible();
  expect(
    await blocks
      .locator("[data-open-tab]")
      .evaluateAll(tiles =>
        tiles.map(tile => tile.getAttribute("data-open-tab"))
      )
  ).toEqual(["11", "12", "13", "14"]);

  await alpha.hover();
  await expect(page.getByRole("tooltip")).toContainText("Alpha article");
  await expect(page.getByRole("tooltip")).toContainText(
    "https://example.com/alpha"
  );
  await search.hover();
  await page.keyboard.press("Escape");
  await alpha.focus();
  await expect(page.getByRole("tooltip")).toContainText("Alpha article");
  await alpha.press("Shift+ArrowRight");
  await expect(beta).toBeFocused();
  await expect(beta).toHaveAttribute("aria-pressed", "true");
  await beta.press("Space");
  await expect(beta).toHaveAttribute("aria-pressed", "false");
  for (const chord of ["Control+Space", "Alt+Space", "Meta+Space"]) {
    await beta.press(chord);
    await expect(beta).toHaveAttribute("aria-pressed", "false");
  }
  await beta.dispatchEvent("keydown", {
    key: " ",
    code: "Space",
    isComposing: true,
  });
  await expect(beta).toHaveAttribute("aria-pressed", "false");
  await page.keyboard.down("Space");
  await page.keyboard.down("Space");
  await page.keyboard.up("Space");
  await expect(beta).toHaveAttribute("aria-pressed", "true");
  await beta.press("Space");
  expect(await page.evaluate(() => openTabsFixture.activated)).toEqual([]);
  await alpha.press("Space");
  await alpha.press("Space");
  await beta.press("Shift+Space");
  await expect(beta).toHaveAttribute("aria-pressed", "true");
  await beta.press("Space");
  await beta.click({ button: "right" });
  await expect(beta).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("button", { name: "Show matching tabs only" }).click();
  await expect(beta).toHaveCount(0);

  await page.getByRole("button", { name: "Switch to List view" }).click();
  await expect(search).toHaveValue("alpha");
  await expect(page.getByText("2 selected", { exact: true })).toBeVisible();
  await expect(
    page.getByRole("region", { name: "Open tab list" })
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Show matching tabs only" })
  ).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("button", { name: "Switch to Block view" }).click();
  await page.reload();
  await expect(blocks).toBeVisible();
  await expect(search).toHaveValue("");
  await expect(alpha).toHaveAttribute("aria-pressed", "false");
  await blocks
    .getByRole("button", { name: "Switch to Existing article" })
    .press("Enter");
  await expect
    .poll(() =>
      page.evaluate(() => ({
        tabs: openTabsFixture.activated,
        windows: openTabsFixture.focusedWindows,
      }))
    )
    .toEqual({ tabs: [14], windows: [2] });
  await page.getByRole("button", { name: "Switch to List view" }).click();
  await page.reload();
  await expect(
    page.getByRole("region", { name: "Open tab list" })
  ).toBeVisible();
});

test("Block view keeps hundreds of tiles in the popup scroller and adapts to a narrow viewport", async ({
  page,
}) => {
  await openTabs(page);
  await page.evaluate(() => {
    for (let index = 3; index < 503; index++) {
      openTabsFixture.addTab({
        id: 100 + index,
        windowId: index < 502 ? 1 : 2,
        groupId: -1,
        index,
        title: `Scale tab ${index}`,
        url: `https://example.com/${index}`,
      } as chrome.tabs.Tab);
    }
  });
  await page.getByRole("button", { name: "Switch to Block view" }).click();
  const blocks = page.getByRole("region", { name: "Open tab blocks" });
  await expect(blocks.locator("[data-open-tab]")).toHaveCount(504);
  const first = blocks.getByRole("heading", { name: /^Current window/ });
  const second = blocks.getByRole("heading", { name: /^\[Unnamed window 2\]/ });
  expect((await first.boundingBox())!.y).toBeCloseTo(
    (await second.boundingBox())!.y,
    0
  );
  await page.setViewportSize({ width: 360, height: 600 });
  await expect
    .poll(async () => (await second.boundingBox())!.y)
    .toBeGreaterThan((await first.boundingBox())!.y);
  const [writing, planning] = await blocks
    .locator(".open-tab-group")
    .evaluateAll(groups =>
      groups.map(group => group.getBoundingClientRect().toJSON())
    );
  expect(planning.left).toBe(writing.left);
  expect(planning.top).toBeGreaterThan(writing.bottom);
  const last = blocks.getByRole("button", { name: "Switch to Scale tab 502" });
  await expect(last).not.toBeInViewport();
  const search = page.getByRole("searchbox", { name: "Search open tabs" });
  await search.fill("Scale tab 502");
  await expect(last).toBeInViewport();
  await expect(search).toBeFocused();
  expect(
    await blocks.evaluate(region => ({
      scrolled: region.scrollTop > 0,
      noHorizontalOverflow: region.scrollWidth === region.clientWidth,
      documentScroll: document.documentElement.scrollTop,
    }))
  ).toEqual({ scrolled: true, noHorizontalOverflow: true, documentScroll: 0 });
  const before = await blocks.evaluate(region => region.scrollTop);
  await page.getByRole("button", { name: "Switch to List view" }).click();
  await page.getByRole("button", { name: "Switch to Block view" }).click();
  expect(await blocks.evaluate(region => region.scrollTop)).toBe(before);
});
