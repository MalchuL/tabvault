import { expect, test } from "vitest";
import { emptyBrowserVault } from "./codec";
import { captureTabs, recordChanges } from "./operations";

test("appending captures changes only the new occurrences", () => {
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

test("a split must assign each captured tab exactly once", () => {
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
