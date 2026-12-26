/** Explicit transfer operations; normal mutations use the shared sync transaction. */
import { publishLibrary } from "@/domain/library/store";
import { createTabVaultApi } from "./client";
import {
  readBrowserVault,
  readConnectionSettings,
  writeSyncStatus,
  type ConnectionSettings,
} from "./browserStorage";
import { DIFFERENT_LIBRARY } from "./search";

type ServerReplacement =
  | { kind: "clear" }
  | { kind: "restore"; backupId: string };

/**
 * Clear or restore the confirmed server and invalidate the old generation immediately.
 * Serialize with sync so a response from before the replacement cannot mark it synced.
 * @param {ConnectionSettings} connection - Server selected when the operation was confirmed.
 * @param {ServerReplacement} operation - Clear the server or restore a specific backup.
 * @returns {Promise<void>} Resolves after publishing the recovery notice for an existing generation.
 * @throws {Error} The connection changed, the request failed, or status could not be saved.
 */
export async function replaceLibraryOnServer(
  connection: ConnectionSettings,
  operation: ServerReplacement
): Promise<void> {
  await navigator.locks.request("tabvault-sync", async () => {
    const { url, key } = await readConnectionSettings(connection);
    const api = createTabVaultApi({
      baseUrl: url,
      apiKey: key,
      signal: AbortSignal.timeout(30_000),
    });
    const clear = operation.kind === "clear";
    const result = await api.request<{
      success: boolean;
      errors?: Array<{ message: string }>;
    }>(
      clear
        ? "/library"
        : `/backups/${encodeURIComponent(operation.backupId)}/restore`,
      { method: clear ? "DELETE" : "POST" }
    );
    if (!result.success)
      throw new Error(
        result.errors?.map(error => error.message).join("; ") ||
          "Server library replacement failed"
      );
    // A browser that has never synced can still connect to the new generation.
    if (!(await readBrowserVault())?.sync.generation) return;
    await writeSyncStatus({
      state: "pending",
      localSavedAt: Date.now(),
      error: DIFFERENT_LIBRARY,
      requiresCheck: true,
    });
    publishLibrary();
  });
}
