/** Browser-local library and server settings shared by the web app and extension. */

import {
  emptyBrowserVault,
  parseBrowserVault,
  type PersistedVault,
} from "@/domain/library/codec";

const TABVAULT_STORAGE_KEY = "tabvault-v3";
const TABVAULT_SERVER_URL_KEY = "tabvault-local-server-url";
const TABVAULT_API_KEY_KEY = "tabvault-api-key";
const TABVAULT_SYNC_STATUS_KEY = "tabvault-sync-status";
const TABVAULT_STORAGE_MODE_KEY = "tabvault-storage-mode";
const TABVAULT_LIBRARY_REFRESH_INTERVAL_KEY =
  "tabvault-library-refresh-interval";
export const DEFAULT_TABVAULT_SERVER_URL = "http://127.0.0.1:47821";
export const DEFAULT_TABVAULT_API_KEY = "admin";

export type SyncStatus = {
  state: "local_only" | "synced" | "pending";
  localSavedAt: number;
  serverSyncedAt?: number;
  error?: string;
  requiresCheck?: boolean;
};

export type StorageMode = "local" | "backend";

export type ConnectionSettings = {
  mode: StorageMode;
  url: string;
  key: string;
};

/**
 * Compare the destination and credentials, including local-only mode.
 * @param {ConnectionSettings} first - Previously loaded or edited settings.
 * @param {ConnectionSettings} second - Settings to compare against.
 * @returns {boolean} Whether both represent the same connection.
 */
export function sameConnection(
  first: ConnectionSettings,
  second: ConnectionSettings
) {
  return (
    first.mode === second.mode &&
    first.url === second.url &&
    first.key === second.key
  );
}

/**
 * Read the active connection independently of any draft in Settings.
 * @param {ConnectionSettings | undefined} expected - Server confirmed for refresh, replacement or recovery.
 * @returns {Promise<ConnectionSettings>} Saved mode, normalized endpoint and credential.
 * @throws {Error} Another window changed the confirmed server or disabled sync.
 */
export async function readConnectionSettings(
  expected?: ConnectionSettings
): Promise<ConnectionSettings> {
  const [mode, url, key] = await Promise.all([
    readStorageMode(),
    readLocalServerUrl(),
    readApiKey(),
  ]);
  const settings = { mode, url, key };
  if (expected && (mode !== "backend" || !sameConnection(settings, expected)))
    throw new Error(
      "Connection settings changed. Reload Settings and check the server before continuing."
    );
  return settings;
}

export type BrowserVaultInspection =
  | { status: "empty" }
  | { status: "compatible"; vault: PersistedVault }
  | { status: "incompatible"; raw: unknown; storageKey: string };

/**
 * Inspect the current storage key before the app hydrates its vault.
 *
 * @returns {Promise<BrowserVaultInspection>} Inspection result identifying an empty, compatible, or recoverable incompatible vault.
 */
export async function inspectBrowserVault(): Promise<BrowserVaultInspection> {
  const storageKey = TABVAULT_STORAGE_KEY;
  if (globalThis.chrome?.storage?.local) {
    const stored = await globalThis.chrome.storage.local.get(storageKey);
    const raw: unknown = stored[storageKey];
    if (raw === undefined) return { status: "empty" };
    const vault = parseBrowserVault(raw);
    return vault
      ? { status: "compatible", vault }
      : { status: "incompatible", raw, storageKey };
  }
  const raw = globalThis.localStorage.getItem(storageKey);
  if (raw === null) return { status: "empty" };
  try {
    const value: unknown = JSON.parse(raw);
    const vault = parseBrowserVault(value);
    return vault
      ? { status: "compatible", vault }
      : { status: "incompatible", raw, storageKey };
  } catch {
    return { status: "incompatible", raw, storageKey };
  }
}

/**
 * Load a compatible vault, preserving an incompatible value for recovery.
 *
 * @returns {Promise<PersistedVault | undefined>} Compatible saved vault, or undefined when storage is empty.
 * @throws {Error} When stored data does not match schema v5.
 */
export async function readBrowserVault() {
  const inspection = await inspectBrowserVault();
  if (inspection.status === "incompatible")
    throw new Error("Browser library is not schema v5");
  return inspection.status === "compatible" ? inspection.vault : undefined;
}

/**
 * Reject invalid vaults and persist only supported library fields.
 *
 * @param {PersistedVault} vault - Schema-v5 library to persist.
 * @returns {Promise<void>} Resolves once the validated vault is stored.
 * @throws {Error} When the vault fails schema validation.
 */
export async function writeBrowserVault(vault: PersistedVault) {
  const current = parseBrowserVault(vault);
  if (!current)
    throw new Error("Refusing to persist an invalid schema-v5 vault");
  if (globalThis.chrome?.storage?.local)
    await globalThis.chrome.storage.local.set({
      [TABVAULT_STORAGE_KEY]: current,
    });
  else
    globalThis.localStorage.setItem(
      TABVAULT_STORAGE_KEY,
      JSON.stringify(current)
    );
}

/**
 * Read a setting from extension storage with browser local storage as fallback.
 *
 * @param {string} key - Browser storage key.
 * @returns {Promise<unknown>} Stored scalar value, or null/undefined when absent.
 */
async function readStoredValue(key: string): Promise<unknown> {
  const stored = await globalThis.chrome?.storage?.local?.get(key);
  return globalThis.chrome?.storage?.local
    ? stored?.[key]
    : globalThis.localStorage.getItem(key);
}

/**
 * Store scalar settings and sync status in the available browser store.
 *
 * @param {string} key - Browser storage key.
 * @param {string | number | SyncStatus} value - Scalar or sync-status value to store.
 * @returns {Promise<void>} Resolves once the setting is stored.
 */
async function writeStoredValue(
  key: string,
  value: string | number | SyncStatus
): Promise<void> {
  if (globalThis.chrome?.storage?.local)
    await globalThis.chrome.storage.local.set({ [key]: value });
  else
    globalThis.localStorage.setItem(
      key,
      typeof value === "string" ? value : JSON.stringify(value)
    );
}

/**
 * Read the last local/server synchronization outcome.
 *
 * @returns {Promise<SyncStatus | undefined>} Saved sync status, or undefined when none exists.
 */
export async function readSyncStatus() {
  const saved = await readStoredValue(TABVAULT_SYNC_STATUS_KEY);
  if (typeof saved === "string") {
    try {
      return JSON.parse(saved) as SyncStatus;
    } catch {
      return undefined;
    }
  }
  if (saved && typeof saved === "object") return saved as SyncStatus;
  return undefined;
}

/**
 * Persist the last local/server synchronization outcome.
 *
 * @param {SyncStatus} status - Sync status to persist.
 * @returns {Promise<void>} Resolves once sync status is stored.
 */
export async function writeSyncStatus(status: SyncStatus) {
  await writeStoredValue(TABVAULT_SYNC_STATUS_KEY, status);
}

/**
 * Select local mode unless the user explicitly configured the backend.
 *
 * @returns {Promise<StorageMode>} Configured storage mode, defaulting to browser-local storage.
 */
export async function readStorageMode(): Promise<StorageMode> {
  const configured = await readStoredValue(TABVAULT_STORAGE_MODE_KEY);
  return configured === "backend" ? "backend" : "local";
}

/**
 * Persist the selected library storage mode.
 *
 * @param {StorageMode} mode - Storage mode to persist.
 * @returns {Promise<void>} Resolves once the storage mode is saved.
 */
export async function writeStorageMode(mode: StorageMode) {
  await writeStoredValue(TABVAULT_STORAGE_MODE_KEY, mode);
}

/**
 * Resolve the configured server URL, removing trailing slashes.
 *
 * @returns {Promise<string>} Configured local-server URL or its default.
 */
export async function readLocalServerUrl() {
  const configured = await readStoredValue(TABVAULT_SERVER_URL_KEY);
  return typeof configured === "string" && configured.trim()
    ? configured.replace(/\/+$/, "")
    : DEFAULT_TABVAULT_SERVER_URL;
}

/**
 * Persist a server URL without trailing slashes.
 *
 * @param {string} url - Absolute HTTP(S) server or page URL.
 * @returns {Promise<void>} Resolves once the server URL is saved.
 */
export async function writeLocalServerUrl(url: string) {
  const value = url.replace(/\/+$/, "");
  await writeStoredValue(TABVAULT_SERVER_URL_KEY, value);
}

/**
 * Resolve the configured local API key.
 *
 * @returns {Promise<string>} Configured API key or its local default.
 */
export async function readApiKey() {
  const configured = await readStoredValue(TABVAULT_API_KEY_KEY);
  return typeof configured === "string" && configured.trim()
    ? configured
    : DEFAULT_TABVAULT_API_KEY;
}

/**
 * Persist the local API key, using the local default for empty input.
 *
 * @param {string} key - Browser storage key.
 * @returns {Promise<void>} Resolves once the API key is saved.
 */
export async function writeApiKey(key: string) {
  const value = key || DEFAULT_TABVAULT_API_KEY;
  await writeStoredValue(TABVAULT_API_KEY_KEY, value);
}

/**
 * Return zero when automatic refresh is disabled or misconfigured.
 *
 * @returns {Promise<number>} Saved automatic refresh interval in seconds.
 */
export async function readLibraryRefreshInterval(): Promise<number> {
  const configured = await readStoredValue(
    TABVAULT_LIBRARY_REFRESH_INTERVAL_KEY
  );
  const seconds = Number(configured);
  return Number.isFinite(seconds) && seconds > 0 ? seconds : 0;
}

/**
 * Round and clamp the automatic library refresh interval.
 *
 * @param {number} seconds - Refresh interval in seconds.
 * @returns {Promise<void>} Resolves once the interval is stored.
 */
export async function writeLibraryRefreshInterval(seconds: number) {
  const value = Math.max(0, Math.round(seconds));
  await writeStoredValue(TABVAULT_LIBRARY_REFRESH_INTERVAL_KEY, value);
}

/**
 * Clear the current vault, then create an empty recoverable library.
 *
 * @returns {Promise<void>} Resolves after browser-local library data is cleared.
 */
export async function clearBrowserLibrary() {
  if (globalThis.chrome?.storage?.local) {
    await globalThis.chrome.storage.local.remove([TABVAULT_STORAGE_KEY]);
  } else {
    globalThis.localStorage.removeItem(TABVAULT_STORAGE_KEY);
  }
  await writeBrowserVault(emptyBrowserVault());
  await writeSyncStatus({
    state: "local_only",
    localSavedAt: Date.now(),
  });
}
