import { afterEach, beforeEach, expect, test, vi } from "vitest";

const { saveTabs, synchronizeLibrary } = vi.hoisted(() => ({
  saveTabs: vi.fn().mockResolvedValue({ savedCount: 1 }),
  synchronizeLibrary: vi.fn(),
}));
vi.mock("./tab-capture", () => ({ saveTabs }));
vi.mock("@/domain/server/sync", () => ({ synchronizeLibrary }));

beforeEach(() => {
  vi.resetModules();
  vi.clearAllMocks();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

const intentKey = "tabvault.popupSaveIntent";
const source = { id: 23, windowId: 7, url: "https://example.com" };
const fallback = { id: 42, windowId: 8, url: "https://example.org" };

async function loadCommands() {
  const addListener = vi.fn();
  const open = vi.fn().mockRejectedValue(new Error("Panel is unavailable"));
  const query = vi.fn().mockResolvedValue([fallback]);
  const stored = new Map<string, unknown>();
  const openPopup = vi.fn(async () => stored.get(intentKey));
  const set = vi.fn(async (values: Record<string, unknown>) => {
    for (const [key, value] of Object.entries(values)) stored.set(key, value);
  });
  vi.stubGlobal("chrome", {
    commands: { onCommand: { addListener } },
    sidePanel: { open },
    tabs: { query },
    action: { openPopup },
    storage: {
      session: {
        set,
        get: async (key: string) => ({ [key]: stored.get(key) }),
        remove: async (key: string) => stored.delete(key),
      },
    },
  });
  await import("./commands");
  const [handler] = addListener.mock.calls[0];
  return { handler, open, query, openPopup, set, stored };
}

test("the active-tab command uses automatic placement without a workspace listener", async () => {
  const { handler, open, openPopup } = await loadCommands();
  await handler("save-current-tab", source);
  expect(synchronizeLibrary).toHaveBeenCalledTimes(1);
  expect(open).toHaveBeenCalledWith({ windowId: 7 });
  expect(saveTabs).toHaveBeenCalledWith({
    tabs: [source],
    destination: { kind: "auto" },
    closeAfterSave: false,
  });

  expect(openPopup).not.toHaveBeenCalled();
});

test("sets the original active source before opening the toolbar popup", async () => {
  const { handler, query, openPopup, set } = await loadCommands();
  await handler("open-save-workflow", source);

  expect(query).not.toHaveBeenCalled();
  expect(openPopup).toHaveBeenCalledWith({ windowId: source.windowId });
  expect(set.mock.invocationCallOrder[0]).toBeLessThan(
    openPopup.mock.invocationCallOrder[0]
  );
  const intent = await openPopup.mock.results[0].value;
  expect(intent).toEqual({ tabId: source.id, expiresAt: expect.any(Number) });
  expect(intent.expiresAt).toBeGreaterThan(Date.now());
  expect(saveTabs).not.toHaveBeenCalled();
});

test("uses the last focused active tab if Chrome omitted the source", async () => {
  const { handler, query, openPopup, stored } = await loadCommands();
  await handler("open-save-workflow");

  expect(query).toHaveBeenCalledWith({ active: true, lastFocusedWindow: true });
  expect(openPopup).toHaveBeenCalledWith({ windowId: fallback.windowId });
  expect(stored.get(intentKey)).toMatchObject({ tabId: fallback.id });
});

test("clears the intent if Chrome rejects opening the popup", async () => {
  const { handler, openPopup, stored } = await loadCommands();
  openPopup.mockRejectedValue(new Error("Popup is unavailable"));
  await handler("open-save-workflow", source);
  expect(stored.has(intentKey)).toBe(false);
  expect(saveTabs).not.toHaveBeenCalled();
});

test("an older failed open leaves a newer intent intact", async () => {
  const { handler, openPopup, stored } = await loadCommands();
  openPopup.mockImplementationOnce(async () => {
    await handler("open-save-workflow", fallback);
    throw new Error("First popup could not open");
  });
  await handler("open-save-workflow", source);
  expect(stored.get(intentKey)).toMatchObject({ tabId: fallback.id });
});
