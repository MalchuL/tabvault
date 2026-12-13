import { synchronizeLibrary } from "@/domain/server/sync";
import { saveTabs } from "./tab-capture";

const POPUP_SAVE_INTENT_KEY = "tabvault.popupSaveIntent";
const POPUP_SAVE_INTENT_TTL_MS = 10_000;

/**
 * Open the toolbar popup with a short-lived target for its collection picker.
 * @param {chrome.tabs.Tab} tab - Original active tab and its owning window.
 * @returns {Promise<void>} Resolves after opening or clearing a failed intent.
 */
async function openSavePopup(tab: chrome.tabs.Tab): Promise<void> {
  if (tab.id === undefined || tab.id < 0 || !chrome.action?.openPopup) return;

  const session = chrome.storage.session;
  const intent = {
    tabId: tab.id,
    expiresAt: Date.now() + POPUP_SAVE_INTENT_TTL_MS,
  };
  await session.set({ [POPUP_SAVE_INTENT_KEY]: intent });
  try {
    await chrome.action.openPopup({ windowId: tab.windowId });
  } catch {
    const stored = await session.get(POPUP_SAVE_INTENT_KEY);
    const pending = stored[POPUP_SAVE_INTENT_KEY] as typeof intent | undefined;
    // A newer command may have replaced this request while the popup was opening.
    if (
      pending?.tabId === intent.tabId &&
      pending.expiresAt === intent.expiresAt
    )
      await session.remove(POPUP_SAVE_INTENT_KEY);
  }
}

/**
 * Open the assigned save workflow, or capture the active page directly in the worker.
 * @param {string} command - Chrome command registered in the manifest.
 * @param {chrome.tabs.Tab | undefined} source - Chrome's active tab at invocation time.
 * @returns {Promise<void>} Resolves after the workflow opens or the local capture finishes.
 */
async function handleCommand(command: string, source?: chrome.tabs.Tab) {
  if (command !== "save-current-tab" && command !== "open-save-workflow")
    return;

  // Invoke the side panel API within the command gesture when Chrome supplies the source.
  if (source && command === "save-current-tab")
    void chrome.sidePanel
      .open({ windowId: source.windowId })
      .catch(() => undefined);

  const tab =
    source ??
    (
      await chrome.tabs.query({
        active: true,
        lastFocusedWindow: true,
      })
    )[0];
  if (command === "open-save-workflow") {
    if (tab) await openSavePopup(tab);
  } else if (tab) {
    if (!source)
      void chrome.sidePanel
        .open({ windowId: tab.windowId })
        .catch(() => undefined);
    const result = await saveTabs({
      tabs: [tab],
      destination: { kind: "session" },
      closeAfterSave: false,
    });
    if (result.savedCount) await synchronizeLibrary();
  }
}

chrome.commands.onCommand.addListener((command, source) =>
  handleCommand(command, source).catch(() => undefined)
);
