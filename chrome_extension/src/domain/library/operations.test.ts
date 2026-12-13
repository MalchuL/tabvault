import { expect, it } from "vitest";
import { emptyBrowserVault } from "./codec";
import { captureTabs, recordChanges } from "./operations";

it("prepends single captures to Unassigned without changing existing collections", () => {
  const session = captureTabs(emptyBrowserVault(), [
    { url: "https://example.com/a" },
    { url: "https://example.com/b" },
  ]);
  const first = captureTabs(session, [{ url: "https://example.com" }]);
  const next = captureTabs(first, [{ url: "https://example.com" }]);

  expect(next.library.vaultGroups).toBe(session.library.vaultGroups);
  expect(next.library.tabs.slice(2)).toEqual(session.library.tabs);
  expect(next.library.tabs.slice(0, 2).map(tab => tab.placement)).toEqual([
    { groupId: null, position: 0 },
    { groupId: null, position: 1 },
  ]);
  expect(new Set(next.library.tabs.map(tab => tab.id)).size).toBe(4);
  expect(first.library.tabs[0].placement.position).toBe(0);
});

it("keeps multi-tab captures in a new session and empty captures unchanged", () => {
  const initial = captureTabs(emptyBrowserVault(), [
    { url: "https://example.com/single" },
  ]);
  const next = captureTabs(initial, [
    { url: "https://example.com/a" },
    { url: "https://example.com/b" },
  ]);
  expect(next.library.vaultGroups).toHaveLength(1);
  const group = next.library.vaultGroups[0];
  expect(group.details.category).toBe("session");
  expect(next.library.tabs.slice(0, 2).map(tab => tab.placement)).toEqual([
    { groupId: group.id, position: 0 },
    { groupId: group.id, position: 1 },
  ]);
  expect(next.library.tabs[2]).toEqual(initial.library.tabs[0]);
  expect(captureTabs(next, [])).toBe(next);
});

it("honors explicit Unassigned and session destinations for one tab", () => {
  const source = [{ url: "https://example.com" }];
  const first = captureTabs(emptyBrowserVault(), source);
  const appended = captureTabs(first, source, {
    kind: "existing",
    groupId: null,
  });
  expect(appended.library.tabs[0].placement).toEqual({
    groupId: null,
    position: 1,
  });
  expect(appended.library.tabs[1]).toBe(first.library.tabs[0]);

  const session = captureTabs(appended, source, {
    kind: "session",
    name: "Work",
  });
  const [group] = session.library.vaultGroups;
  expect(group.details).toMatchObject({ category: "session", name: "Work" });
  expect(session.library.tabs[0].placement).toEqual({
    groupId: group.id,
    position: 0,
  });
  expect(session.library.tabs.slice(1)).toEqual(appended.library.tabs);
});

it("appending captures changes only the new occurrences", () => {
  const url = "https://example.com";
  const before = captureTabs(emptyBrowserVault(), [{ id: 1, url }], {
    kind: "new",
    name: "Reading",
    color: "red",
  });
  const group = before.library.vaultGroups[0];
  before.library.tabs[0].placement.position = 5;

  const after = recordChanges(
    before,
    captureTabs(before, [{ url }, { url }], {
      kind: "existing",
      groupId: group.id,
    })
  );
  expect(after.library.vaultGroups).toEqual([group]);
  expect(group.details).toMatchObject({
    category: "manual",
    accent: "red",
  });
  expect(
    after.library.tabs.map(tab => tab.placement.position).sort((a, b) => a - b)
  ).toEqual([5, 6, 7]);
  const changes = Object.values(after.sync.pending);
  expect(changes).toHaveLength(2);
  expect(changes.every(change => change.kind === "tab")).toBe(true);
});

it("a split must assign each captured tab exactly once", () => {
  const vault = emptyBrowserVault();
  const sources = [{ id: 1, url: "https://example.com" }];
  expect(() =>
    captureTabs(vault, sources, {
      kind: "split",
      groups: [{ name: "Reading", tabIds: [] }],
    })
  ).toThrow("Split must include every capturable tab");
  expect(() =>
    captureTabs(vault, sources, {
      kind: "split",
      groups: [
        { name: "Reading", tabIds: [1] },
        { name: "Work", tabIds: [1] },
      ],
    })
  ).toThrow("Invalid split tab assignment");
});
