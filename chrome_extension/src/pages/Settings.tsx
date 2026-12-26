import { useEffect, useEffectEvent, useState } from "react";
import { ArchiveRestore } from "lucide-react";
import { toast } from "sonner";
import {
  StorageConnectionPanel,
  LibraryRefreshPanel,
  ClearDataPanel,
  type ConnectionCheckResult,
} from "@/components/settings/SettingsPanels";
import { SyncNotice } from "@/components/shared/SyncNotice";
import { Button } from "@/components/ui/button";
import { useLibrary } from "@/domain/library/library-context";
import type { PersistedVault } from "@/domain/library/types";
import { replaceLibraryOnServer } from "@/domain/server/libraryApi";
import {
  checkLibraryConnection,
  connectionError,
} from "@/domain/server/search";
import { loadServerLibrary, saveConnection } from "@/domain/server/sync";
import {
  clearBrowserLibrary,
  DEFAULT_TABVAULT_API_KEY,
  readConnectionSettings,
  readLibraryRefreshInterval,
  sameConnection,
  writeLibraryRefreshInterval,
  type ConnectionSettings,
  type SyncStatus,
} from "@/domain/server/browserStorage";

/**
 * Download the full browser copy including unsent edits before adopting another library.
 * @param {PersistedVault} vault - Snapshot read by the sync owner after confirmation.
 */
function exportLocal(vault: PersistedVault) {
  const blob = URL.createObjectURL(
    new Blob([JSON.stringify(vault, null, 2)], { type: "application/json" })
  );
  const a = document.createElement("a");
  a.href = blob;
  a.download = "tabvault-before-replacement.json";
  a.click();
  URL.revokeObjectURL(blob);
}

/** Configure local storage, connection, refresh, and explicit library replacement. @returns {React.ReactElement} Settings page. */
export default function Settings() {
  const { vault, synchronize, syncStatus } = useLibrary();
  const [saved, setSaved] = useState<ConnectionSettings>();
  const [draft, setDraft] = useState<ConnectionSettings>();
  const [connectionStatus, setConnectionStatus] = useState<SyncStatus>();
  const [showKey, setShowKey] = useState(false);
  const [activity, setActivity] = useState("");
  const [loadError, setLoadError] = useState<string>();
  const busy = Boolean(activity || loadError);
  const [check, setCheck] = useState<
    ConnectionCheckResult & { draft: ConnectionSettings }
  >();
  const checkResult = !loadError && check?.draft === draft ? check : undefined;
  const dirty = Boolean(draft && saved && !sameConnection(draft, saved));
  const syncedAt =
    !dirty &&
    connectionStatus?.state === "synced" &&
    Object.keys(vault.sync.pending).length === 0
      ? connectionStatus.serverSyncedAt
      : undefined;
  const [interval, setIntervalValue] = useState(0);
  const [pendingClear, setPendingClear] = useState<
    "browser" | "server" | "both" | null
  >(null);

  // Notify even when SyncNotice already shows the error, but only for the current draft.
  useEffect(() => {
    if (!checkResult) return;
    const id = toast[checkResult.type](checkResult.message);
    return () => {
      toast.dismiss(id);
    };
  }, [checkResult]);

  /**
   * Apply the connection paired with a storage update while retaining unsaved edits.
   * @param {ConnectionSettings} settings - Latest persisted connection.
   * @param {SyncStatus | undefined} outcome - Sync result that prompted the read.
   */
  const reconcile = useEffectEvent(
    (settings: ConnectionSettings, outcome?: SyncStatus) => {
      const changed = !saved || !sameConnection(saved, settings);
      if (changed) {
        setSaved(settings);
        setShowKey(false);
        setPendingClear(null);
      }
      const synced =
        outcome?.serverSyncedAt &&
        outcome.serverSyncedAt !== connectionStatus?.serverSyncedAt;
      // Checks belong to the exact draft, even if a slow check finishes after a retry.
      if (
        (changed || synced) &&
        (!dirty || (draft && sameConnection(draft, settings)))
      )
        setDraft(settings);
      setConnectionStatus(outcome);
    }
  );

  useEffect(() => {
    let active = true;
    void Promise.all([readConnectionSettings(), readLibraryRefreshInterval()])
      .then(([settings, seconds]) => {
        if (!active) return;
        setLoadError(undefined);
        reconcile(settings, syncStatus);
        setIntervalValue(seconds);
      })
      .catch(() => {
        if (!active) return;
        setLoadError(
          "Could not read the saved connection. Reload Settings to retry."
        );
        setConnectionStatus(undefined);
        setPendingClear(null);
        setShowKey(false);
      });
    return () => {
      active = false;
    };
  }, [syncStatus]);
  if (!draft || !saved)
    return (
      <main className="p-6" role={loadError ? "alert" : "status"}>
        {loadError ?? "Loading settings…"}
      </main>
    );

  const { mode, url, key } = draft;
  const backend = mode === "backend";
  const candidate = {
    mode,
    url: url.trim().replace(/\/+$/, ""),
    key: key.trim() || DEFAULT_TABVAULT_API_KEY,
  };

  /** Invalidate checks and destructive confirmations when their target changes.
   * @param {Partial<ConnectionSettings>} change - Updated fields in the unsaved form.
   */
  const edit = (change: Partial<ConnectionSettings>) => {
    setDraft({ ...draft, ...change });
    setPendingClear(null);
    setCheck(undefined);
  };

  /** Disable conflicting settings actions for the lifetime of an operation.
   * @param {string} progress - Status announced while waiting for the operation.
   * @param {() => Promise<void>} action - Requested operation.
   * @returns {Promise<void>} Resolves after showing any error and unlocking the form.
   */
  const work = async (progress: string, action: () => Promise<void>) => {
    setActivity(progress);
    setCheck(undefined);
    try {
      await action();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    } finally {
      setActivity("");
    }
  };

  /** Test the draft without persisting it, or save it and request a full sync.
   * @param {boolean} persist - True for Save, false for a read-only check.
   * @returns {Promise<void>} Resolves after displaying the operation outcome.
   */
  const connect = (persist: boolean) =>
    work(persist ? "Saving settings…" : "Checking connection…", async () => {
      if (
        backend &&
        (!/^https?:\/\//i.test(candidate.url) || !URL.canParse(candidate.url))
      ) {
        setCheck({
          draft,
          type: "error",
          message: "Enter an HTTP or HTTPS server URL.",
        });
        return;
      }
      if (!persist) {
        try {
          await checkLibraryConnection(
            candidate.url,
            candidate.key,
            vault.sync.generation
          );
          setCheck({
            draft,
            type: dirty || syncedAt ? "success" : "warning",
            message: dirty
              ? "Server reachable. No changes sent. Select “Save & check” to sync."
              : syncedAt
                ? `Server reachable. Last synced ${new Date(syncedAt).toLocaleString()}.`
                : "Server reachable. Sync pending. Select “Refresh library now” to sync.",
          });
        } catch (error) {
          setCheck({
            draft,
            type: "error",
            message: connectionError(error),
          });
        }
        return;
      }
      const settings = backend ? candidate : { ...saved, mode };
      await saveConnection(settings);
      setSaved(settings);
      setDraft(settings);
      setConnectionStatus(undefined);
      setPendingClear(null);
      if (backend) {
        try {
          await synchronize(settings);
        } catch {
          // The sync owner publishes the durable failure with recovery instructions.
          toast.error("Connection saved. The library could not sync.");
          return;
        }
      }
      toast.success(
        backend ? "Connection saved and library refreshed" : "Settings saved"
      );
    });

  /** Clear only the confirmed stores and reload after replacing the browser copy.
   * @returns {Promise<void>} Resolves after clearing or reporting a failure.
   */
  const clear = () =>
    work("Clearing data…", async () => {
      if (!pendingClear) return;
      if (pendingClear !== "browser")
        await replaceLibraryOnServer(saved, { kind: "clear" });
      if (pendingClear !== "server") {
        await clearBrowserLibrary();
        window.location.reload();
      }
      setPendingClear(null);
    });

  /** Confirm replacement and export the latest local copy under the sync lock.
   * @returns {Promise<void>} Resolves after cancellation or completion of the attempt.
   */
  const adopt = () =>
    work("Loading server library…", async () => {
      if (
        !window.confirm(
          `Download your local copy, then replace this browser's library with the library at ${saved.url}? Unsent changes will only be in the download.`
        )
      )
        return;
      await loadServerLibrary(true, { connection: saved, exportLocal });
      toast.success("Server library loaded");
    });

  return (
    <main className="mx-auto max-w-5xl space-y-5 px-4 py-5 sm:p-7">
      <header className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-2xl font-bold tracking-tight">Settings</h1>
        <span role="status" className="text-sm text-muted-foreground">
          {activity}
        </span>
      </header>
      {loadError ? (
        <p role="alert" className="text-sm text-destructive">
          {loadError}
        </p>
      ) : (
        <SyncNotice />
      )}
      <div
        className={
          backend ? "grid items-start gap-4 lg:grid-cols-[1.2fr_1fr]" : ""
        }
      >
        <StorageConnectionPanel
          storage={{
            storageMode: mode,
            onStorageModeChange: next => edit({ mode: next }),
          }}
          connection={{
            dirty,
            busy,
            checkResult:
              !dirty && checkResult?.message === syncStatus?.error
                ? undefined
                : checkResult,
            onSave: () => void connect(true),
            onCheck: () => void connect(false),
          }}
          credentials={{
            serverUrl: url,
            apiKey: key,
            showApiKey: showKey,
            onServerUrlChange: url => edit({ url }),
            onApiKeyChange: key => edit({ key }),
            onToggleApiKey: () => setShowKey(!showKey),
          }}
        />
        {backend && (
          <div className="min-w-0 space-y-4">
            <LibraryRefreshPanel
              refreshInterval={interval}
              synced={Boolean(syncedAt) && checkResult?.type !== "error"}
              disabled={busy || dirty}
              onIntervalChange={seconds =>
                void work("Saving refresh interval…", async () => {
                  await writeLibraryRefreshInterval(seconds);
                  setIntervalValue(seconds);
                })
              }
              onRefresh={() =>
                void work("Refreshing library…", async () => {
                  await synchronize(saved);
                  toast.success("Library refreshed");
                })
              }
            />
            <section className="rounded-lg border bg-card p-5">
              <h2 className="flex items-center gap-2 font-semibold">
                <ArchiveRestore className="size-4" /> Library recovery
              </h2>
              <p className="my-3 text-sm text-muted-foreground">
                After switching servers or restoring a backup, download this
                browser’s data before replacing it with the server copy.
              </p>
              <Button
                variant="outline"
                className="h-auto max-w-full whitespace-normal"
                onClick={() => void adopt()}
                disabled={busy || dirty}
              >
                Export local copy and load server library
              </Button>
            </section>
          </div>
        )}
      </div>
      <ClearDataPanel
        isBackendMode={backend}
        pendingClear={pendingClear}
        busy={busy}
        unsaved={dirty}
        onPendingClearChange={setPendingClear}
        onConfirmClear={() => void clear()}
      />
    </main>
  );
}
