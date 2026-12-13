import { afterEach, expect, test, vi } from "vitest";
import {
  forgetLiveWindowName,
  renameLiveWindow,
  watchLiveTabs,
  type LiveTabsSnapshot,
} from "./live-tabs";

type StorageListener = Parameters<
  typeof chrome.storage.onChanged.addListener
>[0];

afterEach(() => vi.unstubAllGlobals());

function installBrowser() {
  const stored: Record<string, unknown> = {};
  const listeners = new Set<StorageListener>();
  const emit = (keys: string[], area = "session") => {
    const changes = Object.fromEntries(keys.map(key => [key, {}]));
    for (const listener of listeners) listener(changes, area);
  };
  const windows = [{ id: 7 }, { id: 8 }];
  const getWindow = vi.fn(async () => windows[0]);
  const query = vi.fn(async () => []);
  vi.stubGlobal("chrome", {
    storage: {
      onChanged: {
        addListener: (listener: StorageListener) => listeners.add(listener),
        removeListener: (listener: StorageListener) =>
          listeners.delete(listener),
      },
      session: {
        get: async (keys: string[]) =>
          Object.fromEntries(keys.map(key => [key, stored[key]])),
        set: async (values: Record<string, unknown>) => {
          Object.assign(stored, values);
          emit(Object.keys(values));
        },
        remove: async (key: string) => {
          delete stored[key];
          emit([key]);
        },
      },
    },
    tabs: { query },
    tabGroups: { query: async () => [] },
    windows: {
      get: getWindow,
      getAll: async () => windows,
      getCurrent: async () => windows[0],
    },
  });
  return { emit, getWindow, listeners, query, stored };
}

test("refreshes only for window name edits and reloads names after the popup remounts", async () => {
  const { emit, listeners, query } = installBrowser();
  const snapshots = vi.fn<(snapshot: LiveTabsSnapshot) => void>();
  const onError = vi.fn();
  const stop = watchLiveTabs(snapshots, onError);
  await vi.waitFor(() => expect(snapshots).toHaveBeenCalledTimes(1));
  emit(["tabvault.unrelatedSessionRecord"]);
  emit(["tabvault.openWindowName.7"], "local");
  await Promise.resolve();
  expect(query).toHaveBeenCalledTimes(1);

  await renameLiveWindow(7, "  Research  ");
  await vi.waitFor(() =>
    expect(snapshots.mock.lastCall?.[0].windowNames).toEqual(
      new Map([[7, "Research"]])
    )
  );
  stop();
  expect(listeners.size).toBe(0);
  snapshots.mockClear();

  const stopRemounted = watchLiveTabs(snapshots, onError);
  await vi.waitFor(() =>
    expect(snapshots.mock.lastCall?.[0].windowNames).toEqual(
      new Map([[7, "Research"]])
    )
  );
  await renameLiveWindow(7, "   ");
  await vi.waitFor(() =>
    expect(snapshots.mock.lastCall?.[0].windowNames.size).toBe(0)
  );
  stopRemounted();
  expect(onError).not.toHaveBeenCalled();
});

test("cleans up closed windows and names written after their window closes", async () => {
  const { getWindow, stored } = installBrowser();
  await renameLiveWindow(7, "Research");
  await forgetLiveWindowName(7);
  expect(stored).toEqual({});

  getWindow.mockRejectedValueOnce(new Error("No window with id: 7"));
  await expect(renameLiveWindow(7, "Closed")).rejects.toThrow(
    "No window with id: 7"
  );
  expect(stored).toEqual({});
});
