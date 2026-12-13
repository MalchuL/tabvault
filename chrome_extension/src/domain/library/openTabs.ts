import type { LiveTabsSnapshot } from "@/extension/live-tabs";

export type OpenTab = chrome.tabs.Tab & { id: number };

export type OpenTabsRow =
  | {
      kind: "tab";
      key: string;
      tab: OpenTab;
      current: boolean;
      matchesSearch: boolean;
    }
  | {
      kind: "group";
      key: string;
      title: string;
      tabs: OpenTab[];
      groups: chrome.tabGroups.TabGroup[];
    }
  | {
      kind: "window";
      key: string;
      title: string;
      tabs: OpenTab[];
      groups: chrome.tabGroups.TabGroup[];
      window: chrome.windows.Window & { id: number };
      name: {
        fallback: string;
        custom: string | undefined;
        current: boolean;
      };
    };

/**
 * Build display order from Chrome's window, group and tab strip order.
 * Headers retain their full membership for window and group actions during search.
 * @param {LiveTabsSnapshot} snapshot - Latest browser-local tabs, windows and groups.
 * @param {string} query - Case-insensitive title or URL substring.
 * @param {boolean} matchesOnly - Hide unmatched tabs and empty headings when enabled.
 * @returns {OpenTabsRow[]} Ordered rows with a search match flag on each visible tab.
 */
export function openTabsRows(
  { windows, tabs, groups, currentWindowId, windowNames }: LiveTabsSnapshot,
  query: string,
  matchesOnly = false
): OpenTabsRow[] {
  const search = openTabSearch(query);
  const tabsByWindow = new Map<number, OpenTab[]>();
  for (const tab of tabs) {
    if (tab.id === undefined || tab.id < 0) continue;
    const windowTabs = tabsByWindow.get(tab.windowId) ?? [];
    windowTabs.push({ ...tab, id: tab.id });
    tabsByWindow.set(tab.windowId, windowTabs);
  }
  const orderedWindows = windows
    .flatMap(window =>
      window.id === undefined ? [] : [{ ...window, id: window.id }]
    )
    .sort((a, b) => a.id - b.id)
    .map((window, index) => ({
      window,
      fallback: `[Unnamed window ${index + 1}]`,
    }))
    .sort(
      (first, second) =>
        Number(second.window.id === currentWindowId) -
        Number(first.window.id === currentWindowId)
    );

  return orderedWindows.flatMap(({ window, fallback }) => {
    const windowTabs = tabsByWindow.get(window.id) ?? [];
    windowTabs.sort((first, second) => first.index - second.index);
    const windowGroups = groups.filter(group => group.windowId === window.id);
    const groupById = new Map(windowGroups.map(group => [group.id, group]));
    const visibleTabs = windowTabs
      .map(tab => ({
        tab,
        matchesSearch:
          !search || search.test(tab.title ?? "") || search.test(tab.url ?? ""),
      }))
      .filter(({ matchesSearch }) => !matchesOnly || matchesSearch);
    if (!visibleTabs.length) return [];

    const current = window.id === currentWindowId;
    const customName = windowNames.get(window.id);
    const rows: OpenTabsRow[] = [
      {
        kind: "window",
        key: `window-${window.id}`,
        title: customName ?? fallback,
        name: { fallback, custom: customName, current },
        tabs: windowTabs,
        groups: windowGroups,
        window,
      },
    ];
    const shownGroups = new Set<number>();
    for (const { tab, matchesSearch } of visibleTabs) {
      const group = groupById.get(tab.groupId);
      if (group && !shownGroups.has(group.id)) {
        shownGroups.add(group.id);
        rows.push({
          kind: "group",
          key: `group-${group.id}`,
          title: group.title || "Unnamed group",
          tabs: windowTabs.filter(item => item.groupId === group.id),
          groups: [group],
        });
      }
      rows.push({
        kind: "tab",
        key: `tab-${tab.id}`,
        tab,
        matchesSearch,
        current: tab.active && tab.windowId === currentWindowId,
      });
    }
    return rows;
  });
}

/**
 * Keep selected tabs and search results prominent while dimming their neighbors.
 * @param {Extract<OpenTabsRow, {kind: "tab"}>} row - Tab with its current search result.
 * @param {ReadonlySet<number>} selectedIds - Checked tabs across all windows.
 * @param {boolean} searching - Whether the user has entered a search term.
 * @returns {boolean} Whether this tab should use the lower opacity.
 */
export function isOpenTabDimmed(
  row: Extract<OpenTabsRow, { kind: "tab" }>,
  selectedIds: ReadonlySet<number>,
  searching: boolean
) {
  return (
    !selectedIds.has(row.tab.id) &&
    (searching ? !row.matchesSearch : selectedIds.size > 0)
  );
}

/**
 * Resolve an inclusive Shift range in the displayed tab order.
 * @param {OpenTabsRow[]} rows - Rows in display order, possibly filtered by search.
 * @param {number | undefined} anchor - Last individually selected tab ID.
 * @param {number} target - Tab ID clicked with Shift.
 * @returns {number[]} Tab IDs in the range, or the target if the anchor is absent.
 */
export function openTabRange(
  rows: OpenTabsRow[],
  anchor: number | undefined,
  target: number
) {
  const ids = rows.flatMap(row => (row.kind === "tab" ? [row.tab.id] : []));
  const start = ids.indexOf(anchor ?? -1);
  const end = ids.indexOf(target);
  return start < 0 || end < 0
    ? [target]
    : ids.slice(Math.min(start, end), Math.max(start, end) + 1);
}

/**
 * Compile the same literal used for filtering and marking visible matches.
 * @param {string} query - Search text typed by the user.
 * @returns {RegExp | undefined} Case-insensitive pattern with a capture for each match.
 */
export function openTabSearch(query: string) {
  const text = query.trim();
  return text
    ? new RegExp(`(${text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")})`, "iu")
    : undefined;
}

/**
 * Select extra copies of exact open URLs while retaining the last-used copy.
 * @param {OpenTab[]} tabs - Browser tabs with usable identifiers.
 * @returns {number[]} Tab IDs for the extra copies in input order.
 */
export function duplicateTabIds(tabs: OpenTab[]) {
  const newest = new Map<string, OpenTab>();
  for (const tab of tabs) {
    if (!tab.url) continue;
    const previous = newest.get(tab.url);
    if (!previous || (tab.lastAccessed ?? 0) > (previous.lastAccessed ?? 0))
      newest.set(tab.url, tab);
  }
  return tabs
    .filter(tab => tab.url && newest.get(tab.url) !== tab)
    .map(tab => tab.id);
}

const RECENT_TAB_AGE_MS = 15 * 60 * 1000;

/**
 * Select tabs accessed in the last fifteen minutes.
 * @param {OpenTab[]} tabs - Browser tabs with usable identifiers.
 * @param {number} now - Current Unix time in milliseconds.
 * @returns {number[]} IDs of tabs with a recent access timestamp.
 */
export function recentTabIds(tabs: OpenTab[], now: number) {
  return tabs
    .filter(
      tab =>
        tab.lastAccessed >= now - RECENT_TAB_AGE_MS && tab.lastAccessed <= now
    )
    .map(tab => tab.id);
}

/**
 * Find selected tabs that Chrome can put to sleep.
 * @param {OpenTab[]} tabs - Selected browser tabs.
 * @returns {OpenTab[]} Inactive tabs that are still loaded.
 */
export function discardableOpenTabs(tabs: OpenTab[]) {
  return tabs.filter(tab => !tab.active && !tab.discarded);
}
