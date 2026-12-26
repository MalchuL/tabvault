import { chromium, expect, test, type CDPSession } from "@playwright/test";
import { once } from "node:events";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { resolve } from "node:path";
import type { PersistedVault } from "../chrome_extension/src/domain/library/types";

async function connectPopup(session: CDPSession, url: string) {
  const { targetInfos } = await session.send("Target.getTargets");
  const target = targetInfos.find(info => info.url === url);
  expect(target, "native toolbar popup CDP target").toBeDefined();
  const { sessionId } = await session.send("Target.attachToTarget", {
    targetId: target!.targetId,
    flatten: false,
  });
  let messageId = 0;

  async function send<Result>(method: string, params: object = {}) {
    const id = ++messageId;
    const result = new Promise<Result>((resolve, reject) => {
      const receive = (response: { sessionId: string; message: string }) => {
        if (response.sessionId !== sessionId) return;
        const message = JSON.parse(response.message);
        if (message.id !== id) return;
        session.off("Target.receivedMessageFromTarget", receive);
        if (message.error) reject(new Error(message.error.message));
        else resolve(message.result);
      };
      session.on("Target.receivedMessageFromTarget", receive);
    });
    await session.send("Target.sendMessageToTarget", {
      sessionId,
      message: JSON.stringify({ id, method, params }),
    });
    return result;
  }

  async function evaluate<Result>(expression: string) {
    const response = await send<{
      result: { value: Result };
      exceptionDetails?: object;
    }>("Runtime.evaluate", { expression, returnByValue: true });
    expect(response.exceptionDetails).toBeUndefined();
    return response.result.value;
  }

  async function click(selector: string, label?: string) {
    const { x, y } = await evaluate<{ x: number; y: number }>(`(() => {
      const candidates = [...document.querySelectorAll(${JSON.stringify(selector)})];
      const label = ${JSON.stringify(label ?? null)};
      const target = label ? candidates.find(item => item.textContent.trim() === label) : candidates[0];
      const bounds = target.getBoundingClientRect();
      return { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 };
    })()`);
    for (const type of ["mousePressed", "mouseReleased"]) {
      await send("Input.dispatchMouseEvent", {
        type,
        x,
        y,
        button: "left",
        clickCount: 1,
      });
    }
  }

  async function screenshot(path: string | undefined) {
    if (!path) return;
    const { data } = await send<{ data: string }>("Page.captureScreenshot", {
      format: "png",
    });
    writeFileSync(path, Buffer.from(data, "base64"));
  }

  return { send, evaluate, click, screenshot };
}

function launchExtension(args: string[] = []) {
  const extension = resolve("dist/public");
  expect(
    existsSync(resolve(extension, "manifest.json")),
    "Build dist/public with pnpm build before running the unpacked extension test."
  ).toBe(true);
  const manifest = JSON.parse(
    readFileSync(resolve(extension, "manifest.json"), "utf8")
  );
  expect(manifest.action.default_popup).toBe("popup.html");
  return chromium.launchPersistentContext("", {
    viewport: null,
    channel: "chromium",
    args: [
      ...args,
      "--screen-info={1440x1000}",
      "--window-size=1280,900",
      `--disable-extensions-except=${extension}`,
      `--load-extension=${extension}`,
    ],
  });
}

function createTabSite() {
  return createServer((request, response) => {
    response.setHeader("Content-Type", "text/html; charset=utf-8");
    const pages: Record<string, [string, string, string]> = {
      "/handbook/editorial-calendar": [
        "Editorial calendar · Team handbook",
        "E",
        "#406946",
      ],
      "/docs/typescript/narrowing": [
        "Narrowing · TypeScript Handbook",
        "TS",
        "#245d93",
      ],
      "/guides/accessibility/buttons": [
        "Button patterns · Accessibility guide",
        "A",
        "#7d427f",
      ],
      "/notes/release-planning": [
        "Release planning · Project notes",
        "R",
        "#aa4b33",
      ],
    };
    const [title, initials, color] = pages[
      request.url?.split("?")[0] ?? ""
    ] ?? ["TabVault test page", "T", "#465569"];
    const icon = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" rx="6" fill="${color}"/><text x="16" y="23" text-anchor="middle" fill="white" font-size="21" font-family="sans-serif">${initials}</text></svg>`;
    response.end(
      `<!doctype html><title>${title}</title><link rel="icon" href="data:image/svg+xml,${encodeURIComponent(icon)}"><h1>${title}</h1>`
    );
  });
}

test("the built toolbar popup lists every window, saves collections and undoes closing", async ({
  launchOptions,
}) => {
  const context = await launchExtension(launchOptions.args);
  const fixture = createTabSite();
  try {
    await once(fixture.listen(0, "127.0.0.1"), "listening");
    const address = fixture.address();
    if (!address || typeof address === "string")
      throw new Error("Missing browser fixture address");
    const worker =
      context.serviceWorkers()[0] ??
      (await context.waitForEvent("serviceworker"));
    const { protocol, host } = new URL(worker.url());
    const extensionUrl = `${protocol}//${host}`;
    const source = `http://127.0.0.1:${address.port}`;
    const popup = context.pages()[0];
    const { firstWindow, secondWindow, pinned, writing, research, active } =
      await worker.evaluate(async origin => {
        await chrome.storage.local.set({ "tabvault-storage-mode": "local" });
        const [initial] = await chrome.tabs.query({ active: true });
        const firstWindow = initial.windowId;
        await chrome.tabs.update(initial.id!, {
          url: `${origin}/notes/release-planning`,
        });
        const pinned = await chrome.tabs.create({
          windowId: firstWindow,
          url: `${origin}/handbook/editorial-calendar`,
          pinned: true,
          active: false,
        });
        const writing = await chrome.tabs.create({
          windowId: firstWindow,
          url: `${origin}/docs/typescript/narrowing`,
          index: 1,
          active: false,
        });
        const writingGroup = await chrome.tabs.group({ tabIds: writing.id! });
        await chrome.tabGroups.update(writingGroup, {
          title: "Writing",
          color: "blue",
        });
        const secondWindow = (await chrome.windows.create({
          url: `${origin}/guides/accessibility/buttons`,
          focused: false,
        }))!.id!;
        const [research] = await chrome.tabs.query({
          windowId: secondWindow,
        });
        const researchGroup = await chrome.tabs.group({
          tabIds: research.id!,
          createProperties: { windowId: secondWindow },
        });
        await chrome.tabGroups.update(researchGroup, {
          title: "Research",
          color: "green",
        });
        return {
          firstWindow,
          secondWindow,
          pinned: pinned.id,
          writing: writing.id,
          research: research.id,
          active: initial.id,
        };
      }, source);
    const openSourceTabs = () =>
      worker.evaluate(
        async origin =>
          (await chrome.tabs.query({})).filter(tab =>
            tab.url?.startsWith(origin)
          ),
        source
      );
    await expect
      .poll(async () => (await openSourceTabs()).map(tab => tab.title).sort())
      .toEqual([
        "Button patterns · Accessibility guide",
        "Editorial calendar · Team handbook",
        "Narrowing · TypeScript Handbook",
        "Release planning · Project notes",
      ]);
    expect(
      await worker.evaluate(async () =>
        (await chrome.tabGroups.query({})).map(group => [
          group.title,
          group.windowId,
        ])
      )
    ).toEqual(
      expect.arrayContaining([
        ["Writing", firstWindow],
        ["Research", secondWindow],
      ])
    );
    const popupUrl = `${extensionUrl}/popup.html`;
    const cdp = await context.newCDPSession(popup);
    await worker.evaluate(async windowId => {
      await chrome.windows.update(windowId, {
        focused: true,
        state: "maximized",
      });
      await chrome.action.openPopup({ windowId });
    }, firstWindow);
    const popupContexts = await worker.evaluate(() =>
      chrome.runtime.getContexts({
        contextTypes: ["POPUP"] as chrome.runtime.ContextType[],
      })
    );
    expect(popupContexts.map(item => [item.documentUrl, item.tabId])).toEqual([
      [popupUrl, -1],
    ]);
    const native = await connectPopup(cdp, popupUrl);
    await expect
      .poll(() =>
        native.evaluate(
          `!!document.querySelector('[aria-label="Open tab blocks"]')`
        )
      )
      .toBe(true);
    await native.click('[aria-label="Switch to List view"]');
    await expect
      .poll(() => native.evaluate("document.body.innerText"))
      .toContain("Button patterns");
    await expect
      .poll(() =>
        native.evaluate("!!document.querySelector('#save-controls:enabled')")
      )
      .toBe(true);
    await expect
      .poll(() =>
        native.evaluate(`(() => {
      const list = document.querySelector('[aria-label="Open tab list"]');
      const action = document.querySelector('[data-selection="left"]');
      const {top, bottom} = list.getBoundingClientRect();
      return {
        viewport: [innerWidth, innerHeight],
        outerDocumentFits: document.scrollingElement.scrollHeight <= innerHeight &&
          document.scrollingElement.scrollWidth <= innerWidth,
        listBelowActions: top >= action.getBoundingClientRect().bottom,
        listFits: bottom > top && bottom <= innerHeight && list.getBoundingClientRect().right <= innerWidth,
      };
    })()`)
      )
      .toEqual({
        viewport: [800, 600],
        outerDocumentFits: true,
        listBelowActions: true,
        listFits: true,
      });
    await native.screenshot(process.env.TABVAULT_POPUP_SCREENSHOT);
    await native.click('[aria-label="Switch to Block view"]');
    await native.click('h2 button[aria-label="Rename [unnamed window 1]"]');
    await expect
      .poll(() =>
        native.evaluate("document.activeElement?.getAttribute('aria-label')")
      )
      .toBe("Window name");
    expect(await native.evaluate("document.activeElement.value")).toBe("");
    await native.send("Input.insertText", { text: "Project desk" });
    await native.click(".popup-heading");
    await expect
      .poll(() =>
        native.evaluate(
          "document.querySelector('.open-tab-card h2')?.textContent"
        )
      )
      .toContain("Project desk");
    // Both window cards fit across the native popup and end with their own actions.
    await expect
      .poll(() =>
        native.evaluate(`(() => {
      const cards = [...document.querySelectorAll(".open-tab-card")];
      const headings = cards.map(card => card.querySelector("h2").getBoundingClientRect());
      return headings.length === 2 && Math.abs(headings[0].top - headings[1].top) < 2 &&
        headings[1].left > headings[0].right && document.scrollingElement.scrollWidth <= innerWidth &&
        cards.every(card => {
          const footer = card.querySelector("footer")?.getBoundingClientRect();
          const tabs = card.querySelector(".open-tab-runs").getBoundingClientRect();
          return footer && footer.top >= tabs.bottom && Math.abs(footer.bottom - card.getBoundingClientRect().bottom) <= 1;
        });
    })()`)
      )
      .toBe(true);
    const getTabIds = () =>
      worker.evaluate(async () =>
        (await chrome.tabs.query({})).map(tab => tab.id).sort()
      );
    const nativeTabIds = await getTabIds();
    await native.click("#save-current");
    await expect
      .poll(() =>
        native.evaluate("document.querySelector('#result').textContent")
      )
      .toBe("Saved to Unassigned.");
    const activeSave = await worker.evaluate(
      async () =>
        (await chrome.storage.local.get("tabvault-v3"))[
          "tabvault-v3"
        ] as PersistedVault
    );
    expect(activeSave.library.vaultGroups).toHaveLength(0);
    expect(activeSave.library.tabs).toMatchObject([
      {
        content: { url: `${source}/notes/release-planning` },
        placement: { groupId: null, position: 0 },
      },
    ]);
    await native.evaluate(`(() => {
      const destination = document.querySelector("#destination");
      destination.value = "picker";
      destination.dispatchEvent(new Event("change", { bubbles: true }));
      return true;
    })()`);
    await native.click("#close-after-save");
    await native.click('[data-selection="left"]');
    await expect
      .poll(() =>
        native.evaluate("document.querySelector('[role=dialog]')?.innerText")
      )
      .toContain("Will save 2 tabs.");
    expect(await getTabIds()).toEqual(nativeTabIds);

    await native.evaluate(`(() => {
      const field = document.querySelector('[role=dialog] input[id$="-name"]');
      field.focus();
      field.select();
    })()`);
    await native.send("Input.insertText", { text: "Capture integration" });
    await native.click('[role="dialog"] button', "Save and close tabs");
    await expect
      .poll(() => native.evaluate("document.body.innerText"))
      .toContain("Saved 2 tabs · closed 2");
    expect(await getTabIds()).toEqual(
      nativeTabIds.filter(id => id !== pinned && id !== writing)
    );
    expect((await openSourceTabs()).map(tab => tab.id).sort()).toEqual(
      [active, research].sort()
    );

    const reopenedPopup = await context.newPage();
    await reopenedPopup.goto(popupUrl);
    await expect(
      reopenedPopup.getByRole("heading", { name: /Project desk/ })
    ).toBeVisible();
    await reopenedPopup
      .getByRole("button", { name: "Switch to List view" })
      .click();
    await expect(
      reopenedPopup.getByRole("heading", { name: /Project desk/ })
    ).toBeVisible();
    const popupRestore = reopenedPopup.getByRole("button", {
      name: "Restore 2 closed tabs",
    });
    await popupRestore.click();
    await expect(popupRestore).toBeHidden();
    await expect
      .poll(async () =>
        (await openSourceTabs())
          .filter(tab => tab.windowId === firstWindow && tab.id !== active)
          .sort((a, b) => a.index - b.index)
          .map(tab => [tab.url, tab.index, tab.pinned])
      )
      .toEqual([
        [`${source}/handbook/editorial-calendar`, 0, true],
        [`${source}/docs/typescript/narrowing`, 1, false],
      ]);
    // This tab loads the built popup for Playwright's role-based locators.
    const workspace = reopenedPopup;
    const dialog = workspace.getByRole("dialog", {
      name: "Save tabs to TabVault",
    });
    const beforeAppend = await getTabIds();
    await expect(workspace).toHaveURL(popupUrl);
    await expect(
      workspace.getByRole("heading", { name: /^Research/ })
    ).toBeVisible();
    await workspace
      .getByRole("listitem")
      .filter({ has: workspace.getByRole("heading", { name: /^Research/ }) })
      .getByRole("button", { name: "Save group", exact: true })
      .click();
    await expect(
      dialog.getByLabel("Destination").locator("option:checked")
    ).toHaveText("Unassigned");
    await dialog
      .getByLabel("Destination", { exact: true })
      .selectOption("existing");
    await dialog.getByRole("button", { name: /^Capture integration/ }).click();
    await expect(
      dialog.getByLabel("Close saved tabs after saving")
    ).not.toBeChecked();
    await dialog
      .getByRole("button", { name: "Save tabs", exact: true })
      .click();
    await expect(
      workspace.getByText("Saved 1 tab", { exact: true })
    ).toBeVisible();

    expect(await getTabIds()).toEqual(beforeAppend);
    const vault = await worker.evaluate(
      async () =>
        (await chrome.storage.local.get("tabvault-v3"))[
          "tabvault-v3"
        ] as PersistedVault
    );
    expect(vault.library.vaultGroups.map(group => group.details.name)).toEqual([
      "Capture integration",
    ]);
    const [{ id: groupId }] = vault.library.vaultGroups;
    expect(
      vault.library.tabs
        .filter(tab => tab.placement.groupId !== null)
        .sort((a, b) => a.placement.position - b.placement.position)
        .map(tab => [tab.content.url, tab.placement.groupId])
    ).toEqual([
      [`${source}/handbook/editorial-calendar`, groupId],
      [`${source}/docs/typescript/narrowing`, groupId],
      [`${source}/guides/accessibility/buttons`, groupId],
    ]);
    expect((await openSourceTabs()).map(tab => tab.id)).toContain(research);
    expect(
      await worker.evaluate(async () =>
        (await chrome.tabs.query({})).filter(tab =>
          tab.url?.includes("/index.html")
        )
      )
    ).toEqual([]);
    const rename = workspace.getByRole("button", {
      name: "Rename project desk",
    });
    const nameField = workspace.getByRole("textbox", { name: "Window name" });
    await rename.click();
    await nameField.fill("Discard this edit");
    await nameField.press("Escape");
    await expect(rename).toBeFocused();
    await rename.click();
    await nameField.fill("  ");
    await nameField.press("Enter");
    await expect(
      workspace.getByRole("heading", { name: /Project desk/ })
    ).toHaveCount(0);
    await expect(
      workspace.getByRole("heading", { name: /^Current window/ })
    ).toBeVisible();
  } finally {
    await context.close();
    fixture.close();
  }
});

for (const state of ["normal", "minimized"] as const) {
  test(`clicking the window name brings a ${state} window forward with its active tab`, async ({
    launchOptions,
  }) => {
    const context = await launchExtension(launchOptions.args);
    try {
      const worker =
        context.serviceWorkers()[0] ??
        (await context.waitForEvent("serviceworker"));
      const source = await context.newCDPSession(context.pages()[0]);
      const { popupUrl, id, tabId } = await worker.evaluate(async state => {
        const origin = (await chrome.windows.getCurrent()).id!;
        const target = (await chrome.windows.create({ url: "about:blank" }))!;
        const id = target.id!;
        const tab = await chrome.tabs.create({
          windowId: id,
          url: "about:blank",
          active: true,
        });
        await chrome.windows.update(id, { state, focused: false });
        await chrome.windows.update(origin, { focused: true });
        await chrome.action.openPopup({ windowId: origin });
        return {
          popupUrl: chrome.runtime.getURL("popup.html"),
          id,
          tabId: tab.id,
        };
      }, state);
      const target = () =>
        worker.evaluate(async id => {
          const window = await chrome.windows.get(id, { populate: true });
          return {
            state: window.state,
            focused: window.focused,
            tabId: window.tabs?.find(tab => tab.active)?.id,
          };
        }, id);
      await expect.poll(target).toEqual({ state, focused: false, tabId });
      const popup = await connectPopup(source, popupUrl);
      const selector = 'h2 button[aria-label="Focus [unnamed window 2]"]';
      await expect
        .poll(() =>
          popup.evaluate(
            `!!document.querySelector(${JSON.stringify(selector)})`
          )
        )
        .toBe(true);
      if (state === "normal")
        await popup.click('[aria-label="Switch to List view"]');
      await popup.click(selector);
      await expect
        .poll(target)
        .toEqual({ state: "normal", focused: true, tabId });
      expect(
        await worker.evaluate(
          async () => (await chrome.windows.getLastFocused()).id
        )
      ).toBe(id);
    } finally {
      await context.close();
    }
  });
}

for (const layout of ["List", "Block"] as const) {
  test(`dragging a tab in ${layout} moves the live tab within and between windows and Chrome groups`, async ({
    launchOptions,
  }) => {
    const context = await launchExtension(launchOptions.args);
    try {
      const worker =
        context.serviceWorkers()[0] ??
        (await context.waitForEvent("serviceworker"));
      const cdp = await context.newCDPSession(context.pages()[0]);
      const { popupUrl, origin, other, a, b, c, group } = await worker.evaluate(
        async () => {
          const [initial] = await chrome.tabs.query({ currentWindow: true });
          const origin = initial.windowId;
          const b = (
            await chrome.tabs.create({ windowId: origin, active: false })
          ).id!;
          const win = (await chrome.windows.create({ focused: false }))!;
          const other = win.id!;
          const c = win.tabs![0].id!;
          const group = await chrome.tabs.group({
            tabIds: c,
            createProperties: { windowId: other },
          });
          await chrome.windows.update(origin, {
            focused: true,
            state: "maximized",
          });
          await chrome.action.openPopup({ windowId: origin });
          return {
            popupUrl: chrome.runtime.getURL("popup.html"),
            origin,
            other,
            a: initial.id!,
            b,
            c,
            group,
          };
        }
      );
      const popup = await connectPopup(cdp, popupUrl);
      const tab = (id: number) => `[data-open-tab="${id}"]`;
      const positions = (windowId: number) =>
        worker.evaluate(
          async windowId =>
            (await chrome.tabs.query({ windowId }))
              .sort((a, b) => a.index - b.index)
              .map(t => [t.id, t.groupId]),
          windowId
        );
      await expect
        .poll(() => popup.evaluate(`!!document.querySelector('${tab(b)}')`))
        .toBe(true);
      if (layout === "List")
        await popup.click('[aria-label="Switch to List view"]');
      const drag = async (
        id: number,
        selector: string,
        fraction: number,
        edge: string | undefined,
        cancel = false
      ) => {
        const point = (selector: string, fraction: number) =>
          popup.evaluate<{ x: number; y: number }>(`(() => {
          const {x,y,width,height} = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();
          return {x:x+width*${layout === "Block" ? fraction : 0.5},y:y+height*${layout === "List" ? fraction : 0.5}};
        })()`);
        const from = await point(tab(id), 0.5);
        const to = await point(selector, fraction);
        await popup.send("Input.dispatchMouseEvent", {
          type: "mouseMoved",
          ...from,
        });
        await popup.send("Input.dispatchMouseEvent", {
          type: "mousePressed",
          ...from,
          button: "left",
          buttons: 1,
          clickCount: 1,
        });
        await popup.send("Input.dispatchMouseEvent", {
          type: "mouseMoved",
          ...to,
          button: "left",
          buttons: 1,
        });
        // A single movement must put the grabbed part of the preview under the pointer.
        await expect
          .poll(() =>
            popup.evaluate(`(() => {
              const preview = document.querySelector('[data-dnd-dragging]');
              const rect = preview?.getBoundingClientRect();
              return !!rect && Math.abs(rect.x + rect.width / 2 - ${to.x}) < 2
                && Math.abs(rect.y + rect.height / 2 - ${to.y}) < 2
                && preview.querySelector("img, svg").getBoundingClientRect().width === ${layout === "Block" ? 21 : 20};
            })()`)
          )
          .toBe(true);
        await expect
          .poll(() =>
            popup.evaluate(
              "document.querySelector('[data-drop-edge]')?.dataset.dropEdge"
            )
          )
          .toBe(edge);
        if (cancel)
          for (const type of ["keyDown", "keyUp"])
            await popup.send("Input.dispatchKeyEvent", {
              type,
              key: "Escape",
              code: "Escape",
              windowsVirtualKeyCode: 27,
            });
        await popup.send("Input.dispatchMouseEvent", {
          type: "mouseReleased",
          ...to,
          button: "left",
          clickCount: 1,
        });
        await expect
          .poll(() =>
            popup.evaluate(
              "!!document.querySelector('[data-drop-edge], [data-dnd-dragging]')"
            )
          )
          .toBe(false);
      };
      await drag(b, tab(a), 0.2, layout === "List" ? "top" : "left", true);
      await expect
        .poll(() => positions(origin))
        .toEqual([
          [a, -1],
          [b, -1],
        ]);
      await drag(b, tab(a), 0.2, layout === "List" ? "top" : "left");
      await expect
        .poll(() => positions(origin))
        .toEqual([
          [b, -1],
          [a, -1],
        ]);
      await drag(b, tab(c), 0.8, layout === "List" ? "bottom" : "right");
      await expect
        .poll(() => positions(other))
        .toEqual([
          [c, group],
          [b, group],
        ]);
      // Releasing over the source must not append it to the enclosing group.
      await drag(c, tab(c), 0.8, undefined);
      await expect
        .poll(() => positions(other))
        .toEqual([
          [c, group],
          [b, group],
        ]);
      await expect
        .poll(() =>
          popup.evaluate(
            `!!document.querySelector('[data-drop-window="${origin}"]')`
          )
        )
        .toBe(true);
      await drag(b, `[data-drop-window="${origin}"] h2`, 0.5, "inside");
      await expect
        .poll(() => positions(origin))
        .toEqual([
          [a, -1],
          [b, -1],
        ]);
      await expect.poll(() => positions(other)).toEqual([[c, group]]);
      await drag(b, `[data-drop-group="${group}"] h3`, 0.5, "inside");
      await expect
        .poll(() => positions(other))
        .toEqual([
          [c, group],
          [b, group],
        ]);
      await worker.evaluate(async id => {
        await chrome.tabs.update(id, { pinned: true });
      }, c);
      await expect
        .poll(() => positions(other))
        .toEqual([
          [c, -1],
          [b, group],
        ]);
      // Pinning relocates the source ahead of its old group. Wait for the popup
      // to render the browser event before taking pointer coordinates for it.
      await expect
        .poll(() =>
          popup.evaluate(`(() => {
            const source = document.querySelector('${tab(c)}');
            const group = document.querySelector('[data-drop-group="${group}"]');
            return !!(source && group && (source.compareDocumentPosition(group) & Node.DOCUMENT_POSITION_FOLLOWING));
          })()`)
        )
        .toBe(true);
      await drag(c, `[data-drop-window="${origin}"] h2`, 0.5, "inside");
      await expect
        .poll(() => positions(origin))
        .toEqual([
          [c, -1],
          [a, -1],
        ]);
      expect(
        await worker.evaluate(async id => (await chrome.tabs.get(id)).pinned, c)
      ).toBe(true);
      if (layout === "Block") {
        const [middle, last] = await worker.evaluate(async windowId => {
          const middle = await chrome.tabs.create({ windowId, active: false });
          const last = await chrome.tabs.create({ windowId, active: false });
          return [middle.id!, last.id!];
        }, origin);
        await expect
          .poll(() =>
            popup.evaluate(`!!document.querySelector('${tab(last)}')`)
          )
          .toBe(true);
        // Release in the actual gutter, one pixel past the right edge of the tile.
        await drag(last, tab(a), 1.04, "right");
        await expect
          .poll(() => positions(origin))
          .toEqual([
            [c, -1],
            [a, -1],
            [last, -1],
            [middle, -1],
          ]);
      }
    } finally {
      await context.close();
    }
  });
}

test("the native popup defaults to Block view and packs window and group cards by their contents", async ({
  launchOptions,
}) => {
  const context = await launchExtension(launchOptions.args);
  const site = createTabSite();
  try {
    await once(site.listen(0, "127.0.0.1"), "listening");
    const address = site.address();
    if (!address || typeof address === "string")
      throw new Error("Missing fixture port");
    const worker =
      context.serviceWorkers()[0] ??
      (await context.waitForEvent("serviceworker"));
    const session = await context.newCDPSession(context.pages()[0]);
    const { popupUrl, tabCount } = await worker.evaluate(async origin => {
      await chrome.storage.local.set({ "tabvault-storage-mode": "local" });
      const { id: currentId, tabs: initial } = await chrome.windows.getCurrent({
        populate: true,
      });
      const paths = [
        "/docs/typescript/narrowing",
        "/guides/accessibility/buttons",
        "/handbook/editorial-calendar",
        "/notes/release-planning",
      ];
      const windows = [
        [
          ["Development", "blue", 13],
          ["Design", "pink", 2],
          ["Planning", "green", 3],
          ["Notes", "orange", 1],
        ],
        [["Research", "purple", 2]],
        [["Reading", "cyan", 1]],
      ] as const;
      let tabCount = 0;
      for (const [index, groups] of windows.entries()) {
        const browserWindow =
          index === 0
            ? { id: currentId, tabs: initial }
            : (await chrome.windows.create({ focused: false }))!;
        let first = browserWindow.tabs![0].id;
        for (const [title, color, count] of groups) {
          const ids = [];
          for (let i = 0; i < count; i++) {
            const path = paths[tabCount++ % paths.length];
            const url =
              origin +
              path +
              (tabCount === 1
                ? "?returnTo=%2Fdocumentation%2Ftypescript%2Fexamples&section=control-flow-analysis&example=discriminated-unions&edition=typescript-handbook"
                : "");
            const tab =
              first !== undefined
                ? await chrome.tabs.update(first, { url })
                : await chrome.tabs.create({
                    windowId: browserWindow.id,
                    active: false,
                    url,
                  });
            ids.push(tab!.id!);
            first = undefined;
          }
          const groupId = await chrome.tabs.group({
            tabIds: ids as [number, ...number[]],
            createProperties: { windowId: browserWindow.id },
          });
          await chrome.tabGroups.update(groupId, { title, color });
        }
      }
      await chrome.windows.update(currentId!, {
        focused: true,
        state: "maximized",
      });
      await chrome.action.openPopup({ windowId: currentId });
      return { popupUrl: chrome.runtime.getURL("popup.html"), tabCount };
    }, `http://127.0.0.1:${address.port}`);
    const popup = await connectPopup(session, popupUrl);
    await expect
      .poll(() =>
        popup.evaluate(`(() => {
      const region = document.querySelector('[aria-label="Open tab blocks"]');
      if (!region || region.querySelectorAll('[data-open-tab]').length !== ${tabCount}) return false;
      const cards = [...region.querySelectorAll('.open-tab-card')];
      const [large, top, bottom] = cards.map(card => card.getBoundingClientRect());
      const [development, design] = [...cards[0].querySelectorAll('.open-tab-group')].map(group => group.getBoundingClientRect());
      return cards.length === 3 && large.width > top.width * 1.8 &&
        large.top === top.top && large.left < top.left &&
        top.left === bottom.left && bottom.top > top.bottom &&
        design.left > development.right && design.top === development.top &&
        development.width > design.width && development.height > design.height &&
        cards.every(card => {
          const footer = card.querySelector('footer').getBoundingClientRect();
          const runs = card.querySelector('.open-tab-runs').getBoundingClientRect();
          return Math.abs(footer.bottom - card.getBoundingClientRect().bottom) <= 1 && Math.abs(footer.top - runs.bottom) <= 1;
        }) &&
        region.scrollWidth === region.clientWidth;
    })()`)
      )
      .toBe(true);
    await expect
      .poll(() =>
        popup.evaluate(`(() => {
      const icon = document.querySelector(".open-tab-tile img");
      if (!icon?.naturalWidth) return null;
      const { width, height } = icon.getBoundingClientRect();
      return { width, height };
    })()`)
      )
      .toEqual({ width: 21, height: 21 });
    // Aim at the lower favicon even while the preceding tab's tip covers it.
    const tiles = await popup.evaluate<
      { x: number; y: number; width: number; height: number; id: string }[]
    >(`[...document.querySelector(".open-tab-group").querySelectorAll("[data-open-tab]")].map(tile => {
      const {x, y, width, height} = tile.getBoundingClientRect();
      return {x: x + width / 2, y: y + height / 2, width, height, id: tile.dataset.openTab};
    })`);
    const first = tiles[0];
    const below = tiles.find(tile => tile.x === first.x && tile.y > first.y)!;
    expect(tiles[1].x - first.x - first.width).toBe(4);
    expect(below.y - first.y - first.height).toBe(4);
    const owner = () =>
      popup.evaluate<string | null>(
        'document.querySelector("[data-open-tab][aria-describedby]")?.dataset.openTab ?? null'
      );
    await popup.send("Input.dispatchMouseEvent", {
      type: "mouseMoved",
      x: first.x,
      y: first.y,
    });
    await expect.poll(owner).toBe(first.id);
    await expect
      .poll(() =>
        popup.evaluate(
          `document.querySelector('[role="tooltip"]')?.textContent`
        )
      )
      .toMatch(
        /Narrowing · TypeScript Handbook.*\/docs\/typescript\/narrowing\?returnTo=.*…/
      );
    await popup.screenshot(process.env.TABVAULT_HOVER_SCREENSHOT);
    await expect
      .poll(() =>
        popup.evaluate(`(() => {
      const box = document.querySelector('[data-slot="tooltip-content"]').getBoundingClientRect();
      return box.left <= ${below.x} && box.right >= ${below.x} && box.top <= ${below.y} && box.bottom >= ${below.y};
    })()`)
      )
      .toBe(true);
    await popup.send("Input.dispatchMouseEvent", {
      type: "mouseMoved",
      x: below.x,
      y: below.y,
    });
    await expect.poll(owner).toBe(below.id);
    await popup.send("Input.dispatchMouseEvent", {
      type: "mouseMoved",
      x: 1,
      y: 1,
    });
    await expect
      .poll(() => popup.evaluate("!!document.querySelector('[role=tooltip]')"))
      .toBe(false);
    if (process.env.TABVAULT_BLOCK_SCREENSHOT) {
      await popup.evaluate("document.activeElement?.blur()");
      await expect
        .poll(() =>
          popup.evaluate(
            "document.querySelectorAll('.open-tab-tile img').length"
          )
        )
        .toBe(tabCount);
      await popup.screenshot(process.env.TABVAULT_BLOCK_SCREENSHOT);
    }
    await popup.click('input[type="search"]');
    await popup.send("Input.insertText", { text: "TypeScript" });
    const position = () =>
      popup.evaluate(
        `document.querySelector('output[aria-label="Matching tabs"]')?.textContent`
      );
    await expect.poll(position).toBe("1 of 6");
    for (const type of ["keyDown", "keyUp"]) {
      await popup.send("Input.dispatchKeyEvent", {
        type,
        key: "ArrowDown",
        code: "ArrowDown",
        windowsVirtualKeyCode: 40,
      });
    }
    await expect.poll(position).toBe("2 of 6");
    await expect
      .poll(() =>
        popup.evaluate(
          'document.activeElement?.matches("[data-open-tab][data-current-match]")'
        )
      )
      .toBe(true);
    await expect
      .poll(() =>
        popup.evaluate(
          `document.querySelector('[role="tooltip"]')?.textContent`
        )
      )
      .toContain("Narrowing · TypeScript Handbook");
    if (process.env.TABVAULT_SEARCH_SCREENSHOT) {
      await popup.click('input[type="search"]');
      await expect
        .poll(() =>
          popup.evaluate("!!document.querySelector('[role=tooltip]')")
        )
        .toBe(false);
      await popup.screenshot(process.env.TABVAULT_SEARCH_SCREENSHOT);
    }
    const windowSave =
      '.open-tab-card:first-child footer [aria-label="Save window"]';
    const sessions = () =>
      worker.evaluate(async () => {
        const vault = (await chrome.storage.local.get("tabvault-v3"))[
          "tabvault-v3"
        ] as PersistedVault | undefined;
        return (
          vault?.library.vaultGroups.map(group => ({
            name: group.details.name,
            category: group.details.category,
            count: vault.library.tabs.filter(
              tab => tab.placement.groupId === group.id
            ).length,
          })) ?? []
        );
      });
    const unnamed = {
      name: expect.stringMatching(/^Session [A-Z][a-z]{2} \d{2} \d{2}:\d{2}$/),
      category: "session",
      count: 19,
    };
    await popup.click(windowSave);
    await expect.poll(sessions).toEqual([unnamed]);
    await popup.click('h2 button[aria-label="Rename [unnamed window 1]"]');
    await popup.send("Input.insertText", { text: "Design review" });
    // Saving directly from the editor must capture the name committed on blur.
    await popup.click(windowSave);
    await expect
      .poll(sessions)
      .toEqual([
        { name: "Design review", category: "session", count: 19 },
        unnamed,
      ]);
    expect(
      await popup.evaluate('!!document.querySelector("[role=dialog]")')
    ).toBe(false);
    expect(
      await worker.evaluate(async () => (await chrome.tabs.query({})).length)
    ).toBe(tabCount);
  } finally {
    await context.close();
    site.close();
  }
});

test("Open Tabs keeps rendering bounded for 500 tabs across 10 windows", async ({
  page,
}) => {
  await page.addInitScript(() => {
    const event = { addListener() {}, removeListener() {} };
    const windows = Array.from({ length: 10 }, (_, index) => ({
      id: index + 1,
    }));
    const tabs = Array.from({ length: 500 }, (_, index) => ({
      id: index + 1,
      index: index % 50,
      windowId: Math.floor(index / 50) + 1,
      groupId: -1,
      title: `Fixture tab ${index + 1}`,
      url: `https://example.test/tabs/${index + 1}`,
    }));
    Object.defineProperty(globalThis, "chrome", {
      value: {
        runtime: { id: "open-tabs-fixture", onMessage: event },
        storage: { local: { get: async () => ({}) } },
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
        },
        windows: {
          getAll: async () => windows,
          getCurrent: async () => windows[0],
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
  });
  await page.setViewportSize({ width: 580, height: 600 });
  await page.goto("/popup.html");
  await page.getByRole("button", { name: "Switch to List view" }).click();
  const list = page.getByRole("region", { name: "Open tab list" });
  const rows = list.getByRole("listitem");
  await expect(rows.first()).toHaveAttribute("aria-setsize", "510");
  expect(await rows.count()).toBeLessThan(50);
  // Hold the favicon still at the edge while new rows scroll under the pointer.
  const bounds = (await list.boundingBox())!;
  const x = bounds.x + 48;
  const y = bounds.y + bounds.height - 8;
  await list
    .locator('[data-open-tab="1"]')
    .hover({ position: { x: 12, y: 14 } });
  await page.mouse.down();
  await page.mouse.move(x, y, { steps: 3 });
  await expect
    .poll(() => list.evaluate(el => el.scrollTop))
    .toBeGreaterThan(320);
  await expect
    .poll(() =>
      page.evaluate(
        ({ x, y }) => {
          const preview = document
            .querySelector("[data-dnd-dragging]")
            ?.getBoundingClientRect();
          return (
            !!preview &&
            Math.abs(preview.x + 12 - x) < 2 &&
            Math.abs(preview.y + 14 - y) < 2 &&
            !!document.elementFromPoint(x, y)?.closest("[data-drop-edge]")
          );
        },
        { x, y }
      )
    )
    .toBe(true);
  await page.keyboard.press("Escape");
  await page.mouse.up();
  await expect(
    page.locator("[data-dnd-dragging], [data-drop-edge]")
  ).toHaveCount(0);
  await list.evaluate(element => {
    element.scrollTop = element.scrollHeight;
  });
  const finalTab = list.getByRole("checkbox", {
    name: "Select Fixture tab 500",
  });
  await expect(finalTab).toBeVisible();
  await finalTab.click();
  await expect(page.getByText("1 selected")).toBeVisible();
  const search = page.getByRole("searchbox", { name: "Search open tabs" });
  await search.fill("Fixture tab 1");
  await expect(
    list.getByRole("button", { name: "Switch to Fixture tab 1", exact: true })
  ).toBeInViewport();
  await expect(search).toBeFocused();
  await expect(page.getByText("1 selected")).toBeVisible();
  const count = page.getByRole("status", { name: "Matching tabs" });
  const previous = page.getByRole("button", { name: "Previous match" });
  await expect(count).toHaveText("1 of 111");
  await previous.click();
  const lastMatch = list.getByRole("button", {
    name: "Switch to Fixture tab 199",
    exact: true,
  });
  await expect(lastMatch).toBeInViewport();
  await expect(lastMatch).toBeFocused();
  await expect(count).toHaveText("111 of 111");
  expect(await rows.count()).toBeLessThan(50);
  await page.getByRole("button", { name: "Switch to Block view" }).click();
  await expect(search).toHaveValue("Fixture tab 1");
  await expect(count).toHaveText("111 of 111");
  await expect(
    page.getByRole("button", { name: "Switch to Fixture tab 199", exact: true })
  ).toBeInViewport();
  await search.fill("Fixture tab 500");
  const lastTile = page.getByRole("button", {
    name: "Switch to Fixture tab 500",
    exact: true,
  });
  await expect(lastTile).toBeInViewport();
  await expect(search).toBeFocused();
  await page.getByRole("button", { name: "Switch to List view" }).click();
  await expect(finalTab).toBeChecked();
});

test("the native popup reads a previous sync failure and links to extension recovery", async ({
  launchOptions,
}) => {
  const context = await launchExtension(launchOptions.args);
  const fixture = createServer((request, response) => {
    response.writeHead(409, { "Content-Type": "application/json" });
    response.end(JSON.stringify({ detail: "Server library replaced" }));
  });
  try {
    await once(fixture.listen(0, "127.0.0.1"), "listening");
    const address = fixture.address();
    if (!address || typeof address === "string")
      throw new Error("Missing fixture address");
    const worker =
      context.serviceWorkers()[0] ??
      (await context.waitForEvent("serviceworker"));
    const cdp = await context.newCDPSession(context.pages()[0]);
    const url = await worker.evaluate(async port => {
      await chrome.storage.local.set({
        "tabvault-storage-mode": "backend",
        "tabvault-local-server-url": "http://127.0.0.1:" + port,
        "tabvault-sync-status": {
          state: "pending",
          localSavedAt: 1,
          error: "Previous sync failed",
        },
      });
      const { id } = await chrome.windows.getCurrent();
      await chrome.action.openPopup({ windowId: id });
      return chrome.runtime.getURL("popup.html");
    }, address.port);
    const popup = await connectPopup(cdp, url);
    await expect
      .poll(() => popup.evaluate("document.body.innerText"))
      .toContain("Sync paused");
    expect(
      await worker.evaluate(
        async () =>
          (await chrome.storage.local.get("tabvault-sync-status"))[
            "tabvault-sync-status"
          ].localSavedAt
      )
    ).toBe(1);
    const settings = context.waitForEvent("page");
    await popup.click('[role="alert"] a');
    const page = await settings;
    await expect(page).toHaveURL(/index\.html\?view=tab#\/settings$/);
    await expect(page.getByRole("alert")).toContainText("different library");
    await expect(
      page.getByRole("button", {
        name: "Export local copy and load server library",
      })
    ).toBeEnabled();
  } finally {
    await context.close();
    fixture.close();
  }
});
