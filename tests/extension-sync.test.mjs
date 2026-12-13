import assert from "node:assert/strict";
import test from "node:test";

function chromeHarness({ failVaultWrite = false } = {}) {
  const storage = { "tabvault-storage-mode": "backend" };
  const session = {};
  const fetches = [];
  const closed = [];
  let messageListener;
  let vaultWrites = 0;

  const queues = new Map();
  Object.defineProperty(globalThis, "navigator", {
    configurable: true,
    value: {
      locks: {
        request: (key, work) => {
          const next = (queues.get(key) ?? Promise.resolve())
            .catch(() => {})
            .then(work);
          queues.set(key, next);
          return next;
        },
      },
    },
  });
  globalThis.dispatchEvent = () => true;
  globalThis.chrome = {
    alarms: {
      clear: async () => undefined,
      create: () => undefined,
      onAlarm: { addListener: () => undefined },
    },
    commands: { onCommand: { addListener: () => undefined } },
    notifications: { create: () => undefined },
    runtime: {
      onStartup: { addListener: () => undefined },
      onInstalled: { addListener: () => undefined },
      onMessage: {
        addListener: listener => {
          messageListener = listener;
        },
      },
      sendMessage: async () => undefined,
    },
    storage: {
      session: {
        get: async key => ({ [key]: globalThis.structuredClone(session[key]) }),
        set: async values =>
          Object.assign(session, globalThis.structuredClone(values)),
      },
      local: {
        get: async keys => {
          if (Array.isArray(keys))
            return Object.fromEntries(keys.map(key => [key, storage[key]]));
          return { [keys]: storage[keys] };
        },
        set: async values => {
          if ("tabvault-v3" in values) {
            vaultWrites += 1;
            if (failVaultWrite)
              throw new Error("simulated local write failure");
          }
          Object.assign(storage, values);
        },
      },
    },
    tabs: {
      create: async () => ({}),
      query: async () => [],
      remove: async id => closed.push(id),
    },
    windows: { get: async id => ({ id }) },
    sidePanel: { open: async () => undefined },
  };
  globalThis.fetch = async (url, options = {}) => {
    fetches.push({ url, options });
    if (!url.endsWith("/sync")) throw new Error("Unexpected endpoint");
    const { vaultToServerDocument } = await import(
      "../dist/public/library-sync.js"
    );
    return {
      ok: true,
      json: async () => ({
        generation: "server",
        document: vaultToServerDocument(storage["tabvault-v3"]),
        acknowledged: JSON.parse(options.body).changes.map(c => c.token),
        propertyTimes: {},
        tombstones: [],
      }),
    };
  };

  return {
    storage,
    fetches,
    closed,
    vaultWrites: () => vaultWrites,
    listener: () => messageListener,
  };
}

async function capture(listener, tabs) {
  globalThis.chrome.tabs.get = async id => tabs.find(tab => tab.id === id);
  return send(listener, { type: "TABVAULT_FAST_SAVE_AND_CLOSE", tabs });
}

async function send(listener, message) {
  return new Promise(resolve => {
    const keepChannelOpen = listener(message, {}, resolve);
    assert.equal(keepChannelOpen, true);
  });
}

test("background open requests create a collection group using successful tab IDs", async () => {
  const h = chromeHarness();
  const calls = [];
  globalThis.chrome.tabs.create = async ({ url }) => {
    if (url.endsWith("fail")) throw new Error("Navigation failed");
    return { id: 12 };
  };
  globalThis.chrome.tabs.group = async options => {
    calls.push(options);
    return 8;
  };
  globalThis.chrome.tabGroups = {
    update: async (id, options) => calls.push({ id, options }),
  };
  await import("../dist/public/background.js?open-group");
  const group = { title: "Reading", color: "purple" };
  const result = await new Promise(resolve => {
    h.listener()(
      {
        type: "TABVAULT_OPEN_TABS",
        urls: ["https://example.com", "https://example.com/fail"],
        group,
      },
      {},
      resolve
    );
  });
  assert.equal(result.openedCount, 1);
  assert.equal(result.requestedCount, 2);
  assert.deepEqual(calls, [{ tabIds: [12] }, { id: 8, options: group }]);
});

test("split capture commits once, records recent collections and leaves tabs open", async () => {
  const h = chromeHarness();
  h.storage["tabvault-storage-mode"] = "local";
  await import("../dist/public/background.js?split-capture");
  const tabs = [
    { id: 1, url: "https://example.com/one" },
    { id: 2, url: "https://example.com/two" },
    { id: 3, url: "chrome://settings" },
    { id: 1, url: "https://example.com/one" },
  ];
  const message = {
    type: "TABVAULT_SAVE_TABS",
    tabs,
    closeAfterSave: false,
    destination: {
      kind: "split",
      groups: [
        { name: "One", tabIds: [1], color: "red" },
        { name: "Two", tabIds: [2, 3] },
      ],
    },
  };
  const result = await send(h.listener(), message);
  assert.deepEqual(result, {
    success: true,
    savedCount: 2,
    skippedCount: 2,
    closedCount: 0,
  });
  assert.deepEqual(h.closed, []);
  assert.equal(h.vaultWrites(), 1);
  const { library, sync } = h.storage["tabvault-v3"];
  assert.deepEqual(
    library.vaultGroups.map(group => group.details.name),
    ["One", "Two"]
  );
  const [first, second] = library.vaultGroups.map(group => group.id);
  assert.deepEqual(h.storage["tabvault.recentCollections"], [first, second]);
  assert.equal(Object.keys(sync.pending).length, 4);
  const added = await send(h.listener(), {
    ...message,
    tabs: tabs.slice(0, 1),
    destination: { kind: "existing", groupId: second },
  });
  assert.equal(added.savedCount, 1);
  assert.deepEqual(h.storage["tabvault.recentCollections"], [second, first]);
});

test("split write failure never closes selected browser tabs", async () => {
  const h = chromeHarness({ failVaultWrite: true });
  await import("../dist/public/background.js?split-failure");
  const result = await send(h.listener(), {
    type: "TABVAULT_SAVE_TABS",
    tabs: [{ id: 1, url: "https://example.com" }],
    destination: { kind: "split", groups: [{ name: "Test", tabIds: [1] }] },
    closeAfterSave: true,
  });
  assert.equal(result.success, false);
  assert.match(result.error, /simulated local write failure/);
  assert.deepEqual(h.closed, []);
  assert.equal(h.storage["tabvault-v3"], undefined);
  assert.equal(h.storage["tabvault.recentCollections"], undefined);
});

test("undo storage quota failure saves the library and leaves every source open", async () => {
  const h = chromeHarness();
  h.storage["tabvault-storage-mode"] = "local";
  const tabs = [{ id: 1, url: "https://example.com/keep-open" }];
  globalThis.chrome.tabs.get = async () => tabs[0];
  globalThis.chrome.storage.session.set = async () => {
    throw new Error("QUOTA_BYTES quota exceeded");
  };
  await import("../dist/public/background.js?undo-quota");
  const result = await send(h.listener(), {
    type: "TABVAULT_SAVE_TABS",
    tabs,
    destination: { kind: "existing", groupId: null },
    closeAfterSave: true,
  });
  assert.deepEqual(h.closed, []);
  assert.equal(result.success, true);
  assert.equal(result.savedCount, 1);
  assert.equal(result.closedCount, 0);
  assert.match(result.warning, /left open.*undo/i);
  assert.equal(result.undoToken, undefined);
  assert.equal(
    h.storage["tabvault-v3"].library.tabs[0].content.url,
    tabs[0].url
  );
});

test("undo recovers confirmed removals when finalizing the reservation fails", async () => {
  const h = chromeHarness();
  h.storage["tabvault-storage-mode"] = "local";
  const tabs = [1, 2].map(id => ({
    id,
    url: `https://example.com/${id}`,
    windowId: 7,
    index: id - 1,
  }));
  globalThis.chrome.tabs.get = async id => tabs.find(tab => tab.id === id);
  const set = globalThis.chrome.storage.session.set;
  let writes = 0;
  globalThis.chrome.storage.session.set = async values => {
    if (++writes > 1) throw new Error("Cannot finalize undo");
    await set(values);
  };
  await import("../dist/public/background.js?undo-finalization");
  const latest = () => send(h.listener(), { type: "TABVAULT_GET_CLOSE_UNDO" });
  const duringRemoval = [];
  globalThis.chrome.tabs.remove = async id => {
    duringRemoval.push(await latest());
    if (id === 2) throw new Error("Cannot close");
    h.closed.push(id);
  };
  const result = await send(h.listener(), {
    type: "TABVAULT_SAVE_TABS",
    tabs,
    destination: { kind: "existing", groupId: null },
    closeAfterSave: true,
  });
  assert.deepEqual(duringRemoval, [null, null]);
  assert.deepEqual(h.closed, [1]);
  assert.equal(result.closedCount, 1);
  assert.ok(result.undoToken);
  assert.equal((await latest()).undoToken, result.undoToken);
  const created = [];
  globalThis.chrome.tabs.create = async options => {
    created.push(options.url);
    return {};
  };
  assert.deepEqual(
    await send(h.listener(), {
      type: "TABVAULT_UNDO_CLOSE",
      undoToken: result.undoToken,
    }),
    { success: true, restoredCount: 1 }
  );
  assert.deepEqual(created, [tabs[0].url]);
  assert.equal(await latest(), null);
});

test("undo restores only successful matching closes, ordered and pinned, across worker reload", async context => {
  const h = chromeHarness();
  h.storage["tabvault-storage-mode"] = "local";
  const clock = context.mock.method(Date, "now", () => 10_000);
  const tabs = [4, 3, 2, 1, 5].map(id => ({
    id,
    url: `https://example.com/${id}`,
    windowId: 7,
    index: id - 1,
    pinned: id === 1,
  }));
  let navigatedTabReads = 0;
  globalThis.chrome.tabs.get = async id => {
    const tab = tabs.find(tab => tab.id === id);
    if (id === 2) return { ...tab, pendingUrl: "https://example.org" };
    if (id === 5 && ++navigatedTabReads > 1)
      return { ...tab, url: "https://example.org" };
    return tab;
  };
  globalThis.chrome.tabs.remove = async id => {
    assert.equal(h.vaultWrites(), 1);
    if (id === 3) throw new Error("Cannot close");
    h.closed.push(id);
  };
  await import("../dist/public/background.js?guarded-close");
  const request = {
    type: "TABVAULT_SAVE_TABS",
    tabs,
    destination: { kind: "existing", groupId: null },
    closeAfterSave: true,
  };
  const result = await send(h.listener(), request);
  assert.equal(result.savedCount, 5);
  assert.deepEqual(h.closed, [4, 1]);
  assert.equal(result.closedCount, 2);
  assert.ok(result.undoToken);
  const created = [];
  globalThis.chrome.tabs.create = async options => {
    created.push(options);
    return {};
  };
  await import("../dist/public/background.js?restarted-undo");
  const undo = { type: "TABVAULT_UNDO_CLOSE", undoToken: result.undoToken };
  assert.deepEqual(await send(h.listener(), undo), {
    success: true,
    restoredCount: 2,
  });
  assert.deepEqual(created, [
    { windowId: 7, index: 0, url: tabs[3].url, pinned: true, active: false },
    { windowId: 7, index: 3, url: tabs[0].url, pinned: false, active: false },
  ]);
  assert.equal((await send(h.listener(), undo)).success, false);
  globalThis.chrome.tabs.remove = async () => undefined;
  const later = await send(h.listener(), {
    ...request,
    tabs: tabs.slice(0, 1),
  });
  assert.ok(later.undoToken);
  clock.mock.mockImplementation(() => 20_000);
  assert.equal(
    (await send(h.listener(), { ...undo, undoToken: later.undoToken })).success,
    false
  );
  assert.equal(created.length, 2);
});

test("capture commits one session and distinct URL occurrences before closing, then syncs once", async () => {
  const h = chromeHarness();
  await import("../dist/public/background.js?capture");
  const url = "https://Example.com/path?a=1#part";
  const result = await capture(h.listener(), [
    { id: 1, url, title: "One" },
    { id: 2, url, title: "Two" },
    { id: 3, url: "chrome://settings" },
  ]);
  assert.equal(result.savedCount, 2);
  assert.equal(result.closedCount, 2);
  assert.equal(result.skippedCount, 1);
  assert.deepEqual(h.closed, [1, 2]);
  const vault = h.storage["tabvault-v3"];
  assert.equal(vault.schemaVersion, 5);
  assert.deepEqual(vault.propertySchema, {});
  assert.equal(vault.library.vaultGroups.length, 1);
  assert.equal(vault.library.vaultGroups[0].details.category, "session");
  assert.equal(new Set(vault.library.tabs.map(t => t.id)).size, 2);
  assert.ok(vault.library.tabs.every(t => t.content.url === url));
  assert.deepEqual(vault.sync.pending, {});
  assert.equal(h.fetches.length, 1);
  assert.equal(JSON.parse(h.fetches[0].options.body).changes.length, 3);
});
test("failed local persistence leaves every source open", async () => {
  const h = chromeHarness({ failVaultWrite: true });
  await import("../dist/public/background.js?failed");
  const result = await capture(h.listener(), [
    { id: 1, url: "https://example.com" },
  ]);
  assert.match(result.error, /simulated local write failure/);
  assert.deepEqual(h.closed, []);
  assert.equal(h.fetches.length, 0);
});
test("offline capture remains durable and retryable", async () => {
  const h = chromeHarness();
  globalThis.fetch = async () => {
    throw new Error("offline");
  };
  await import("../dist/public/background.js?offline");
  const result = await capture(h.listener(), [
    { id: 1, url: "https://example.com" },
    { id: 2, url: "chrome://settings" },
  ]);
  assert.equal(result.savedCount, 1);
  assert.equal(result.skippedCount, 1);
  assert.equal(result.serverSynced, false);
  const vault = h.storage["tabvault-v3"];
  assert.deepEqual(vault.library.vaultGroups, []);
  assert.deepEqual(vault.library.tabs[0].placement, {
    groupId: null,
    position: 0,
  });
  assert.equal(Object.keys(vault.sync.pending).length, 1);
  assert.deepEqual(h.closed, [1]);
});
test("legacy storage is preserved and capture closes nothing", async () => {
  const h = chromeHarness();
  const legacy = { schemaVersion: 4, library: { tabs: [] } };
  h.storage["tabvault-v3"] = legacy;
  await import("../dist/public/background.js?legacy");
  const result = await capture(h.listener(), [
    { id: 1, url: "https://example.com" },
  ]);
  assert.match(result.error, /schema v5/);
  assert.deepEqual(h.storage["tabvault-v3"], legacy);
  assert.deepEqual(h.closed, []);
  assert.equal(h.vaultWrites(), 0);
});
