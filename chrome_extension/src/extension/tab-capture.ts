import {
  captureTabs,
  type CaptureDestination,
} from "@/domain/library/operations";
import { commitLibrary } from "@/domain/library/store";
import { readLiveWindowNames } from "./live-tabs";

export const RECENT_COLLECTIONS_KEY = "tabvault.recentCollections";
export const CLOSE_UNDO_KEY = "tabvault.closedTabs";
const UNDO_DURATION = 10_000;

export type SaveTabsRequest = {
  tabs: chrome.tabs.Tab[];
  destination: CaptureDestination | { kind: "window" };
  closeAfterSave: boolean;
};

export type SaveTabsResult = {
  success: boolean;
  savedCount?: number;
  closedCount?: number;
  skippedCount?: number;
  error?: string;
  warning?: string;
  undoToken?: string;
};

type CapturableTab = chrome.tabs.Tab & { id: number; url: string };
type ClosedTab = Pick<CapturableTab, "url" | "windowId" | "index" | "pinned">;
type UndoEntry = { expiresAt: number; tabs: ClosedTab[]; pending?: true };
type UndoEntries = Record<string, UndoEntry>;
// Keep confirmed removals available for the undo window if session storage stops accepting writes.
const recoveryEntries: UndoEntries = {};
export type CloseUndo = {
  undoToken: string;
  closedCount: number;
  expiresAt: number;
};

/**
 * Keep each capturable tab once, in request order.
 * @param {chrome.tabs.Tab[]} tabs - Browser tab snapshots.
 * @returns {CapturableTab[]} Distinct HTTP(S) tabs with browser identities.
 */
export function capturableTabs(tabs: chrome.tabs.Tab[]): CapturableTab[] {
  const seen = new Set<number>();
  return tabs.filter((tab): tab is CapturableTab => {
    if (
      typeof tab?.id !== "number" ||
      !Number.isInteger(tab.id) ||
      tab.id < 0 ||
      typeof tab.url !== "string" ||
      !/^https?:\/\//i.test(tab.url) ||
      seen.has(tab.id)
    )
      return false;
    seen.add(tab.id);
    return true;
  });
}

/** Read the worker's close records without pruning them. @returns {Promise<UndoEntries>} Stored undo entries. */
async function loadUndoEntries(): Promise<UndoEntries> {
  const stored = await chrome.storage.session.get(CLOSE_UNDO_KEY);
  return (stored[CLOSE_UNDO_KEY] ?? {}) as UndoEntries;
}

/**
 * Read the latest available restoration receipt for an extension popup.
 * Pending reservations stay hidden until the worker has confirmed removals.
 * @returns {Promise<CloseUndo | undefined>} Latest live token, count and original expiry.
 */
export async function readLatestCloseUndo(): Promise<CloseUndo | undefined> {
  const entries = {
    ...(await loadUndoEntries().catch(() => ({}))),
    ...recoveryEntries,
  };
  const now = Date.now();
  let latest: CloseUndo | undefined;
  for (const [undoToken, { tabs, expiresAt, pending }] of Object.entries(
    entries
  )) {
    if (
      !pending &&
      expiresAt > now &&
      (!latest || expiresAt >= latest.expiresAt)
    )
      latest = { undoToken, closedCount: tabs.length, expiresAt };
  }
  return latest;
}

/**
 * Read undo entries and clear expired records from session storage.
 * The caller holds the capture lock because entries are written together.
 * @returns {Promise<UndoEntries>} Unexpired undo records.
 */
async function readUndoEntries(): Promise<UndoEntries> {
  const entries = await loadUndoEntries();
  const now = Date.now();
  const active = Object.fromEntries(
    Object.entries(entries).filter(([, entry]) => entry.expiresAt > now)
  );
  if (Object.keys(active).length !== Object.keys(entries).length)
    await chrome.storage.session.set({ [CLOSE_UNDO_KEY]: active });
  return active;
}

/**
 * Clear expired undo records during regular worker maintenance.
 * @returns {Promise<void>} Resolves after checking extension session storage.
 */
export async function clearExpiredCloseUndo(): Promise<void> {
  await navigator.locks.request("tabvault-capture", async () => {
    for (const [token, entry] of Object.entries(recoveryEntries)) {
      if (entry.expiresAt <= Date.now()) delete recoveryEntries[token];
    }
    await readUndoEntries();
  });
}

/**
 * Capture the most recent window, position and pinned state of a matching page.
 * @param {CapturableTab} saved - Browser tab whose URL was committed.
 * @returns {Promise<ClosedTab | undefined>} Restoration state for a page still at its saved URL.
 */
async function closeSnapshot(
  saved: CapturableTab
): Promise<ClosedTab | undefined> {
  const current = await chrome.tabs.get(saved.id).catch(() => undefined);
  if (
    current?.url !== saved.url ||
    (current.pendingUrl !== undefined && current.pendingUrl !== saved.url)
  )
    return undefined;
  return {
    url: saved.url,
    windowId: current.windowId,
    index: current.index,
    pinned: current.pinned,
  };
}

/**
 * Close matching tabs after persistence and retain restoration data for successful removals.
 * @param {CapturableTab[]} tabs - Tabs with durable saved occurrences.
 * @returns {Promise<Pick<SaveTabsResult, "closedCount" | "undoToken" | "warning">>} Count, undo handle, or reservation warning.
 */
async function closeSavedTabs(tabs: CapturableTab[]) {
  // Read every index before any removals can shift neighboring tabs.
  const snapshots = await Promise.all(tabs.map(closeSnapshot));
  const candidates = snapshots.filter(snapshot => snapshot !== undefined);
  if (!candidates.length) return { closedCount: 0 };

  const undoToken = crypto.randomUUID();
  let entries: UndoEntries;
  try {
    entries = await readUndoEntries();
    // Reserve room for every possible close before issuing any removal.
    entries[undoToken] = {
      tabs: candidates,
      expiresAt: Date.now() + UNDO_DURATION,
      pending: true,
    };
    await chrome.storage.session.set({ [CLOSE_UNDO_KEY]: entries });
  } catch {
    return {
      closedCount: 0,
      warning: "Tabs were left open because undo storage is unavailable.",
    };
  }

  const closed = (
    await Promise.all(
      tabs.map(async (tab, index) => {
        const snapshot = snapshots[index];
        if (!snapshot) return undefined;
        // Verify again immediately before Chrome receives the close request.
        if (!(await closeSnapshot(tab))) return undefined;
        return chrome.tabs.remove(tab.id).then(
          () => snapshot,
          () => undefined
        );
      })
    )
  ).filter(snapshot => snapshot !== undefined);
  const entry = { tabs: closed, expiresAt: Date.now() + UNDO_DURATION };
  if (closed.length) entries[undoToken] = entry;
  else delete entries[undoToken];
  try {
    await chrome.storage.session.set({ [CLOSE_UNDO_KEY]: entries });
  } catch {
    if (closed.length) recoveryEntries[undoToken] = entry;
  }
  return closed.length
    ? { closedCount: closed.length, undoToken }
    : { closedCount: 0 };
}

/**
 * Remember up to five successful destinations for capture menus.
 * @param {string[]} groupIds - Collection IDs used by the current capture.
 * @param {Set<string>} knownIds - Collections still present in the committed vault.
 * @returns {Promise<void>} Resolves when recent IDs have been written.
 */
async function updateRecentCollections(
  groupIds: string[],
  knownIds: Set<string>
) {
  const stored = await chrome.storage.local.get(RECENT_COLLECTIONS_KEY);
  const previous: unknown = stored[RECENT_COLLECTIONS_KEY];
  const ids = Array.isArray(previous)
    ? previous.filter(id => typeof id === "string" && knownIds.has(id))
    : [];
  await chrome.storage.local.set({
    [RECENT_COLLECTIONS_KEY]: [...new Set([...groupIds, ...ids])].slice(0, 5),
  });
}

/**
 * Commit one capture transaction before closing browser tabs.
 * Serializing requests also preserves recent destination and undo updates.
 * @param {SaveTabsRequest} request - Selection, destination and explicit close choice.
 * @returns {Promise<SaveTabsResult>} Durable save and browser close counts.
 * @throws {Error} Request validation or the local library commit fails.
 */
export async function saveTabs(
  request: SaveTabsRequest
): Promise<SaveTabsResult> {
  if (
    !Array.isArray(request.tabs) ||
    typeof request.closeAfterSave !== "boolean" ||
    !request.destination
  )
    throw new Error("Invalid tab capture request");
  return navigator.locks.request("tabvault-capture", async () => {
    const tabs = capturableTabs(request.tabs);
    const skippedCount = request.tabs.length - tabs.length;
    if (!tabs.length)
      return { success: true, savedCount: 0, closedCount: 0, skippedCount };
    let destination = request.destination;
    if (destination.kind === "window") {
      const { windowId } = tabs[0];
      if (
        !Number.isInteger(windowId) ||
        tabs.some(tab => tab.windowId !== windowId)
      )
        throw new Error("Save window requires tabs from one window");
      // A click can commit an inline rename before the popup snapshot refreshes.
      const names = await readLiveWindowNames([windowId]);
      destination = { kind: "session", name: names.get(windowId) };
    }
    let groupIds: string[] = [];
    const vault = await commitLibrary(before => {
      const after = captureTabs(before, tabs, destination);
      if (destination.kind === "existing") {
        const { groupId } = destination;
        groupIds = groupId === null ? [] : [groupId];
      } else {
        groupIds = after.library.vaultGroups
          .slice(
            0,
            after.library.vaultGroups.length - before.library.vaultGroups.length
          )
          .map(group => group.id);
      }
      return after;
    });
    const close = request.closeAfterSave
      ? await closeSavedTabs(tabs)
      : { closedCount: 0 };
    if (groupIds.length) {
      const knownIds = new Set(
        vault.library.vaultGroups.map(group => group.id)
      );
      await updateRecentCollections(groupIds, knownIds).catch(() => undefined);
    }
    return { success: true, savedCount: tabs.length, skippedCount, ...close };
  });
}

/**
 * Reopen a closed page in its original window when available.
 * @param {ClosedTab} tab - Saved browser placement and page URL.
 * @returns {Promise<chrome.tabs.Tab>} The recreated browser tab.
 */
async function restoreTab(tab: ClosedTab): Promise<chrome.tabs.Tab> {
  const { url, pinned, index, windowId } = tab;
  const options = { url, pinned, index, active: false };
  const window = await chrome.windows.get(windowId).catch(() => undefined);
  return chrome.tabs.create(window ? { ...options, windowId } : options);
}

/**
 * Consume an undo token once and restore closed tabs in window/index order.
 * @param {string} token - Undo handle returned by a successful capture.
 * @returns {Promise<{success: boolean; restoredCount: number; error?: string}>} Restoration count and any failure.
 */
export async function undoCloseTabs(token: string) {
  return navigator.locks.request("tabvault-capture", async () => {
    const recovery = Object.hasOwn(recoveryEntries, token)
      ? recoveryEntries[token]
      : undefined;
    const entries = recovery ? undefined : await readUndoEntries();
    const entry =
      recovery ??
      (entries && Object.hasOwn(entries, token) ? entries[token] : undefined);
    if (!entry || entry.pending || entry.expiresAt <= Date.now())
      return {
        success: false,
        restoredCount: 0,
        error: "Undo expired or unavailable",
      };
    if (entries) {
      delete entries[token];
      await chrome.storage.session.set({ [CLOSE_UNDO_KEY]: entries });
    } else delete recoveryEntries[token];
    let restoredCount = 0;
    entry.tabs.sort((a, b) => a.windowId - b.windowId || a.index - b.index);
    for (const tab of entry.tabs) {
      const restored = await restoreTab(tab).catch(() => undefined);
      if (restored) restoredCount += 1;
    }
    return restoredCount === entry.tabs.length
      ? { success: true, restoredCount }
      : {
          success: false,
          restoredCount,
          error: "Some tabs could not be restored",
        };
  });
}
