/** Read-only server health and library compatibility checks. */
import { createTabVaultApi, TabVaultApiError } from "./client";
import { DEFAULT_TABVAULT_API_KEY } from "./browserStorage";

type ServerHealth = {
  status: string;
  schemaVersion: number;
  // Servers predating the health check still enforce generation during sync.
  generation?: string;
};

export const DIFFERENT_LIBRARY =
  "This server has a different library. Reconnect to the previous server or export your local copy and load the server library.";

/**
 * Read authenticated health without uploading any library data.
 * @param {string} url - Configured server root.
 * @param {string} apiKey - Credential for this endpoint.
 * @returns {Promise<ServerHealth>} Service and storage metadata.
 * @throws {TabVaultApiError} The server rejected the health request.
 */
export function checkLocalServer(
  url: string,
  apiKey = DEFAULT_TABVAULT_API_KEY
) {
  return createTabVaultApi({
    baseUrl: url,
    apiKey,
    signal: AbortSignal.timeout(10000),
  }).request<ServerHealth>("/health", { cache: "no-store" });
}

/**
 * Check a candidate connection without adopting its library or sending pending edits.
 * @param {string} url - Server root to probe.
 * @param {string} apiKey - Credential for this endpoint.
 * @param {string | null} generation - Identity from the last successful sync, if any.
 * @returns {Promise<void>} Resolves when health reports no known incompatibility.
 * @throws {Error} The server is unavailable, incompatible or hosts a different library.
 */
export async function checkLibraryConnection(
  url: string,
  apiKey: string,
  generation: string | null
): Promise<void> {
  const health = await checkLocalServer(url, apiKey);
  if (health.status !== "ok")
    throw new Error("The server is not ready. Try again later.");
  if (health.schemaVersion !== 5)
    throw new Error("This server needs to support library schema v5.");
  if (generation && health.generation && generation !== health.generation)
    throw new Error(DIFFERENT_LIBRARY);
}

/**
 * Explain failed connection checks and sync responses in terms of recovery actions.
 * @param {unknown} error - Failure from health, sync or local persistence.
 * @returns {string} Message safe to show alongside the local library status.
 */
export function connectionError(error: unknown): string {
  if (error instanceof TabVaultApiError) {
    if (error.status === 409) return DIFFERENT_LIBRARY;
    if (error.status === 401 || error.status === 403)
      return "Access denied. Check the API key for this server.";
  }
  if (
    error instanceof TypeError ||
    (error instanceof Error && error.name === "TimeoutError")
  )
    return "Could not reach the server. Check the API endpoint and your connection.";
  if (error instanceof SyntaxError)
    return "Unexpected server response. Check the API endpoint.";
  return error instanceof Error ? error.message : "Synchronization failed.";
}
