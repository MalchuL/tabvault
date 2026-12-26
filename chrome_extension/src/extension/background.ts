import "./commands";
import "./page-context-menu";
import {
  clearExpiredCloseUndo,
  readLatestCloseUndo,
  saveTabs,
  undoCloseTabs,
} from "./tab-capture";
import { synchronizeLibrary } from "@/domain/server/sync";
import { openChromeTabs } from "./open-tabs";
import { forgetLiveWindowName } from "./live-tabs";
import { moveOpenTab } from "./move-open-tab";
import {
  readBrowserVault,
  readStorageMode,
  readLibraryRefreshInterval,
  readSyncStatus,
} from "@/domain/server/browserStorage";
const REFRESH_ALARM = "tabvault-library-refresh";
/**
 * Persist a legacy quick save before closing eligible tabs and trying to sync.
 * @param {chrome.tabs.Tab[]} source - Browser tabs before eligibility filtering.
 * @returns {Promise<import("./tab-capture").SaveTabsResult & {failedCount: number; serverSynced: boolean}>} Capture result and legacy sync status.
 * @throws {Error} Local persistence fails and the source tabs remain open.
 */
async function saveAndCloseTabs(source: chrome.tabs.Tab[]) {
  const result = await saveTabs({
    tabs: source,
    destination: { kind: "auto" },
    closeAfterSave: true,
  });
  let serverSynced = false;
  try {
    await synchronizeLibrary();
    serverSynced = (await readStorageMode()) === "backend";
  } catch {
    /* Local changes remain pending for retry. */
  }
  return {
    ...result,
    failedCount: 0,
    serverSynced,
  };
}
/** Install the durable retry alarm and remove obsolete index-health alarms. @returns {Promise<void>} Alarm installation. */
async function restoreAlarms() {
  await chrome.alarms.clear("tabvault-index-health");
  await chrome.alarms.create(REFRESH_ALARM, { periodInMinutes: 1 });
}
chrome.runtime.onInstalled.addListener(() => void restoreAlarms());
chrome.runtime.onStartup.addListener(() => void restoreAlarms());
chrome.windows.onRemoved?.addListener(windowId => {
  void forgetLiveWindowName(windowId).catch(() => undefined);
});
chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  let work: Promise<unknown>;
  if (message?.type === "TABVAULT_FAST_SAVE_AND_CLOSE")
    work = saveAndCloseTabs(message.tabs ?? []);
  else if (message?.type === "TABVAULT_SAVE_TABS")
    work = saveTabs(message).then(result => {
      if (result.savedCount) void synchronizeLibrary().catch(() => undefined);
      return result;
    });
  else if (message?.type === "TABVAULT_UNDO_CLOSE")
    work = undoCloseTabs(message.undoToken);
  else if (message?.type === "TABVAULT_GET_CLOSE_UNDO")
    work = readLatestCloseUndo().then(receipt => receipt ?? null);
  else if (message?.type === "TABVAULT_OPEN_TABS")
    work = openChromeTabs(message.urls ?? [], message.group);
  else if (message?.type === "TABVAULT_MOVE_OPEN_TAB")
    work = moveOpenTab(message.tabId, message.target).then(() => ({
      success: true,
    }));
  else if (message?.type === "TABVAULT_REFRESH_LIBRARY")
    work = synchronizeLibrary(message.expected).then(() => ({
      success: true,
      synced: true,
    }));
  else if (message?.type === "TABVAULT_CONFIGURE_LIBRARY_REFRESH")
    work = restoreAlarms().then(() => ({ success: true }));
  else return;
  void work.then(sendResponse).catch(error =>
    sendResponse({
      success: false,
      error: error instanceof Error ? error.message : String(error),
    })
  );
  return true;
});
chrome.alarms.onAlarm.addListener(alarm => {
  if (alarm.name !== REFRESH_ALARM) return;
  void clearExpiredCloseUndo().catch(() => undefined);
  void (async () => {
    if ((await readStorageMode()) !== "backend") return;
    const [vault, interval, status] = await Promise.all([
      readBrowserVault(),
      readLibraryRefreshInterval(),
      readSyncStatus(),
    ]);
    if (
      Object.keys(vault?.sync.pending ?? {}).length ||
      (interval > 0 &&
        Date.now() - (status?.serverSyncedAt ?? 0) >= interval * 1000)
    )
      await synchronizeLibrary();
  })().catch(() => undefined);
});
void restoreAlarms();
