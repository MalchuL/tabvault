/** Library commands shared by browser capture, editing, and synchronization. */
import { domainFromUrl, toServerDocument, fromServerDocument } from "./codec";
import { patchTab } from "./patch";
import { ensureClientProperty } from "./properties";
import { isCollectionColor } from "./collectionColor";
import { createSessionGroup } from "./session";
import type {
  PersistedVault,
  PendingChange,
  ResourceKind,
  TabPatch,
  VaultTab,
} from "./types";

/** Key a pending resource consistently. @param {ResourceKind} kind - Resource kind. @param {string} id - Identity. @returns {string} Stable storage key. */
export function resourceKey(kind: ResourceKind, id: string) {
  return JSON.stringify([kind, kind === "tag" ? id.toLowerCase() : id]);
}
/** Project library records to portable resource values. @param {PersistedVault} vault - Current library. @returns {Map<string, PendingChange>} Resource map without mutation tokens. */
export function resourceRecords(
  vault: PersistedVault
): Map<string, PendingChange> {
  const result = new Map<string, PendingChange>();
  const document = toServerDocument(vault);
  for (const [kind, records] of [
    ["tab", document.library.tabs],
    ["group", document.library.groups],
    ["tag", document.library.tags],
  ] as const) {
    for (const data of records) {
      const id = "id" in data ? data.id : data.name;
      const updatedAt =
        "timestamps" in data ? data.timestamps.updatedAt : data.updatedAt;
      result.set(resourceKey(kind, id), {
        kind,
        id,
        token: "",
        updatedAt,
        data,
      });
    }
  }
  for (const [id, data] of Object.entries(vault.propertySchema))
    result.set(resourceKey("property", id), {
      kind: "property",
      id,
      token: "",
      updatedAt: vault.sync.propertyTimes[id] ?? "1970-01-01T00:00:00.000Z",
      data,
    });
  return result;
}
/** Apply portable changes while retaining local presentation state. @param {PersistedVault} vault - Base library. @param {PendingChange[]} changes - Resource replacements/deletions. @returns {PersistedVault} Updated library. */
export function overlayChanges(
  vault: PersistedVault,
  changes: PendingChange[]
): PersistedVault {
  const document = structuredClone(toServerDocument(vault));
  const propertyTimes = { ...vault.sync.propertyTimes };
  for (const change of changes) {
    if (change.kind === "property") {
      if (change.data === null) {
        delete document.propertySchema[change.id];
        delete propertyTimes[change.id];
      } else {
        document.propertySchema[change.id] =
          change.data as PersistedVault["propertySchema"][string];
        propertyTimes[change.id] = change.updatedAt;
      }
      continue;
    }
    const key =
      change.kind === "tab"
        ? "tabs"
        : change.kind === "group"
          ? "groups"
          : "tags";
    const records = document.library[key] as Array<Record<string, unknown>>;
    const index = records.findIndex(
      r =>
        resourceKey(change.kind, String(r.id ?? r.name)) ===
        resourceKey(change.kind, change.id)
    );
    if (index >= 0) records.splice(index, 1);
    if (change.data !== null) records.push(change.data);
  }
  const groupIds = new Set(document.library.groups.map(g => g.id));
  for (const tab of document.library.tabs) {
    if (
      tab.placement.groupId !== null &&
      !groupIds.has(tab.placement.groupId)
    ) {
      tab.placement.groupId = null;
      tab.lifecycle = {
        ...tab.lifecycle,
        archived: true,
        archivedAt: tab.lifecycle.archivedAt ?? tab.timestamps.updatedAt,
      };
    }
  }
  return fromServerDocument(document, {
    ...vault,
    sync: { ...vault.sync, propertyTimes },
  });
}
/** Record changed resources atomically with their effective values. @param {PersistedVault} before - Persisted starting point. @param {PersistedVault} after - Intended library mutation. @returns {PersistedVault} Updated records with durable tokens and timestamps. */
export function recordChanges(
  before: PersistedVault,
  after: PersistedVault
): PersistedVault {
  const known = new Set(after.library.tags.map(t => t.name.toLowerCase()));
  const missing = after.library.tabs
    .flatMap(t => t.annotations.tags)
    .filter(name => {
      const key = name.toLowerCase();
      if (known.has(key)) return false;
      known.add(key);
      return true;
    });
  const now = new Date().toISOString();
  if (missing.length)
    after = {
      ...after,
      library: {
        ...after.library,
        tags: [
          ...after.library.tags,
          ...missing.map(name => ({
            name,
            description: "",
            createdAt: now,
            updatedAt: now,
          })),
        ],
      },
    };
  const old = resourceRecords(before),
    next = resourceRecords(after);
  const pending = { ...before.sync.pending };
  const changes: PendingChange[] = [];
  for (const key of new Set([...old.keys(), ...next.keys()])) {
    const prior = old.get(key),
      value = next.get(key);
    if (JSON.stringify(prior?.data) === JSON.stringify(value?.data)) continue;
    const source = value ?? prior!;
    const updatedAt = new Date(
      Math.max(Date.now(), Date.parse(prior?.updatedAt ?? "1970-01-01") + 1)
    ).toISOString();
    const data = value ? structuredClone(value.data) : null;
    if (data && source.kind !== "property") {
      if (source.kind === "tag") data.updatedAt = updatedAt;
      else data.timestamps = { ...(data.timestamps as object), updatedAt };
    }
    const change = { ...source, updatedAt, data, token: crypto.randomUUID() };
    pending[key] = change;
    changes.push(change);
  }
  return overlayChanges(
    { ...after, sync: { ...before.sync, pending } },
    changes
  );
}
/** Update one saved occurrence and enforce lifecycle invariants. @param {PersistedVault} vault - Library. @param {string} id - Tab identity. @param {TabPatch} patch - Explicit updates. @returns {PersistedVault} Mutated library. */
export function updateTab(
  vault: PersistedVault,
  id: string,
  patch: TabPatch
): PersistedVault {
  return {
    ...vault,
    library: {
      ...vault.library,
      tabs: vault.library.tabs.map(tab => {
        if (tab.id !== id) return tab;
        const next = patchTab(tab, patch);
        if (next.lifecycle.archived) {
          next.placement.groupId = null;
          next.lifecycle.archivedAt ??= new Date().toISOString();
        } else next.lifecycle.archivedAt = null;
        return next;
      }),
    },
  };
}
/** Permanently delete only archived occurrences. @param {PersistedVault} vault - Library. @param {string} id - Tab identity. @returns {PersistedVault} Updated library. @throws {Error} Active record cannot be deleted permanently. */
export function deleteTab(vault: PersistedVault, id: string): PersistedVault {
  const tab = vault.library.tabs.find(t => t.id === id);
  if (tab && !tab.lifecycle.archived)
    throw new Error("Archive the tab before permanently deleting it");
  return {
    ...vault,
    library: {
      ...vault.library,
      tabs: vault.library.tabs.filter(t => t.id !== id),
    },
  };
}
/** Archive member tabs before deleting their group. @param {PersistedVault} vault - Library. @param {string} id - Group identity. @returns {PersistedVault} Atomic group removal. */
export function deleteGroup(vault: PersistedVault, id: string): PersistedVault {
  const now = new Date().toISOString();
  return {
    ...vault,
    library: {
      ...vault.library,
      vaultGroups: vault.library.vaultGroups.filter(g => g.id !== id),
      tabs: vault.library.tabs.map(t =>
        t.placement.groupId === id
          ? patchTab(t, {
              placement: { groupId: null },
              lifecycle: { archived: true, archivedAt: now },
            })
          : t
      ),
    },
  };
}
/**
 * Switch one collection between manual and session without changing its color or tabs.
 * Custom categories and unknown identities remain unchanged. The caller commits
 * the returned vault to persist and synchronize the category change.
 * @param {PersistedVault} vault - Latest library state.
 * @param {string} id - Identity of the collection to switch.
 * @returns {PersistedVault} Library with only the selected collection's category changed.
 */
export function toggleCollectionCategory(
  vault: PersistedVault,
  id: string
): PersistedVault {
  return {
    ...vault,
    library: {
      ...vault.library,
      vaultGroups: vault.library.vaultGroups.map(group =>
        group.id === id &&
        ["manual", "session"].includes(group.details.category)
          ? {
              ...group,
              details: {
                ...group.details,
                category:
                  group.details.category === "manual" ? "session" : "manual",
              },
            }
          : group
      ),
    },
  };
}

/** Set a compatible reading-status convention only when requested. @param {PersistedVault} vault - Library. @param {string} id - Tab identity. @param {boolean} viewed - Explicit status. @returns {PersistedVault} Definition and override committed together. */
export function setViewed(
  vault: PersistedVault,
  id: string,
  viewed: boolean
): PersistedVault {
  const next = ensureClientProperty(vault, "viewed");
  const tab = next.library.tabs.find(t => t.id === id);
  return tab
    ? updateTab(next, id, {
        annotations: {
          customProperties: { ...tab.annotations.customProperties, viewed },
        },
      })
    : vault;
}

type CaptureSource = { url: string; title?: string; id?: number };
type CollectionDetails = { name: string; color?: string };
type SplitCollection = CollectionDetails & { tabIds: number[] };
type CaptureOrder = "append" | "prepend";

export type CaptureDestination =
  | { kind: "auto" }
  | { kind: "session"; name?: string }
  | ({ kind: "new" } & CollectionDetails)
  | { kind: "existing"; groupId: string | null; order?: CaptureOrder }
  | { kind: "split"; groups: SplitCollection[] };

/** Older workers recognize the explicit Unassigned ID and ignore the optional order. */
export const UNASSIGNED_QUICK_SAVE = {
  kind: "existing",
  groupId: null,
  order: "prepend",
} as const satisfies CaptureDestination;

/**
 * Insert new occurrences at either end of the selected collection.
 * Repeated URLs remain distinct and archived tabs do not affect active order.
 * @param {PersistedVault} vault - Current library.
 * @param {CaptureSource[]} sources - Capturable pages in selection order.
 * @param {string | null} groupId - Target collection, or null for Unassigned.
 * @param {"append" | "prepend"} order - Append by default, or shift active neighbors for a quick save.
 * @returns {PersistedVault} Library with the new occurrences in selection order.
 * @throws {Error} Target collection is missing.
 */
export function addTabsToGroup(
  vault: PersistedVault,
  sources: CaptureSource[],
  groupId: string | null,
  order: CaptureOrder = "append"
): PersistedVault {
  if (
    groupId !== null &&
    !vault.library.vaultGroups.some(group => group.id === groupId)
  )
    throw new Error("Unknown destination");
  const now = new Date().toISOString();
  let start = 0;
  const existing = vault.library.tabs.map(tab => {
    if (tab.lifecycle.archived || tab.placement.groupId !== groupId) return tab;
    if (order === "prepend")
      return {
        ...tab,
        placement: {
          groupId,
          position: tab.placement.position + sources.length,
        },
      };
    start = Math.max(start, tab.placement.position + 1);
    return tab;
  });
  const tabs: VaultTab[] = sources.map((source, offset) => ({
    id: crypto.randomUUID(),
    content: {
      url: source.url,
      title: source.title?.trim() || domainFromUrl(source.url),
      domain: domainFromUrl(source.url),
      color: "#6b8c7e",
      icon: "T",
    },
    annotations: { customProperties: {}, tags: [] },
    placement: { groupId, position: start + offset },
    timestamps: { createdAt: now, updatedAt: now },
    lifecycle: { archived: false, archivedAt: null, hiddenUntil: null },
  }));
  return {
    ...vault,
    library: { ...vault.library, tabs: [...tabs, ...existing] },
  };
}

/**
 * Resolve a split into disjoint batches in collection order.
 * Tab ids for unsupported pages may occur in the plan but produce no records.
 * @param {CaptureSource[]} sources - Capturable pages in selection order.
 * @param {SplitCollection[]} groups - Collection definitions and tab membership.
 * @returns {{details: CollectionDetails; sources: CaptureSource[]}[]} Nonempty batches.
 * @throws {Error} The plan assigns a tab twice or omits a capturable page.
 */
function splitCapture(sources: CaptureSource[], groups: SplitCollection[]) {
  const claimed = new Set<number>();
  const batches = groups.map(details => {
    const ids = new Set<number>();
    for (const id of details.tabIds) {
      if (!Number.isInteger(id) || id < 0 || claimed.has(id))
        throw new Error("Invalid split tab assignment");
      ids.add(id);
      claimed.add(id);
    }
    return {
      details,
      sources: sources.filter(
        source => source.id !== undefined && ids.has(source.id)
      ),
    };
  });
  if (
    sources.some(source => source.id === undefined || !claimed.has(source.id))
  )
    throw new Error("Split must include every capturable tab");
  return batches.filter(batch => batch.sources.length);
}

/**
 * Build a complete capture before the caller writes it as a single transaction.
 * Automatic captures put one eligible tab first in Unassigned and multiple
 * tabs in a new session. Explicit destinations apply even to a single tab.
 * @param {PersistedVault} vault - Current library.
 * @param {CaptureSource[]} sources - Capturable pages in selection order.
 * @param {CaptureDestination} destination - Collection or split plan.
 * @returns {PersistedVault} All created collections and occurrences.
 * @throws {Error} Destination, collection metadata, or split membership is invalid.
 */
export function captureTabs(
  vault: PersistedVault,
  sources: CaptureSource[],
  destination: CaptureDestination = { kind: "auto" }
): PersistedVault {
  if (!sources.length) return vault;
  if (destination.kind === "auto" && sources.length === 1)
    destination = UNASSIGNED_QUICK_SAVE;
  if (destination.kind === "existing")
    return addTabsToGroup(
      vault,
      sources,
      destination.groupId,
      destination.order
    );
  let batches: { details?: CollectionDetails; sources: CaptureSource[] }[];
  switch (destination.kind) {
    case "auto":
    case "session":
      batches = [{ sources }];
      break;
    case "new":
      batches = [{ details: destination, sources }];
      break;
    case "split":
      batches = splitCapture(sources, destination.groups);
      break;
    default:
      throw new Error("Invalid capture destination");
  }
  const groups = batches.map(({ details }, position) => {
    const group = createSessionGroup();
    if (destination.kind === "session")
      group.details.name = destination.name?.trim() || group.details.name;
    if (details) {
      const name = details.name.trim();
      if (!name) throw new Error("Enter a collection name");
      if (!isCollectionColor(details.color))
        throw new Error("Color is incorrect");
      group.details = {
        name,
        description: "",
        category: "manual",
        ...(details.color === undefined ? {} : { accent: details.color }),
      };
    }
    group.placement.position = position;
    return group;
  });
  const next = {
    ...vault,
    library: {
      ...vault.library,
      vaultGroups: [
        ...groups,
        ...vault.library.vaultGroups.map(group => ({
          ...group,
          placement: { position: group.placement.position + groups.length },
        })),
      ],
    },
  };
  return batches.reduce(
    (result, batch, index) =>
      addTabsToGroup(result, batch.sources, groups[index].id),
    next
  );
}
/** Move and order one tab while preserving hidden/unrendered neighbors. @param {PersistedVault} vault - Library. @param {string} id - Moving tab. @param {string | null} groupId - Destination. @param {string | undefined} beforeId - Destination anchor, absent to append. @returns {PersistedVault} Atomic placement update. */
export function moveTab(
  vault: PersistedVault,
  id: string,
  groupId: string | null,
  beforeId?: string
): PersistedVault {
  const moved = vault.library.tabs.find(t => t.id === id);
  if (!moved || moved.lifecycle.archived) return vault;
  if (
    groupId !== null &&
    !vault.library.vaultGroups.some(g => g.id === groupId)
  )
    throw new Error("Unknown destination");
  const ordered = vault.library.tabs
    .filter(
      t =>
        !t.lifecycle.archived && t.placement.groupId === groupId && t.id !== id
    )
    .sort(
      (a, b) =>
        a.placement.position - b.placement.position || a.id.localeCompare(b.id)
    );
  const at = ordered.findIndex(t => t.id === beforeId);
  ordered.splice(at < 0 ? ordered.length : at, 0, moved);
  const positions = new Map(ordered.map((t, i) => [t.id, i]));
  return {
    ...vault,
    library: {
      ...vault.library,
      tabs: vault.library.tabs.map(t =>
        positions.has(t.id)
          ? { ...t, placement: { groupId, position: positions.get(t.id)! } }
          : t
      ),
    },
  };
}
/** Rename one collection while retaining its category, other metadata, and tab membership. @param {PersistedVault} vault - Current library. @param {string} id - Collection identity. @param {string} name - New name, trimmed before storage. @returns {PersistedVault} Library with the renamed collection. @throws {Error} Name is empty or whitespace-only. */
export function renameGroup(
  vault: PersistedVault,
  id: string,
  name: string
): PersistedVault {
  const trimmed = name.trim();
  if (!trimmed) throw new Error("Enter a collection name");
  return {
    ...vault,
    library: {
      ...vault.library,
      vaultGroups: vault.library.vaultGroups.map(group =>
        group.id === id
          ? { ...group, details: { ...group.details, name: trimmed } }
          : group
      ),
    },
  };
}

/** Add, rename, or remove a tag and update every occurrence atomically. @param {PersistedVault} vault - Library. @param {string} name - Existing or new name. @param {{name?:string;description?:string}|null} value - New metadata, or confirmed detachment/deletion. @returns {PersistedVault} Catalog and links changed together. */
export function changeTag(
  vault: PersistedVault,
  name: string,
  value: { name?: string; description?: string } | null
): PersistedVault {
  const normalized = name.trim();
  if (!normalized) throw new Error("Enter a tag name");
  const old = vault.library.tags.find(
    t => t.name.toLowerCase() === normalized.toLowerCase()
  );
  const nextName = value?.name?.trim() ?? old?.name ?? normalized;
  if (value && !nextName) throw new Error("Enter a tag name");
  const now = new Date().toISOString();
  const others = vault.library.tags.filter(
    t => t.name.toLowerCase() !== normalized.toLowerCase()
  );
  const existing = others.find(
    t => t.name.toLowerCase() === nextName.toLowerCase()
  );
  if (value && existing) throw new Error("A tag with that name already exists");
  return {
    ...vault,
    library: {
      ...vault.library,
      tags: value
        ? [
            ...others,
            {
              name: nextName,
              description: value.description ?? old?.description ?? "",
              createdAt: old?.createdAt ?? now,
              updatedAt: now,
            },
          ]
        : others,
      tabs: vault.library.tabs.map(t => ({
        ...t,
        annotations: {
          ...t.annotations,
          tags: [
            ...new Set(
              t.annotations.tags.flatMap(tag =>
                tag.toLowerCase() === normalized.toLowerCase()
                  ? value
                    ? [nextName]
                    : []
                  : [tag]
              )
            ),
          ],
        },
      })),
    },
  };
}

/** Merge portable records by identity and timestamp, retaining local preferences.
 * @param {PersistedVault} current - Current committed library.
 * @param {PersistedVault} incoming - Validated import.
 * @returns {PersistedVault} New and newer records; existing definition meanings are retained.
 */
export function mergeLibrary(
  current: PersistedVault,
  incoming: PersistedVault
): PersistedVault {
  const existing = resourceRecords(current);
  const changes = [...resourceRecords(incoming)]
    .filter(([key, value]) => {
      const prior = existing.get(key);
      return (
        !prior ||
        (value.kind !== "property" &&
          Date.parse(value.updatedAt) > Date.parse(prior.updatedAt))
      );
    })
    .map(([, value]) => value);
  return overlayChanges(current, changes);
}
