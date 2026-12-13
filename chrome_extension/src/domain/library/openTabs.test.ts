import { describe, expect, it } from "vitest";
import type { LiveTabsSnapshot } from "@/extension/live-tabs";
import {
  discardableOpenTabs,
  duplicateTabIds,
  openTabRange,
  openTabSearch,
  openTabsRows,
  recentTabIds,
  type OpenTab,
} from "./openTabs";

const snapshot: LiveTabsSnapshot = {
  currentWindowId: 2,
  windowNames: new Map(),
  windows: [{ id: 1 }, { id: 2 }] as chrome.windows.Window[],
  groups: [
    { id: 7, windowId: 2, title: "Work", color: "blue", collapsed: false },
    { id: 8, windowId: 1, title: "Ideas", color: "yellow", collapsed: false },
  ],
  tabs: [
    { id: 1, windowId: 1, groupId: 8, index: 0, url: "chrome://settings" },
    { id: 2, windowId: 2, groupId: 7, index: 1, title: "Roadmap" },
    { id: 3, windowId: 2, groupId: 7, index: 0, url: "https://EXAMPLE.com" },
    { id: 4, windowId: 2, groupId: -1, index: 2, title: "Personal roadmap" },
  ] as chrome.tabs.Tab[],
};

describe("open tabs", () => {
  it("keeps custom titles tied to window IDs as the current window changes", () => {
    const named = { ...snapshot, windowNames: new Map([[2, "Research"]]) };
    const [current] = openTabsRows(named, "");
    expect(current).toMatchObject({
      title: "Research",
      name: { current: true, fallback: "[Unnamed window 2]" },
    });
    const headings = openTabsRows({ ...named, currentWindowId: 1 }, "").filter(
      row => row.kind === "window"
    );
    expect(headings).toMatchObject([
      { title: "[Unnamed window 1]", name: { current: true } },
      {
        title: "Research",
        name: { current: false, fallback: "[Unnamed window 2]" },
      },
    ]);
  });

  it("uses the current window first and preserves browser tab order inside it", () => {
    const rows = openTabsRows(snapshot, "");
    expect(rows.map(row => row.key)).toEqual([
      "window-2",
      "group-7",
      "tab-3",
      "tab-2",
      "tab-4",
      "window-1",
      "group-8",
      "tab-1",
    ]);
  });

  it("keeps all windows and tab order while identifying matches across groups", () => {
    const rows = openTabsRows(snapshot, " ExAmPlE ");
    expect(rows.map(row => row.key)).toEqual(
      openTabsRows(snapshot, "").map(row => row.key)
    );
    expect(
      rows.flatMap(row => (row.kind === "tab" ? [row.matchesSearch] : []))
    ).toEqual([true, false, false, false]);
    expect(
      openTabsRows(snapshot, " ").every(
        row => row.kind !== "tab" || row.matchesSearch
      )
    ).toBe(true);
  });

  it("shows only matching rows and their headings when opted in, preserving header action scopes", () => {
    const rows = openTabsRows(snapshot, " ExAmPlE ", true);
    expect(rows.map(row => row.key)).toEqual(["window-2", "group-7", "tab-3"]);
    expect(rows[0]).toMatchObject({ tabs: [{ id: 3 }, { id: 2 }, { id: 4 }] });
    expect(rows[1]).toMatchObject({ tabs: [{ id: 3 }, { id: 2 }] });
    expect(
      openTabsRows(snapshot, "personal", true).map(row => row.key)
    ).toEqual(["window-2", "tab-4"]);
    expect(openTabsRows(snapshot, "no matches", true)).toEqual([]);
    expect(openTabsRows(snapshot, "", true)).toEqual(
      openTabsRows(snapshot, "")
    );
  });

  it("selects visible tabs in either direction and ignores header rows", () => {
    const rows = openTabsRows(snapshot, "");
    expect(openTabRange(rows, 1, 2)).toEqual([2, 4, 1]);
    expect(openTabRange(rows, 2, 1)).toEqual([2, 4, 1]);
    expect(openTabRange(openTabsRows(snapshot, "roadmap", true), 3, 4)).toEqual(
      [4]
    );
  });

  it("searches URL paths and marks regex punctuation literally and case-insensitively", () => {
    const url = "https://example.com/items/[abc]+?<script>";
    const tabs = snapshot.tabs.map(tab =>
      tab.id === 3 ? { ...tab, url } : tab
    );
    expect(
      openTabsRows({ ...snapshot, tabs }, " [ABC]+? ", true).map(row => row.key)
    ).toEqual(["window-2", "group-7", "tab-3"]);
    const search = openTabSearch("[ABC]+?");
    expect(url.split(search)).toEqual([
      "https://example.com/items/",
      "[abc]+?",
      "<script>",
    ]);
    expect(openTabSearch(" ")).toBeUndefined();
  });

  it("selects only extra exact-URL copies and keeps the last-used tab", () => {
    const tabs = [
      { id: 1, url: "https://a.test/", lastAccessed: 10 },
      { id: 2, url: "https://a.test/", lastAccessed: 30 },
      { id: 3, url: "https://a.test/", lastAccessed: 20 },
      { id: 4, url: "https://a.test/#other", lastAccessed: 40 },
      { id: 5 },
      { id: 6 },
      { id: 7, url: "https://a.test/", lastAccessed: 30 },
    ] as OpenTab[];
    expect(duplicateTabIds(tabs)).toEqual([1, 3, 7]);
    expect(tabs.map(tab => tab.id)).toEqual([1, 2, 3, 4, 5, 6, 7]);
  });

  it("selects recent tabs at the cutoff and excludes missing access times", () => {
    const now = 1_000_000;
    const tabs = [
      { id: 1, lastAccessed: now - 900_001 },
      { id: 2, lastAccessed: now - 900_000 },
      { id: 3, lastAccessed: now },
      { id: 4 },
      { id: 5, lastAccessed: now + 1 },
    ] as OpenTab[];
    expect(recentTabIds(tabs, now)).toEqual([2, 3]);
  });

  it("only discards inactive loaded tabs", () => {
    const tabs = [
      { id: 1, active: true, discarded: false },
      { id: 2, active: false, discarded: true },
      { id: 3, active: false, discarded: false },
    ] as OpenTab[];
    expect(discardableOpenTabs(tabs).map(tab => tab.id)).toEqual([3]);
  });
});
