/** A live Chrome tab identifies an insertion point. Header drops append to their scope. */
export type OpenTabDrop =
  | { kind: "tab"; id: number; after: boolean }
  | { kind: "group" | "window"; id: number };

/**
 * Move the original browser tab relative to live IDs, even if its popup disappears.
 * A drop next to a tab adopts its group. A window header keeps the tab ungrouped.
 * @param {number} tabId - Dragged Chrome tab ID.
 * @param {OpenTabDrop} target - Neighbor or header chosen on release.
 * @returns {Promise<void>} Resolves after group membership, pinning and order are applied.
 * @throws {Error} The destination disappeared, is incompatible, or Chrome rejects the move.
 */
export async function moveOpenTab(tabId: number, target: OpenTabDrop) {
  if (
    !Number.isInteger(tabId) ||
    tabId < 0 ||
    !Number.isInteger(target?.id) ||
    target.id < 0 ||
    !["tab", "window", "group"].includes(target.kind) ||
    (target.kind === "tab" && typeof target.after !== "boolean")
  )
    throw new Error("Invalid tab drop");
  if (target.kind === "tab" && tabId === target.id) return;
  await navigator.locks.request("tabvault-move-open-tab", async () => {
    const tabs = await chrome.tabs.query({});
    const source = tabs.find(tab => tab.id === tabId);
    const anchor = tabs.find(tab => {
      if (target.kind === "group") return tab.groupId === target.id;
      if (target.kind === "window") return tab.windowId === target.id;
      return tab.id === target.id;
    });
    if (!source || !anchor)
      throw new Error("The tab or destination is no longer open");
    if (source.incognito !== anchor.incognito)
      throw new Error(
        "Tabs can only move between windows of the same privacy mode"
      );
    const { windowId } = anchor;
    const groupId = target.kind === "window" ? -1 : anchor.groupId;
    if (
      (target.kind === "tab" && source.pinned !== anchor.pinned) ||
      (source.pinned && groupId !== -1)
    )
      throw new Error(
        "Drop pinned tabs beside other pinned tabs and regular tabs beside regular tabs, or drop on the window heading"
      );

    if (groupId !== -1 && groupId !== source.groupId) {
      // Chrome also transfers the tab to the group’s window.
      await chrome.tabs.group({ tabIds: tabId, groupId });
    } else if (source.windowId !== windowId) {
      await chrome.tabs.move(tabId, { windowId, index: -1 });
      // Chromium clears the pin when a tab crosses windows.
      if (source.pinned) await chrome.tabs.update(tabId, { pinned: true });
    } else if (groupId === -1 && source.groupId !== -1) {
      await chrome.tabs.ungroup(tabId);
    }

    // Grouping and ungrouping can both reorder the strip. Resolve the neighbor again.
    const strip = (await chrome.tabs.query({ windowId })).sort(
      (a, b) => a.index - b.index
    );
    const moved = strip.find(tab => tab.id === tabId);
    if (!moved)
      throw new Error("The dragged tab is no longer in the destination window");
    const others = strip.filter(tab => tab.id !== tabId);
    let index: number;
    if (target.kind === "tab") {
      const neighbor = others.findIndex(
        tab =>
          tab.id === target.id &&
          tab.groupId === groupId &&
          tab.pinned === source.pinned
      );
      if (neighbor < 0) throw new Error("The destination tab moved or closed");
      index = neighbor + Number(target.after);
    } else if (target.kind === "group") {
      const last = others.findLastIndex(tab => tab.groupId === groupId);
      if (last < 0) return;
      index = last + 1;
    } else {
      index = source.pinned
        ? others.filter(tab => tab.pinned).length
        : others.length;
    }
    if (moved.index !== index) await chrome.tabs.move(tabId, { index });
  });
}
