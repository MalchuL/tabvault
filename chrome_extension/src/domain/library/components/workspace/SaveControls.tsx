import { BookmarkPlus } from "lucide-react";
import { useId, useRef, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import {
  capturableTabs,
  type SaveTabsRequest,
  type SaveTabsResult,
} from "@/extension/tab-capture";
import { useLibrary } from "../../library-context";
import { UNASSIGNED_QUICK_SAVE } from "../../operations";
import { isShortcutMatch } from "../../shortcuts";
import { CollectionColorPicker } from "../collections/CollectionColorPicker";
import { CollectionChoices, SaveCollectionMenu } from "./SaveCollectionMenu";

export type SaveDialogOptions = {
  closeAfterSave: boolean;
  collectionsOnly: boolean;
};

type SaveControlsProps = {
  tabs: chrome.tabs.Tab[];
  groups: chrome.tabGroups.TabGroup[];
  name?: string;
  color?: string;
  scope?: "window" | "group" | "selection" | "tab";
  initialDialog?: SaveDialogOptions;
};

type SaveDestination = Exclude<
  SaveTabsRequest["destination"],
  { kind: "auto" | "session" | "window" }
>;
type ExistingDestination = Extract<SaveDestination, { kind: "existing" }>;
type SplitCollection = Extract<
  SaveDestination,
  { kind: "split" }
>["groups"][number];

type SaveDraft = {
  tabs: chrome.tabs.Tab[];
  kind: SaveDestination["kind"] | "unassigned";
  name: string;
  color?: string;
  groupId?: string | null;
  closeAfterSave: boolean;
};

/** Prepare a new save dialog for the exact scope at the time it opens. @param {SaveControlsProps} scope - Selection and default collection details. @returns {SaveDraft} Initial destination and close preference. */
function createDraft(scope: SaveControlsProps): SaveDraft {
  const timestamp = new Intl.DateTimeFormat("sv-SE", {
    dateStyle: "short",
    timeStyle: "short",
  }).format(new Date());
  const group = scope.groups.find(
    group =>
      scope.tabs.length > 0 && scope.tabs.every(tab => tab.groupId === group.id)
  );
  return {
    tabs: scope.tabs,
    kind:
      !scope.initialDialog?.collectionsOnly &&
      capturableTabs(scope.tabs).length === 1
        ? "unassigned"
        : "new",
    name: scope.name?.trim() || group?.title?.trim() || `Window ${timestamp}`,
    color: scope.color ?? group?.color,
    closeAfterSave: scope.initialDialog?.closeAfterSave ?? false,
  };
}

/** Build split collections in scope order, retaining the ungrouped tabs of each window. @param {SaveDraft} draft - Dialog scope and default name. @param {chrome.tabGroups.TabGroup[]} groups - Chrome group metadata. @returns {SplitCollection[]} Nonempty split destinations. */
function splitCollections(
  draft: SaveDraft,
  groups: chrome.tabGroups.TabGroup[]
): SplitCollection[] {
  const collections = new Map<string, SplitCollection>();
  for (const tab of capturableTabs(draft.tabs)) {
    const key = `${tab.windowId}:${tab.groupId}`;
    const existing = collections.get(key);
    if (existing) {
      existing.tabIds.push(tab.id);
    } else {
      const group = groups.find(group => group.id === tab.groupId);
      collections.set(key, {
        tabIds: [tab.id],
        name:
          group?.title?.trim() ||
          (group ? `Chrome group ${group.id}` : `${draft.name} — ungrouped`),
        color: group?.color,
      });
    }
  }
  return Array.from(collections.values());
}

/** Announce committed counts and offer the worker's one-time restore action. @param {SaveTabsResult} result - Counts and optional token returned after capture. @returns {void} Displays a notification that survives source row removal. */
function announceSave(result: SaveTabsResult) {
  const {
    savedCount = 0,
    closedCount = 0,
    skippedCount = 0,
    undoToken,
    warning,
  } = result;
  const message = [
    `Saved ${savedCount} ${savedCount === 1 ? "tab" : "tabs"}`,
    closedCount ? `closed ${closedCount}` : "",
    skippedCount ? `skipped ${skippedCount}` : "",
  ]
    .filter(Boolean)
    .join(" · ");
  if (!undoToken || !closedCount) {
    if (warning) toast.warning(message, { description: warning });
    else toast.success(message);
    return;
  }
  const duration = 10_000;
  const expiresAt = Date.now() + duration;
  const notification = toast.success(message, {
    duration,
    action: {
      label: "Undo",
      onClick: async () => {
        try {
          if (Date.now() >= expiresAt) throw new Error("Undo has expired");
          const restored = (await chrome.runtime.sendMessage({
            type: "TABVAULT_UNDO_CLOSE",
            undoToken,
          })) as SaveTabsResult | undefined;
          if (!restored?.success)
            throw new Error(restored?.error || "Could not restore closed tabs");
          toast.success("Closed tabs restored");
        } catch (error) {
          toast.error(
            error instanceof Error
              ? error.message
              : "Could not restore closed tabs"
          );
        }
      },
    },
  });
  // Sonner pauses its timer on hover, but the worker's token still expires.
  window.setTimeout(() => toast.dismiss(notification), duration);
}

/**
 * Save the supplied browser scope by explicit dialog or menu action.
 * The worker persists and optionally closes tabs. The dialog keeps the scope
 * from the opening gesture so a live list update cannot add tabs to the request.
 * @param {SaveControlsProps} props - Exact browser tabs, Chrome groups, and optional dialog defaults.
 * @returns {React.JSX.Element} Save triggers and the destination dialog.
 */
export function SaveControls({
  tabs,
  groups,
  name,
  color,
  scope,
  initialDialog,
}: SaveControlsProps) {
  const label = scope
    ? {
        window: "Save window",
        group: "Save group",
        selection: "Save selected",
        tab: "Save to…",
      }[scope]
    : "Save tabs";
  const { vault } = useLibrary();
  const [draft, setDraft] = useState<SaveDraft | null>(() =>
    initialDialog
      ? createDraft({ tabs, groups, name, color, initialDialog })
      : null
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const inFlight = useRef(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const menuTrigger = useRef<HTMLButtonElement>(null);
  const fieldId = useId();
  const eligible = capturableTabs(draft?.tabs ?? tabs);
  const skipped = (draft?.tabs ?? tabs).length - eligible.length;
  const split = draft ? splitCollections(draft, groups) : [];

  /** Count matching source URLs, including records in other collections. @param {chrome.tabs.Tab[]} source - Exact source scope. @returns {number} Source tabs already present in the library. */
  const duplicateCount = (source: chrome.tabs.Tab[]) => {
    const storedUrls = new Set(vault.library.tabs.map(tab => tab.content.url));
    return capturableTabs(source).filter(tab => storedUrls.has(tab.url)).length;
  };
  const duplicates = draft ? duplicateCount(draft.tabs) : 0;

  /** Submit once and keep failed dialog drafts available for retry. @param {Pick<SaveDraft, "tabs" | "closeAfterSave">} request - Snapshot and close preference. @param {SaveTabsRequest["destination"]} destination - Collection placement requested by the user. @returns {Promise<void>} Resolves after handling the worker response. */
  async function save(
    request: Pick<SaveDraft, "tabs" | "closeAfterSave">,
    destination: SaveTabsRequest["destination"]
  ) {
    if (inFlight.current) return;
    inFlight.current = true;
    setSaving(true);
    setError("");
    try {
      const result = (await chrome.runtime.sendMessage({
        type: "TABVAULT_SAVE_TABS",
        tabs: request.tabs,
        destination,
        closeAfterSave: request.closeAfterSave,
      })) as SaveTabsResult | undefined;
      if (!result?.success)
        throw new Error(result?.error || "Could not save tabs");
      setDraft(null);
      announceSave(result);
    } catch (failure) {
      const message =
        failure instanceof Error ? failure.message : "Could not save tabs";
      if (draft) setError(message);
      else toast.error(message);
    } finally {
      inFlight.current = false;
      setSaving(false);
    }
  }

  /** Start a dialog or apply a quick destination with the source tabs left open. @param {ExistingDestination | { kind: "new" } | undefined} destination - Explicit menu choice, or undefined to use the default for this scope. @returns {void} Opens a dialog when details or confirmation are needed. */
  function chooseDestination(
    destination?: ExistingDestination | { kind: "new" }
  ) {
    const next = createDraft({ tabs, groups, name, color });
    if (destination?.kind === "existing" && !duplicateCount(tabs)) {
      void save(next, destination);
    } else {
      setError("");
      setDraft(destination ? { ...next, ...destination } : next);
    }
  }

  const destination: SaveDestination | undefined =
    draft?.kind === "unassigned"
      ? UNASSIGNED_QUICK_SAVE
      : draft?.kind === "new" && draft.name.trim()
        ? { kind: "new", name: draft.name.trim(), color: draft.color }
        : draft?.kind === "existing" && draft.groupId !== undefined
          ? { kind: "existing", groupId: draft.groupId }
          : draft?.kind === "split" && split.length > 1
            ? { kind: "split", groups: split }
            : undefined;

  return (
    <div
      className="flex flex-wrap items-center gap-1"
      onKeyDownCapture={event => {
        if (
          ["Enter", " "].includes(event.key) &&
          !(event.target instanceof HTMLInputElement) &&
          !isShortcutMatch(event.nativeEvent, event.key)
        ) {
          event.preventDefault();
          event.stopPropagation();
        }
      }}
    >
      {scope !== "tab" && (
        <Button
          ref={trigger}
          type="button"
          size="icon"
          className="size-6 text-muted-foreground"
          variant="ghost"
          aria-label={label}
          title={label}
          disabled={saving || !eligible.length}
          onClick={() => {
            if (scope === "window")
              void save({ tabs, closeAfterSave: false }, { kind: "window" });
            else chooseDestination();
          }}
        >
          <BookmarkPlus className="size-3.5" />
        </Button>
      )}
      <SaveCollectionMenu
        triggerRef={menuTrigger}
        disabled={saving || !eligible.length}
        singleTab={eligible.length === 1}
        onChoose={groupId =>
          chooseDestination(
            groupId === undefined
              ? { kind: "new" }
              : { kind: "existing", groupId }
          )
        }
      />
      <Dialog
        open={draft !== null}
        onOpenChange={open => {
          if (!open && !inFlight.current) setDraft(null);
        }}
      >
        {draft && (
          <DialogContent
            className="max-h-[90vh] overflow-y-auto"
            onCloseAutoFocus={event => {
              event.preventDefault();
              (trigger.current ?? menuTrigger.current)?.focus();
            }}
          >
            <DialogTitle>Save tabs to TabVault</DialogTitle>
            <DialogDescription>
              Will save {eligible.length}{" "}
              {eligible.length === 1 ? "tab" : "tabs"}.
              {skipped > 0 &&
                ` Skipping ${skipped} browser or unsupported pages.`}
            </DialogDescription>
            <fieldset disabled={saving} className="grid gap-3">
              <Label htmlFor={`${fieldId}-destination`}>Destination</Label>
              <NativeSelect
                id={`${fieldId}-destination`}
                value={draft.kind}
                onChange={event =>
                  setDraft({
                    ...draft,
                    kind: event.target.value as SaveDraft["kind"],
                  })
                }
              >
                {!initialDialog?.collectionsOnly && eligible.length === 1 && (
                  <option value="unassigned">Unassigned</option>
                )}
                <option value="new">New collection</option>
                <option value="existing">Existing collection</option>
                {split.length > 1 && (
                  <option value="split">One collection per Chrome group</option>
                )}
              </NativeSelect>
              {draft.kind === "new" && (
                <div className="grid gap-2">
                  <Label htmlFor={`${fieldId}-name`}>Collection name</Label>
                  <div className="flex gap-2">
                    <Input
                      id={`${fieldId}-name`}
                      value={draft.name}
                      onChange={event =>
                        setDraft({ ...draft, name: event.target.value })
                      }
                    />
                    <CollectionColorPicker
                      name={draft.name || "new collection"}
                      color={draft.color}
                      onChange={color => setDraft({ ...draft, color })}
                    />
                  </div>
                </div>
              )}
              {draft.kind === "existing" && (
                <CollectionChoices
                  includeUnassigned={!initialDialog?.collectionsOnly}
                  selected={draft.groupId}
                  onChoose={groupId => setDraft({ ...draft, groupId })}
                />
              )}
              {draft.kind === "split" && (
                <ul className="max-h-32 list-disc overflow-y-auto pl-5 text-sm">
                  {split.map(group => (
                    <li key={group.tabIds[0]}>
                      {group.name} ({group.tabIds.length})
                    </li>
                  ))}
                </ul>
              )}
              <Label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={draft.closeAfterSave}
                  onChange={event =>
                    setDraft({ ...draft, closeAfterSave: event.target.checked })
                  }
                />
                Close saved tabs after saving
              </Label>
            </fieldset>
            {duplicates > 0 && (
              <p role="status" className="text-sm">
                {duplicates} {duplicates === 1 ? "tab is" : "tabs are"} already
                in the library.
              </p>
            )}
            {error && (
              <p role="alert" className="text-sm text-destructive">
                {error}
              </p>
            )}
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                disabled={saving}
                onClick={() => setDraft(null)}
              >
                Cancel
              </Button>
              <Button
                type="button"
                disabled={saving || !destination || !eligible.length}
                onClick={() => {
                  if (destination) void save(draft, destination);
                }}
              >
                {saving
                  ? "Saving…"
                  : duplicates
                    ? "Save anyway"
                    : draft.closeAfterSave
                      ? "Save and close tabs"
                      : "Save tabs"}
              </Button>
            </DialogFooter>
          </DialogContent>
        )}
      </Dialog>
    </div>
  );
}
