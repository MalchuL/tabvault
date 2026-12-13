/** Browser-local state read by the Open Tabs screen. */
export type LiveTabsSnapshot = {
  tabs: chrome.tabs.Tab[];
  windows: chrome.windows.Window[];
  groups: chrome.tabGroups.TabGroup[];
  currentWindowId: number | undefined;
  windowNames: ReadonlyMap<number, string>;
};

const WINDOW_NAME_PREFIX = "tabvault.openWindowName.";

/**
 * Remove a custom name when its open window closes or the user clears it.
 * @param {number} windowId - Browser session's window identifier.
 * @returns {Promise<void>} Completion of the session storage deletion.
 */
export function forgetLiveWindowName(windowId: number) {
  return chrome.storage.session.remove(`${WINDOW_NAME_PREFIX}${windowId}`);
}

/**
 * Store a trimmed custom name for an open window in the current browser session.
 * @param {number} windowId - Browser session's window identifier.
 * @param {string} value - Custom name, or whitespace to restore the default.
 * @returns {Promise<void>} Completion of the session storage update.
 * @throws {Error} Storage rejects the update or the window closes during the write.
 */
export async function renameLiveWindow(windowId: number, value: string) {
  const name = value.trim();
  if (!name) return forgetLiveWindowName(windowId);
  await chrome.storage.session.set({
    [`${WINDOW_NAME_PREFIX}${windowId}`]: name,
  });
  try {
    await chrome.windows.get(windowId);
  } catch (error) {
    // The window-removal listener may have run before the write reached storage.
    await forgetLiveWindowName(windowId);
    throw error;
  }
}

/**
 * Read custom names for the windows present in a browser snapshot.
 * @param {number[]} ids - Browser window IDs to look up in session storage.
 * @returns {Promise<Map<number, string>>} Valid names by open window ID.
 * @throws {Error} Session storage rejects the read.
 */
export async function readLiveWindowNames(ids: number[]) {
  const stored = await chrome.storage.session.get(
    ids.map(id => `${WINDOW_NAME_PREFIX}${id}`)
  );
  const names = new Map<number, string>();
  for (const id of ids) {
    const name = stored[`${WINDOW_NAME_PREFIX}${id}`];
    if (typeof name === "string" && name.trim()) names.set(id, name.trim());
  }
  return names;
}

/**
 * Observe the browser tab strip while the screen is mounted.
 *
 * Coalesce bursts into one read and repeat when events arrive during a read.
 * Keep snapshots in memory and discard results after unmount.
 * @param {(snapshot: LiveTabsSnapshot) => void} onSnapshot - Receives a fresh snapshot after each read.
 * @param {() => void} onError - Reports a failed browser read.
 * @returns {() => void} Unregisters browser events and cancels pending delivery.
 */
export function watchLiveTabs(
  onSnapshot: (snapshot: LiveTabsSnapshot) => void,
  onError: () => void
) {
  const events = [
    chrome.tabs.onCreated,
    chrome.tabs.onRemoved,
    chrome.tabs.onUpdated,
    chrome.tabs.onMoved,
    chrome.tabs.onAttached,
    chrome.tabs.onDetached,
    chrome.tabs.onActivated,
    chrome.tabs.onReplaced,
    chrome.windows.onCreated,
    chrome.windows.onRemoved,
    chrome.windows.onFocusChanged,
    chrome.windows.onBoundsChanged,
    chrome.tabGroups.onCreated,
    chrome.tabGroups.onUpdated,
    chrome.tabGroups.onRemoved,
    chrome.tabGroups.onMoved,
  ];
  let stopped = false;
  let reading = false;
  let dirty = false;

  /** Refresh once, then catch up if browser events arrived while reading. */
  async function refresh() {
    dirty = false;
    try {
      const [tabs, windows, groups, current] = await Promise.all([
        chrome.tabs.query({}),
        chrome.windows.getAll(),
        chrome.tabGroups.query({}),
        chrome.windows.getCurrent().catch(() => undefined),
      ]);
      const windowNames = await readLiveWindowNames(
        windows.flatMap(window => window.id ?? [])
      ).catch(() => new Map<number, string>());
      if (!stopped)
        onSnapshot({
          tabs,
          windows,
          groups,
          windowNames,
          currentWindowId:
            current?.id ?? windows.find(item => item.focused)?.id,
        });
    } catch {
      if (!stopped) onError();
    } finally {
      reading = false;
      if (!stopped && dirty) schedule();
    }
  }

  /** Batch synchronous events and serialize reads so older results cannot overwrite newer ones. */
  function schedule() {
    dirty = true;
    if (reading) return;
    reading = true;
    queueMicrotask(() => {
      if (!stopped) void refresh();
    });
  }

  /**
   * Refresh names after session storage edits without reacting to Undo records.
   * @param {Record<string, chrome.storage.StorageChange>} changes - Changed storage keys.
   * @param {string} area - Chrome storage area that emitted the changes.
   */
  function onStorageChanged(
    changes: Record<string, chrome.storage.StorageChange>,
    area: string
  ) {
    if (
      area === "session" &&
      Object.keys(changes).some(key => key.startsWith(WINDOW_NAME_PREFIX))
    )
      schedule();
  }

  events.forEach(event => event?.addListener(schedule));
  chrome.storage.onChanged?.addListener(onStorageChanged);
  schedule();
  return () => {
    stopped = true;
    events.forEach(event => event?.removeListener(schedule));
    chrome.storage.onChanged?.removeListener(onStorageChanged);
  };
}
