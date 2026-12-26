/** One durable synchronization protocol for every library resource. */
import { emptyBrowserVault, fromServerDocument } from "@/domain/library/codec";
import { overlayChanges, resourceKey } from "@/domain/library/operations";
import { publishLibrary, withLibraryLock } from "@/domain/library/store";
import type { PendingChange, PersistedVault } from "@/domain/library/types";
import {
  readConnectionSettings,
  readSyncStatus,
  readBrowserVault,
  writeApiKey,
  writeLocalServerUrl,
  writeStorageMode,
  type ConnectionSettings,
  writeBrowserVault,
  writeSyncStatus,
} from "./browserStorage";
import { createTabVaultApi, TabVaultApiError } from "./client";
import { checkLibraryConnection, connectionError } from "./search";
export type SyncResponse = {
  generation: string;
  document: Record<string, unknown>;
  acknowledged: string[];
  propertyTimes: Record<string, string>;
  tombstones: Array<{
    kind: PendingChange["kind"];
    id: string;
    updatedAt: string;
  }>;
};
/** Merge acknowledgements against latest local tokens, preserving in-flight edits. @param {PersistedVault} current - Latest persisted state. @param {SyncResponse} response - Committed server snapshot. @returns {PersistedVault} Reconciled library. */
export function reconcileSync(
  current: PersistedVault,
  response: SyncResponse
): PersistedVault {
  const acknowledged = new Set(response.acknowledged);
  const pending = Object.fromEntries(
    Object.entries(current.sync.pending).filter(
      ([, c]) => !acknowledged.has(c.token)
    )
  );
  const remote = fromServerDocument(response.document, {
    ...current,
    sync: {
      generation: response.generation,
      pending,
      propertyTimes: response.propertyTimes,
    },
  });
  // Permanent ID deletion wins over edits even if another context edited during the request.
  for (const t of response.tombstones) {
    const key = resourceKey(t.kind, t.id);
    if ((t.kind === "tab" || t.kind === "group") && pending[key]?.data !== null)
      delete pending[key];
  }
  const deletedGroups = new Map(
    response.tombstones
      .filter(t => t.kind === "group")
      .map(t => [t.id, t.updatedAt])
  );
  const deletedTags = new Set(
    response.tombstones
      .filter(t => t.kind === "tag")
      .map(t => t.id.toLowerCase())
  );
  const merged = overlayChanges(remote, Object.values(pending));
  return {
    ...merged,
    library: {
      ...merged.library,
      tabs: merged.library.tabs.map(tab => {
        const removed = deletedGroups.get(tab.placement.groupId ?? "");
        return {
          ...tab,
          annotations: {
            ...tab.annotations,
            tags: tab.annotations.tags.filter(
              name =>
                !deletedTags.has(name.toLowerCase()) ||
                pending[resourceKey("tag", name)]?.data != null
            ),
          },
          ...(removed
            ? {
                placement: { ...tab.placement, groupId: null },
                lifecycle: {
                  ...tab.lifecycle,
                  archived: true,
                  archivedAt: removed,
                },
              }
            : {}),
        };
      }),
    },
  };
}
/**
 * Switch the connection between sync attempts, including attempts in other windows.
 * The next sync must check the new endpoint before sending any local changes.
 * @param {ConnectionSettings} settings - Validated mode, endpoint and key.
 * @returns {Promise<void>} Resolves once the connection and initial status are durable.
 * @throws {Error} Browser storage could not persist the configuration.
 */
export async function saveConnection(
  settings: ConnectionSettings
): Promise<void> {
  await navigator.locks.request("tabvault-sync", async () => {
    if (settings.mode === "backend") {
      await writeLocalServerUrl(settings.url);
      await writeApiKey(settings.key);
    }
    await writeStorageMode(settings.mode);
    await writeSyncStatus(
      settings.mode === "backend"
        ? { state: "pending", requiresCheck: true, localSavedAt: Date.now() }
        : { state: "local_only", localSavedAt: Date.now() }
    );
    publishLibrary();
  });
}

/**
 * Synchronize persisted data, retaining pending changes on failure.
 * @param {ConnectionSettings | undefined} expected - Connection shown for an explicit Settings refresh.
 * @returns {Promise<void>} Completes after durable acknowledgement.
 * @throws {Error} The connection changed or the sync transaction failed.
 */
export async function synchronizeLibrary(
  expected?: ConnectionSettings
): Promise<void> {
  return navigator.locks.request("tabvault-sync", async () => {
    const {
      mode,
      url: baseUrl,
      key: apiKey,
    } = await readConnectionSettings(expected);
    if (mode !== "backend") {
      await writeSyncStatus({ state: "local_only", localSavedAt: Date.now() });
      return;
    }
    const previous = await readSyncStatus();
    try {
      const snapshot = await withLibraryLock(async () => {
        const stored = await readBrowserVault();
        if (stored) return stored;
        const fresh = emptyBrowserVault();
        await writeBrowserVault(fresh);
        return fresh;
      });
      // Keep the previous failure visible during automatic retries until a sync succeeds.
      if (!previous?.error && !previous?.requiresCheck)
        await writeSyncStatus({ state: "pending", localSavedAt: Date.now() });
      if (previous?.requiresCheck)
        await checkLibraryConnection(baseUrl, apiKey, snapshot.sync.generation);
      const response = await createTabVaultApi({
        baseUrl,
        apiKey,
        signal: AbortSignal.timeout(30_000),
      }).request<SyncResponse>("/sync", {
        method: "POST",
        body: JSON.stringify({
          schemaVersion: 5,
          generation: snapshot.sync.generation,
          changes: Object.values(snapshot.sync.pending),
        }),
      });
      await withLibraryLock(async () => {
        const current = await readBrowserVault();
        if (!current) return;
        if (current.sync.generation !== snapshot.sync.generation)
          throw new Error("Library changed during synchronization");
        const result = reconcileSync(current, response);
        await writeBrowserVault(result);
        await writeSyncStatus({
          state: Object.keys(result.sync.pending).length ? "pending" : "synced",
          localSavedAt: Date.now(),
          serverSyncedAt: Date.now(),
        });
        publishLibrary();
      });
    } catch (error) {
      // A replacement may also happen after a successful health check.
      await writeSyncStatus({
        state: "pending",
        localSavedAt: Date.now(),
        error: connectionError(error),
        requiresCheck:
          previous?.requiresCheck ||
          (error instanceof TabVaultApiError && error.status === 409),
      });
      publishLibrary();
      throw error;
    }
  });
}
/**
 * Request a sync from the owner for this runtime.
 * @param {ConnectionSettings | undefined} expected - Connection to verify under the sync lock.
 * @returns {Promise<void>} Completion of the requested attempt.
 * @throws {Error} Sync failure reported by the owner.
 */
export async function requestLibrarySync(
  expected?: ConnectionSettings
): Promise<void> {
  if (globalThis.chrome?.runtime?.id && typeof window !== "undefined") {
    const result = await chrome.runtime.sendMessage({
      type: "TABVAULT_REFRESH_LIBRARY",
      expected,
    });
    if (!result?.success)
      throw new Error(result?.error ?? "Synchronization failed");
    return;
  }
  return synchronizeLibrary(expected);
}
type LibraryRecovery = {
  connection: ConnectionSettings;
  exportLocal: (vault: PersistedVault) => void;
};

/**
 * Adopt a server generation after confirmation, keeping local preferences.
 * @param {boolean} discardPending - Whether replacement of pending edits was approved.
 * @param {LibraryRecovery | undefined} recovery - Settings destination and backup action for the exact snapshot about to be replaced.
 * @returns {Promise<void>} Resolves after persisting the new library and sync status.
 * @throws {Error} The connection or local library changed, pending work is protected, or loading failed.
 */
export async function loadServerLibrary(
  discardPending = true,
  recovery?: LibraryRecovery
): Promise<void> {
  await navigator.locks.request("tabvault-sync", async () => {
    const { url: baseUrl, key: apiKey } = await readConnectionSettings(
      recovery?.connection
    );
    const baseline = await withLibraryLock(readBrowserVault);
    recovery?.exportLocal(baseline ?? emptyBrowserVault());
    if (!discardPending && Object.keys(baseline?.sync.pending ?? {}).length)
      throw new Error(
        "Local edits are still pending. Export your local copy and use Settings to adopt the imported server library."
      );
    const response = await createTabVaultApi({
      baseUrl,
      apiKey,
      signal: AbortSignal.timeout(30_000),
    }).request<SyncResponse>("/sync", {
      method: "POST",
      body: JSON.stringify({ schemaVersion: 5, generation: null, changes: [] }),
    });
    await withLibraryLock(async () => {
      const local = await readBrowserVault();
      if (
        JSON.stringify(local?.library) !== JSON.stringify(baseline?.library) ||
        JSON.stringify(local?.propertySchema) !==
          JSON.stringify(baseline?.propertySchema)
      )
        throw new Error(
          "The local library changed while loading the server. Export the latest copy and retry."
        );
      const result = reconcileSync(
        {
          ...(local ?? emptyBrowserVault()),
          sync: { generation: null, pending: {}, propertyTimes: {} },
        },
        response
      );
      await writeBrowserVault(result);
      await writeSyncStatus({
        state: "synced",
        localSavedAt: Date.now(),
        serverSyncedAt: Date.now(),
      });
      publishLibrary();
    });
  });
}
