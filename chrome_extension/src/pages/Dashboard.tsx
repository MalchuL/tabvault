import { useCallback, useEffect, useState } from "react";
import { Link } from "wouter";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { useLibrary } from "@/domain/library/library-context";
import { libraryStats } from "@/domain/library/selectors";
import {
  readConnectionSettings,
  type ConnectionSettings,
} from "@/domain/server/browserStorage";
import { createTabVaultApi } from "@/domain/server/client";
import { replaceLibraryOnServer } from "@/domain/server/libraryApi";
type Backup = {
  id: string;
  createdAt: string;
  reason: string;
  sizeBytes: number;
};
type BackupList = {
  connection: ConnectionSettings;
  backups: Backup[];
};
/** Show library storage and direct backup restoration without background jobs. @returns {React.ReactElement} Operational dashboard. */
export default function Dashboard() {
  const { vault, syncStatus, synchronize } = useLibrary();
  const counts = libraryStats(vault);
  const [list, setList] = useState<BackupList>();
  const backups = list?.backups ?? [];
  const [busy, setBusy] = useState(false);
  /**
   * Bind the displayed backups to their source so a later server switch cannot retarget an action.
   * @returns {Promise<void>} Resolves after updating the list or clearing stale data on failure.
   */
  const refresh = useCallback(async () => {
    try {
      const connection = await readConnectionSettings();
      if (connection.mode !== "backend") return setList(undefined);
      const api = createTabVaultApi({
        baseUrl: connection.url,
        apiKey: connection.key,
        signal: AbortSignal.timeout(10_000),
      });
      const response = await api.request<{ data: { backups: Backup[] } }>(
        "/backups"
      );
      setList({ connection, backups: response.data.backups });
    } catch {
      setList(undefined);
    }
  }, []);
  useEffect(() => {
    // Refresh sets state only after reading the connection and requesting backups.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void refresh();
  }, [refresh]);
  /**
   * Download a backup from the connection that supplied the list.
   * @param {string} id - Server backup identifier.
   * @returns {Promise<void>} Resolves after initiating the download or reporting failure.
   */
  const download = async (id: string) => {
    if (!list) return;
    setBusy(true);
    try {
      const { url: baseUrl, key: apiKey } = await readConnectionSettings(
        list.connection
      );
      const snapshot = await createTabVaultApi({ baseUrl, apiKey }).request(
        `/backups/${encodeURIComponent(id)}/download`
      );
      const url = URL.createObjectURL(
        new Blob([JSON.stringify(snapshot, null, 2)], {
          type: "application/json",
        })
      );
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = `tabvault-backup-${id}.json`;
      anchor.click();
      URL.revokeObjectURL(url);
    } catch (error) {
      toast.error(String(error));
    } finally {
      setBusy(false);
    }
  };
  /**
   * Confirm a server restore and keep this browser's library for explicit recovery.
   * @param {string} id - Backup to restore on the server that supplied the list.
   * @returns {Promise<void>} Resolves after cancellation, refresh or failure feedback.
   */
  const restore = async (id: string) => {
    if (
      !list ||
      !window.confirm(
        "Restore this backup on the server? A backup of the current server library will be created first."
      )
    )
      return;
    setBusy(true);
    try {
      await replaceLibraryOnServer(list.connection, {
        kind: "restore",
        backupId: id,
      });
      toast.success(
        "Backup restored. Load the new server library from Settings."
      );
      await refresh();
    } catch (error) {
      toast.error(String(error));
    } finally {
      setBusy(false);
    }
  };
  return (
    <main className="mx-auto max-w-5xl space-y-5 px-4 py-5 sm:p-7">
      <h1 className="text-2xl font-bold tracking-tight">Dashboard</h1>
      <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
        {Object.entries(counts).map(([label, count]) => (
          <div key={label} className="rounded-lg border bg-card p-5">
            <p className="text-2xl font-bold">{count}</p>
            <p className="text-sm capitalize text-muted-foreground">
              {label.replace("Count", "")}
            </p>
          </div>
        ))}
      </div>
      <section className="rounded-lg border bg-card p-5">
        <h2 className="font-semibold">Library storage</h2>
        <p className="my-3 text-sm text-muted-foreground">
          {syncStatus?.error
            ? "Sync paused. Your library is available locally."
            : syncStatus?.state === "synced"
              ? "Synced to server"
              : syncStatus?.state === "pending"
                ? "Saved locally. Sync pending."
                : "Stored locally"}
        </p>
        <div className="flex flex-wrap items-center gap-4 text-sm">
          {syncStatus?.state !== "local_only" && (
            <Button
              onClick={() =>
                void synchronize()
                  .then(refresh)
                  .catch(error => toast.error(String(error)))
              }
            >
              Sync now
            </Button>
          )}
          <Link className="underline" href="/settings">
            Connection settings
          </Link>
          <Link className="underline" href="/transfer">
            Import and export
          </Link>
        </div>
      </section>
      <section className="rounded-lg border bg-card p-5">
        <h2 className="font-semibold">Server backups</h2>
        {!backups.length && (
          <p className="mt-3 text-sm">
            {list ? "No backups on this server." : "No server backups loaded."}
          </p>
        )}
        {backups.map(backup => (
          <div
            key={backup.id}
            className="flex flex-wrap items-center justify-between gap-2 border-b py-3"
          >
            <span>
              {new Date(backup.createdAt).toLocaleString()} · {backup.reason}
            </span>
            <Button
              disabled={busy}
              variant="outline"
              onClick={() => void download(backup.id)}
            >
              Download backup
            </Button>
            <Button
              disabled={busy}
              variant="outline"
              onClick={() => void restore(backup.id)}
            >
              Restore backup
            </Button>
          </div>
        ))}
      </section>
    </main>
  );
}
