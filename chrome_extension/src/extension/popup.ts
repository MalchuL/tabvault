import { readBrowserVault } from "@/domain/server/browserStorage";
import { sortGroups } from "@/domain/library/selectors";
import { UNASSIGNED_QUICK_SAVE } from "@/domain/library/operations";
import type { SaveDialogOptions } from "@/domain/library/components/workspace/SaveControls";
import {
  capturableTabs,
  CLOSE_UNDO_KEY,
  RECENT_COLLECTIONS_KEY,
  type CloseUndo,
  type SaveTabsRequest,
  type SaveTabsResult,
} from "./tab-capture";
import { tabsForSelection, type TabSelectionMode } from "./popup-selection";

type OpenPicker = (
  tabs: chrome.tabs.Tab[],
  groups: chrome.tabGroups.TabGroup[],
  options: SaveDialogOptions
) => void;

type ToolbarDestination =
  | Extract<SaveTabsRequest["destination"], { kind: "session" | "existing" }>
  | "picker";

const SAVE_INTENT_KEY = "tabvault.popupSaveIntent";
const CLOSE_PREFERENCE = "tabvault.popup.closeAfterSave";
const state: {
  allTabs: chrome.tabs.Tab[];
  activeTab: chrome.tabs.Tab | null;
  closePreference: boolean | undefined;
} = {
  allTabs: [],
  activeTab: null,
  closePreference: undefined,
};

const saveControls =
  document.querySelector<HTMLFieldSetElement>("#save-controls")!;
const tabCount = document.querySelector<HTMLElement>("#tab-count")!;
const result = document.querySelector<HTMLElement>("#result")!;
const destination = document.querySelector<HTMLSelectElement>("#destination")!;
const closeAfterSave =
  document.querySelector<HTMLInputElement>("#close-after-save")!;
const captureEffect = document.querySelector<HTMLElement>("#capture-effect")!;
const saveCurrent = document.querySelector<HTMLButtonElement>("#save-current")!;
const undo = document.querySelector<HTMLButtonElement>("#undo-close")!;
let undoTimer: number | undefined;
let activeUndoToken: string | undefined;
let undoLookup = 0;
let sourceLookup = 0;
let destinationLookup = 0;
const pageMenu =
  document.querySelector<HTMLButtonElement>("#enable-page-menu")!;

/**
 * Show how many current-window tabs each selection mode would include.
 * @returns {void} Updates the selection controls' count labels.
 */
function updateSelectionCounts() {
  document
    .querySelectorAll<HTMLButtonElement>("[data-selection]")
    .forEach(button => {
      const count = tabsForSelection(
        state.allTabs,
        state.activeTab,
        button.dataset.selection as TabSelectionMode
      ).length;
      button.querySelector("[data-selection-count]")!.textContent =
        String(count);
      button.disabled = count === 0;
    });
}

/**
 * Show the saved close preference or the selected collection's default.
 * @returns {void} Updates the available controls.
 */
function updateDestination() {
  closeAfterSave.checked =
    state.closePreference ?? destination.value === "session";
  captureEffect.textContent = closeAfterSave.checked
    ? "Tabs close after they are saved."
    : "Tabs stay open after saving.";
}

/**
 * Refresh saved destinations and the close preference from browser storage.
 * @returns {Promise<void>} Updates the destination options while keeping the current choice if it still exists.
 */
async function loadDestinations() {
  const lookup = ++destinationLookup;
  const [stored, vault] = await Promise.all([
    chrome.storage.local.get([CLOSE_PREFERENCE, RECENT_COLLECTIONS_KEY]),
    readBrowserVault().catch(() => undefined),
  ]);
  if (lookup !== destinationLookup) return;
  const preference = stored[CLOSE_PREFERENCE];
  if (typeof preference === "boolean") state.closePreference = preference;
  const previous = destination.value;
  destination.querySelectorAll("optgroup").forEach(group => group.remove());
  const recent = stored[RECENT_COLLECTIONS_KEY];
  const groups = sortGroups(
    (vault?.library.vaultGroups ?? []).filter(group =>
      ["manual", "session"].includes(group.details.category)
    )
  );
  const recentIds = Array.isArray(recent) ? recent.slice(0, 5) : [];
  for (const [label, groupList] of [
    [
      "Recent",
      recentIds.flatMap(id => groups.filter(group => group.id === id)),
    ],
    ["Collections", groups.filter(group => !recentIds.includes(group.id))],
  ] as const) {
    if (!groupList.length) continue;
    const options = document.createElement("optgroup");
    options.label = label;
    for (const group of groupList) {
      const count =
        vault?.library.tabs.filter(
          tab => !tab.lifecycle.archived && tab.placement.groupId === group.id
        ).length ?? 0;
      options.append(
        new Option(`${group.details.name} (${count})`, `group:${group.id}`)
      );
    }
    destination.append(options);
  }
  destination.value = previous;
  if (!destination.value) destination.value = "session";
  updateDestination();
}

/**
 * Open the TabVault library in a regular browser tab.
 * @returns {Promise<void>} Resolves after the workspace opens.
 */
async function openWorkspacePage() {
  await chrome.tabs.create({
    url: chrome.runtime.getURL("index.html?view=tab"),
    active: true,
  });
  window.close();
}

/**
 * Write the outcome into the popup's live status region.
 * @param {string} message - User-facing status.
 * @param {boolean} failed - Whether to show error styling.
 * @returns {void} Updates the visible result.
 */
function showResult(message: string, failed = false) {
  result.classList.toggle("is-error", failed);
  result.textContent = message;
}

/** Hide the current restore action and release its timer and handler. @returns {void} Resets popup undo controls. */
function hideUndo() {
  window.clearTimeout(undoTimer);
  activeUndoToken = undefined;
  undo.hidden = true;
  undo.onclick = null;
}

/**
 * Offer restoration for the time left on the worker's original token.
 * @param {CloseUndo | undefined} receipt - Latest unconsumed close with its expiry.
 * @returns {void} Updates the restore control and expiry timer.
 */
function showUndo(receipt: CloseUndo | undefined) {
  hideUndo();
  if (!receipt || receipt.expiresAt <= Date.now()) return;
  const { undoToken, expiresAt, closedCount } = receipt;
  activeUndoToken = undoToken;
  undo.textContent = `Restore ${closedCount} closed ${closedCount === 1 ? "tab" : "tabs"}`;
  undo.hidden = false;
  const expire = () => {
    if (activeUndoToken === undoToken) hideUndo();
  };
  undoTimer = window.setTimeout(expire, expiresAt - Date.now());
  undo.onclick = async () => {
    if (saveControls.disabled) return;
    if (expiresAt <= Date.now()) {
      expire();
      return;
    }
    saveControls.disabled = true;
    undo.disabled = true;
    try {
      const response = await chrome.runtime.sendMessage({
        type: "TABVAULT_UNDO_CLOSE",
        undoToken,
      });
      showResult(
        response?.success
          ? `Restored ${response.restoredCount} tab(s).`
          : (response?.error ?? "Could not restore the closed tabs."),
        !response?.success
      );
      if (response?.restoredCount)
        await refreshSources().catch(() => undefined);
    } catch {
      showResult("Could not restore the closed tabs.", true);
    } finally {
      saveControls.disabled = false;
      undo.disabled = false;
      expire();
    }
  };
}

/**
 * Refresh the restore action from the worker on open or after a save.
 * @returns {Promise<void>} Applies the newest read, even when earlier reads resolve late.
 */
async function refreshUndo() {
  const lookup = ++undoLookup;
  const receipt: CloseUndo | null = await chrome.runtime.sendMessage({
    type: "TABVAULT_GET_CLOSE_UNDO",
  });
  if (lookup === undoLookup) showUndo(receipt ?? undefined);
}

/**
 * Save popup sources to the selected destination or open the picker in place.
 * The focused button's native Enter activation also produces a trusted click.
 * @param {MouseEvent} event - Activation of a save button.
 * @param {chrome.tabs.Tab[]} tabs - Snapshot selected by that button.
 * @param {ToolbarDestination} target - Fixed single-tab destination or explicit range destination.
 * @param {boolean} close - Whether the visible close option applies.
 * @param {OpenPicker} openPicker - Mount the dialog for this source snapshot.
 * @returns {Promise<void>} Resolves after the request and its feedback.
 */
async function saveTabs(
  event: MouseEvent,
  tabs: chrome.tabs.Tab[],
  target: ToolbarDestination,
  close: boolean,
  openPicker: OpenPicker
) {
  if (saveControls.disabled || !event.isTrusted || !tabs.length) return;
  if (
    close &&
    (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey)
  )
    return;
  saveControls.disabled = true;
  try {
    if (target === "picker") {
      await openSavePicker(openPicker, tabs, {
        closeAfterSave: close,
        collectionsOnly: true,
      });
      return;
    }
    showResult("Saving tabs…");
    const response: SaveTabsResult | undefined =
      await chrome.runtime.sendMessage({
        type: "TABVAULT_SAVE_TABS",
        tabs,
        destination: target,
        closeAfterSave: close,
      });
    if (!response?.success) {
      showResult(response?.error ?? "Could not save those tabs.", true);
      return;
    }
    const skipped = response.skippedCount
      ? ` ${response.skippedCount} skipped.`
      : "";
    const warning = response.warning ? ` ${response.warning}` : "";
    const outcome =
      target.kind === "existing" &&
      target.groupId === null &&
      response.savedCount === 1
        ? "Saved to Unassigned."
        : `${response.savedCount ?? 0} saved, ${response.closedCount ?? 0} closed.`;
    showResult(`${outcome}${skipped}${warning}`);
    if (response.undoToken) void refreshUndo().catch(() => undefined);
    // A second fast-save should operate on the remaining browser tabs.
    await refreshSources().catch(() => undefined);
  } catch {
    showResult(
      "Could not complete the request. Check the workspace before retrying.",
      true
    );
  } finally {
    saveControls.disabled = false;
  }
}

/**
 * Read the current-window source snapshot at startup and after closing or restoring tabs.
 * @returns {Promise<void>} Updates the source controls when Chrome responds.
 */
async function refreshSources() {
  const lookup = ++sourceLookup;
  const tabs = await chrome.tabs.query({ currentWindow: true });
  if (lookup !== sourceLookup) return;
  state.allTabs = tabs.filter(tab => typeof tab.id === "number");
  state.activeTab = state.allTabs.find(tab => tab.active) ?? null;
  saveCurrent.disabled =
    !state.activeTab || !capturableTabs([state.activeTab]).length;
  tabCount.textContent = `${state.allTabs.length} open in this window`;
  updateSelectionCounts();
  updateDestination();
}

/**
 * Open the shared dialog with the selected tabs and their Chrome group metadata.
 * @param {OpenPicker} openPicker - Renders a new picker instance.
 * @param {chrome.tabs.Tab[]} tabs - Sources captured at the time of activation.
 * @param {SaveDialogOptions} options - Available destinations and initial close preference.
 * @returns {Promise<void>} Resolves after requesting the dialog.
 */
async function openSavePicker(
  openPicker: OpenPicker,
  tabs: chrome.tabs.Tab[],
  options: SaveDialogOptions
) {
  const groups = await chrome.tabGroups.query({});
  openPicker(tabs, groups, options);
}

/**
 * Clear a transient shortcut request before opening a dialog for its exact tab.
 * @param {OpenPicker} openPicker - Renders a new picker instance.
 * @returns {Promise<void>} Resolves after checking and consuming the session request.
 */
async function consumeSaveIntent(openPicker: OpenPicker) {
  const session = chrome.storage.session;
  if (!session) return;
  const { [SAVE_INTENT_KEY]: intent } = await session.get(SAVE_INTENT_KEY);
  if (intent === undefined || intent === null) return;
  await session.remove(SAVE_INTENT_KEY);
  if (
    typeof intent !== "object" ||
    !("tabId" in intent) ||
    typeof intent.tabId !== "number" ||
    !Number.isSafeInteger(intent.tabId) ||
    intent.tabId < 0 ||
    !("expiresAt" in intent) ||
    typeof intent.expiresAt !== "number" ||
    !Number.isFinite(intent.expiresAt) ||
    intent.expiresAt <= Date.now()
  )
    return;
  const tab = await chrome.tabs.get(intent.tabId);
  await openSavePicker(openPicker, [tab], {
    closeAfterSave: false,
    collectionsOnly: false,
  });
}

/**
 * Wire the popup toolbar after the dialog and library entry is ready.
 * @param {OpenPicker} openPicker - Mounts the shared dialog with a fresh source snapshot.
 * @returns {void} Attaches browser listeners for the lifetime of the popup.
 */
export function initializePopup(openPicker: OpenPicker) {
  document
    .querySelectorAll<HTMLButtonElement>("[data-selection]")
    .forEach(button => {
      button.addEventListener("click", event => {
        const mode = button.dataset.selection as TabSelectionMode;
        const choice = destination.value;
        const target: ToolbarDestination =
          choice === "picker"
            ? "picker"
            : choice.startsWith("group:")
              ? { kind: "existing", groupId: choice.slice("group:".length) }
              : { kind: "session" };
        void saveTabs(
          event,
          tabsForSelection(state.allTabs, state.activeTab, mode),
          target,
          closeAfterSave.checked,
          openPicker
        );
      });
    });
  saveCurrent.addEventListener("click", event => {
    if (state.activeTab)
      void saveTabs(
        event,
        [state.activeTab],
        UNASSIGNED_QUICK_SAVE,
        false,
        openPicker
      );
  });
  destination.addEventListener("change", updateDestination);
  closeAfterSave.addEventListener("change", () => {
    state.closePreference = closeAfterSave.checked;
    updateDestination();
    void chrome.storage.local
      .set({ [CLOSE_PREFERENCE]: state.closePreference })
      .catch(() => {
        showResult("Could not remember the close preference.", true);
      });
  });

  // Guard native button activation without turning Enter into a global shortcut.
  for (const type of ["keydown", "keyup"] as const) {
    saveControls.addEventListener(type, event => {
      const space = event.key === " " || event.code === "Space";
      if (
        event.target instanceof HTMLButtonElement &&
        (space ||
          event.key === "Enter" ||
          event.code === "Enter" ||
          event.code === "NumpadEnter") &&
        ((space &&
          closeAfterSave.checked &&
          event.target.hasAttribute("data-selection")) ||
          event.isComposing ||
          event.key === "Process" ||
          event.repeat ||
          event.altKey ||
          event.ctrlKey ||
          event.metaKey ||
          event.shiftKey)
      )
        event.preventDefault();
    });
  }

  document
    .querySelector("#open-workspace")!
    .addEventListener("click", async () => {
      const windowId = state.activeTab?.windowId;
      if (windowId === undefined) return;
      try {
        await chrome.sidePanel.open({ windowId });
        window.close();
      } catch {
        showResult("Could not open the side panel.", true);
      }
    });
  document
    .querySelector("#open-workspace-page")!
    .addEventListener("click", () => {
      void openWorkspacePage().catch(() =>
        showResult("Could not open the workspace.", true)
      );
    });
  pageMenu.addEventListener("click", async () => {
    try {
      if (await chrome.permissions.request({ permissions: ["contextMenus"] }))
        pageMenu.hidden = true;
    } catch {
      showResult("Could not enable the page context menu.", true);
    }
  });
  void chrome.permissions
    .contains({ permissions: ["contextMenus"] })
    .then(granted => {
      pageMenu.hidden = granted;
    })
    .catch(() => undefined);

  // Subscribe before the first read so a close completing during startup is observed.
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "session" && CLOSE_UNDO_KEY in changes)
      void refreshUndo().catch(() => undefined);
    if (
      area === "local" &&
      ("tabvault-v3" in changes || RECENT_COLLECTIONS_KEY in changes)
    )
      void loadDestinations().catch(() => undefined);
  });
  void refreshUndo().catch(() => undefined);
  void consumeSaveIntent(openPicker).catch(() =>
    showResult("Could not open the save dialog for the shortcut.", true)
  );

  void Promise.all([refreshSources(), loadDestinations()])
    .then(() => {
      saveControls.disabled = false;
    })
    .catch(() => {
      tabCount.textContent = "Tabs unavailable";
      showResult("Open a normal browser window, then try again.", true);
    });

  // Saves and tab management in the list can change the toolbar selection too.
  for (const event of [
    chrome.tabs.onCreated,
    chrome.tabs.onRemoved,
    chrome.tabs.onUpdated,
    chrome.tabs.onMoved,
    chrome.tabs.onAttached,
    chrome.tabs.onDetached,
    chrome.tabs.onActivated,
    chrome.tabs.onHighlighted,
  ])
    event?.addListener(() => void refreshSources().catch(() => undefined));
}
