import { afterEach, expect, test, vi } from "vitest";

const { saveTabs, readBrowserVault } = vi.hoisted(() => ({
  saveTabs: vi.fn().mockResolvedValue({ savedCount: 0 }),
  readBrowserVault: vi.fn().mockResolvedValue({
    library: {
      vaultGroups: [
        {
          id: "reading",
          details: { name: "Reading" },
          placement: { position: 0 },
        },
      ],
    },
  }),
}));
vi.mock("./tab-capture", () => ({ saveTabs }));
vi.mock("@/domain/server/browserStorage", () => ({ readBrowserVault }));

afterEach(() => {
  vi.unstubAllGlobals();
});

test("page menu renders only after opt-in and appends without closing", async () => {
  const request = vi.fn().mockResolvedValue(false);
  const added = vi.fn();
  const onClick = vi.fn();
  const create = vi.fn();
  vi.stubGlobal("chrome", {
    permissions: {
      contains: request,
      onAdded: { addListener: added },
      onRemoved: { addListener: vi.fn() },
    },
    storage: { onChanged: { addListener: vi.fn() } },
    contextMenus: {
      removeAll: vi.fn(),
      create,
      onClicked: {
        hasListener: () => !!onClick.mock.calls.length,
        addListener: onClick,
      },
    },
  });
  await import("./page-context-menu");
  expect(create).not.toHaveBeenCalled();

  request.mockResolvedValue(true);
  added.mock.calls[0][0]({ permissions: ["contextMenus"] });
  await vi.waitFor(() => {
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({
        title: "Reading",
        parentId: "tabvault-save-to",
      })
    );
  });

  const tab = { id: 8, url: "https://example.com/reading" };
  onClick.mock.calls[0][0](
    { menuItemId: "tabvault-save-to:group:reading" },
    tab
  );
  expect(saveTabs).toHaveBeenCalledWith({
    tabs: [tab],
    destination: { kind: "existing", groupId: "reading" },
    closeAfterSave: false,
  });
});
