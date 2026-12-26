import { Eraser, Eye, EyeOff, RefreshCw, Server, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { StorageMode } from "@/domain/server/browserStorage";
import { LIBRARY_REFRESH_INTERVALS } from "@/domain/library/codec";

/** Storage mode state for StorageConnectionPanelProps. */
type StorageConnectionPanelStorage = {
  storageMode: StorageMode;
  onStorageModeChange: (mode: StorageMode) => void;
};
/** Feedback shared by the connection form and its notification. */
export type ConnectionCheckResult = {
  type: "success" | "warning" | "error";
  message: string;
};
/** Storage and server connection state for StorageConnectionPanelProps. */
type StorageConnectionPanelConnection = {
  dirty: boolean;
  busy: boolean;
  checkResult?: ConnectionCheckResult;
  onSave: () => void;
  onCheck: () => void;
};
/** Server credentials for StorageConnectionPanelProps. */
type StorageConnectionPanelCredentials = {
  serverUrl: string;
  apiKey: string;
  showApiKey: boolean;
  onServerUrlChange: (url: string) => void;
  onApiKeyChange: (key: string) => void;
  onToggleApiKey: () => void;
};
type StorageConnectionPanelProps = {
  storage: StorageConnectionPanelStorage;
  connection: StorageConnectionPanelConnection;
  credentials: StorageConnectionPanelCredentials;
};

/**
 * Show storage mode and the optional server connection form.
 * Credentials are displayed only in backend mode; saving and connectivity checks belong to Settings.
 * @param {StorageConnectionPanelProps} props - Display values and callbacks supplied by the owner.
 * @returns {React.ReactElement} Storage selection and optional connection form.
 */
export function StorageConnectionPanel({
  storage: { storageMode, onStorageModeChange },
  connection: { dirty, busy, checkResult, onSave, onCheck },
  credentials: {
    serverUrl,
    apiKey,
    showApiKey,
    onServerUrlChange,
    onApiKeyChange,
    onToggleApiKey,
  },
}: StorageConnectionPanelProps) {
  const isBackendMode = storageMode === "backend";
  const checkFailed = checkResult?.type === "error";
  return (
    <section className="min-w-0 rounded-lg border bg-card p-5">
      <h2 className="flex items-center gap-2 font-semibold">
        <Server className="size-4" /> Storage and sync
      </h2>
      <fieldset disabled={busy} className="mt-4 min-w-0">
        <legend className="text-sm font-medium">Storage mode</legend>
        <div className="mt-2 grid grid-cols-2 gap-1 rounded-lg bg-muted p-1">
          {(
            [
              ["local", "Local only"],
              ["backend", "Backend preferred"],
            ] as const
          ).map(([mode, label]) => (
            <Button
              variant="ghost"
              key={mode}
              type="button"
              onClick={() => onStorageModeChange(mode)}
              aria-pressed={storageMode === mode}
              className="h-auto min-h-9 whitespace-normal border border-transparent px-1 text-[13px] text-muted-foreground aria-pressed:border-primary aria-pressed:bg-accent aria-pressed:font-semibold aria-pressed:text-accent-foreground"
            >
              {label}
            </Button>
          ))}
        </div>
        <p className="mt-2 text-sm leading-5 text-muted-foreground">
          {isBackendMode
            ? "Save changes in this browser first, then sync them with your server."
            : "Keep tabs and collections in this browser profile."}
        </p>
        {isBackendMode && (
          <>
            <label
              htmlFor="server-url"
              className="mt-5 block text-sm font-medium"
            >
              API endpoint
            </label>
            <Input
              id="server-url"
              type="url"
              autoCapitalize="off"
              spellCheck={false}
              value={serverUrl}
              onChange={event => onServerUrlChange(event.target.value)}
              className="mt-1.5"
            />
            <label
              htmlFor="server-key"
              className="mt-4 block text-sm font-medium"
            >
              API key
            </label>
            <div className="relative mt-1.5">
              <Input
                id="server-key"
                value={apiKey}
                onChange={event => onApiKeyChange(event.target.value)}
                type={showApiKey ? "text" : "password"}
                autoComplete="off"
                spellCheck={false}
                className="pr-10"
              />
              <Button
                variant="ghost"
                size="icon"
                type="button"
                onClick={onToggleApiKey}
                aria-label={showApiKey ? "Hide API key" : "Show API key"}
                aria-pressed={showApiKey}
                className="absolute inset-y-0 right-0 text-muted-foreground"
              >
                {showApiKey ? <EyeOff /> : <Eye />}
              </Button>
            </div>
          </>
        )}
        <div className="mt-5 flex flex-wrap gap-2">
          <Button onClick={onSave}>
            {isBackendMode ? "Save & check" : "Save"}
          </Button>
          {isBackendMode && (
            <Button variant="outline" onClick={onCheck}>
              Check now
            </Button>
          )}
        </div>
      </fieldset>
      {dirty && !checkResult && (
        <p className="mt-3 text-sm text-muted-foreground">
          {isBackendMode
            ? "Save this connection to use it for sync and recovery."
            : "Save to stop syncing with the server."}
        </p>
      )}
      {checkResult && (
        <p
          role={checkFailed ? "alert" : "status"}
          className={`mt-3 text-sm [overflow-wrap:anywhere] ${checkFailed ? "text-destructive" : "text-foreground"}`}
        >
          {checkResult.message}
        </p>
      )}
    </section>
  );
}

type LibraryRefreshPanelProps = {
  refreshInterval: number;
  synced: boolean;
  disabled: boolean;
  onIntervalChange: (seconds: number) => void;
  onRefresh: () => void;
};

/**
 * Show the last saved connection's sync result and allow explicit retry.
 * @param {LibraryRefreshPanelProps} props - Interval, availability and settings callbacks.
 * @returns {React.ReactElement} Scheduled and manual library refresh actions.
 */
export function LibraryRefreshPanel({
  refreshInterval,
  synced,
  disabled,
  onIntervalChange,
  onRefresh,
}: LibraryRefreshPanelProps) {
  return (
    <section className="rounded-lg border bg-card p-5">
      <h2 className="flex flex-wrap items-center gap-2 font-semibold">
        <RefreshCw className="size-4" /> Library refresh
        {synced && (
          <span
            role="status"
            className="rounded-md bg-[#e6f0e5] px-2 py-1 text-xs text-[#2c5a38]"
          >
            Synced to server
          </span>
        )}
      </h2>
      <p className="mt-3 text-sm text-muted-foreground">
        Check for changes from other devices. Local edits still sync when
        automatic refresh is off.
      </p>
      <div
        role="group"
        aria-label="Automatic refresh interval"
        className="my-4 flex flex-wrap gap-1.5"
      >
        {LIBRARY_REFRESH_INTERVALS.map(({ seconds, label }) => (
          <Button
            variant="outline"
            size="sm"
            key={seconds}
            disabled={disabled}
            onClick={() => onIntervalChange(seconds)}
            aria-pressed={refreshInterval === seconds}
            className="flex-1 px-2 aria-pressed:border-primary aria-pressed:bg-accent aria-pressed:text-accent-foreground"
          >
            {label}
          </Button>
        ))}
      </div>
      <Button variant="outline" onClick={onRefresh} disabled={disabled}>
        Refresh library now
      </Button>
    </section>
  );
}

type ClearDataPanelProps = {
  isBackendMode: boolean;
  pendingClear: "browser" | "server" | "both" | null;
  busy: boolean;
  unsaved: boolean;
  onPendingClearChange: (target: "browser" | "server" | "both" | null) => void;
  onConfirmClear: () => void;
};

/**
 * Show library clearing choices and the required confirmation.
 * Selecting a store only requests confirmation; clearing runs through the confirmed parent callback.
 * @param {ClearDataPanelProps} props - Display values and callbacks supplied by the owner.
 * @returns {React.ReactElement} Store choices and any pending clear confirmation.
 */
export function ClearDataPanel({
  isBackendMode,
  pendingClear,
  busy,
  unsaved,
  onPendingClearChange,
  onConfirmClear,
}: ClearDataPanelProps) {
  return (
    <section className="rounded-lg border bg-card p-5">
      <h2 className="flex items-center gap-2 font-semibold">
        <Trash2 className="size-4 text-destructive" /> Clear data
      </h2>
      <p className="mt-3 max-w-3xl text-sm leading-5 text-muted-foreground">
        {isBackendMode
          ? "Clear saved tabs and collections from one or both locations. Clearing the server creates a backup. Your connection settings stay in place."
          : "Remove saved tabs and collections from this profile. Storage settings stay in place."}
      </p>
      <div className="mt-4 flex flex-wrap gap-2">
        <Button
          variant="outline"
          disabled={busy}
          onClick={() => onPendingClearChange("browser")}
        >
          <Eraser /> Clear browser library
        </Button>
        {isBackendMode && (
          <>
            <Button
              variant="outline"
              disabled={busy}
              onClick={() => onPendingClearChange("server")}
            >
              <Server /> Clear server library
            </Button>
            <Button
              variant="outline"
              disabled={busy}
              className="text-destructive hover:bg-[#fff0ea]"
              onClick={() => onPendingClearChange("both")}
            >
              <Trash2 /> Clear both
            </Button>
          </>
        )}
      </div>
      {pendingClear && (
        <div className="mt-5 rounded-lg border border-[#e8cfc4] bg-[#fff7f3] p-4">
          <p className="text-sm font-bold text-[#8a3a28]">
            {pendingClear === "both"
              ? "Clear this browser and the server library?"
              : pendingClear === "server"
                ? "Clear every tab and collection on the server?"
                : "Clear every tab and collection in this browser?"}
          </p>
          <p className="mt-2 text-sm leading-5 text-[#7a5348]">
            This cannot be undone from Settings
            {pendingClear !== "browser"
              ? ", though the server keeps a timestamped backup."
              : "."}
          </p>
          {unsaved && pendingClear !== "browser" && (
            <p role="status" className="mt-2 text-sm">
              Save the connection before clearing server data.
            </p>
          )}
          <div className="mt-4 flex flex-wrap gap-2">
            <Button
              variant="destructive"
              onClick={onConfirmClear}
              disabled={busy || (unsaved && pendingClear !== "browser")}
            >
              Confirm clear
            </Button>
            <Button
              variant="ghost"
              disabled={busy}
              onClick={() => onPendingClearChange(null)}
            >
              Cancel
            </Button>
          </div>
        </div>
      )}
    </section>
  );
}
