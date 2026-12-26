import { Pencil, Plus, X } from "lucide-react";
import { useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { toast } from "sonner";
import { IconButton } from "@/components/shared/IconButton";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { renameLiveWindow } from "@/extension/live-tabs";
import { groupColorSwatch } from "../../collectionColor";
import type { OpenTabsRow } from "../../openTabs";
import { isShortcutMatch } from "../../shortcuts";
import { OpenTabsAction } from "./OpenTabsAction";
import { SaveControls } from "./SaveControls";

type WindowRow = Extract<OpenTabsRow, { kind: "window" }>;

type OpenTabsHeadingProps = {
  row: Exclude<OpenTabsRow, { kind: "tab" }>;
  selectedIds: ReadonlySet<number>;
  onSelect: (ids: number[], select: boolean) => void;
  showWindowActions?: boolean;
};

/**
 * Render a browser scope's title and controls, with inline editing for windows.
 * @param {OpenTabsHeadingProps} props - Full browser scope, even when search hides some members.
 * @returns {React.ReactElement} Scope heading and controls.
 */
export function OpenTabsHeading({
  row,
  selectedIds,
  onSelect,
  showWindowActions = true,
}: OpenTabsHeadingProps) {
  const [initialName, setInitialName] = useState<string | null>(null);
  const editing = initialName !== null;
  const [saving, setSaving] = useState(false);
  const nameInput = useRef<HTMLInputElement>(null);
  const renameButton = useRef<HTMLButtonElement>(null);
  const restoreRenameFocus = useRef(false);
  const ids = row.tabs.map(tab => tab.id);
  const checked = ids.every(id => selectedIds.has(id));
  const checkedState =
    checked || (ids.some(id => selectedIds.has(id)) ? "indeterminate" : false);
  const isWindow = row.kind === "window";
  const color = isWindow ? undefined : row.groups[0].color;
  const Heading = isWindow ? "h2" : "h3";
  const currentLabel = isWindow && row.name.current;
  const displayTitle = currentLabel
    ? `Current window · ${row.title}`
    : row.title;

  useLayoutEffect(() => {
    if (editing) {
      nameInput.current?.focus();
      nameInput.current?.select();
    } else if (restoreRenameFocus.current) {
      restoreRenameFocus.current = false;
      if (document.activeElement === document.body)
        renameButton.current?.focus();
    }
  }, [editing]);

  /**
   * Commit a changed name on blur and keep the draft available if storage fails.
   * @param {string} value - Text in the editor when focus left it.
   * @returns {Promise<void>} Completion of the rename attempt.
   */
  async function saveName(value: string) {
    if (!isWindow || saving || initialName === null) return;
    const name = value.trim();
    try {
      if (name !== initialName.trim() && (name || row.name.custom)) {
        setSaving(true);
        await renameLiveWindow(row.window.id, name);
      }
      setInitialName(null);
    } catch (error) {
      if (
        restoreRenameFocus.current &&
        document.activeElement === document.body
      ) {
        nameInput.current?.focus();
      }
      restoreRenameFocus.current = false;
      toast.error("Could not rename window", {
        description: error instanceof Error ? error.message : undefined,
      });
    } finally {
      setSaving(false);
    }
  }

  /**
   * Confirm or cancel the edit without consuming input method composition.
   * @param {KeyboardEvent<HTMLInputElement>} event - Key press in the name field.
   */
  function handleNameKey(event: KeyboardEvent<HTMLInputElement>) {
    const commit = isShortcutMatch(event.nativeEvent, "Enter");
    const cancel = isShortcutMatch(event.nativeEvent, "Escape");
    if (!commit && !cancel) return;
    event.preventDefault();
    event.stopPropagation();
    if (saving) return;
    restoreRenameFocus.current = true;
    if (cancel) event.currentTarget.value = event.currentTarget.defaultValue;
    event.currentTarget.blur();
  }

  return (
    <div
      className={`flex h-full items-center gap-1.5 border-b border-border px-1.5 ${isWindow ? "bg-muted" : "bg-[#f9f7f1] pl-4"}`}
    >
      <Checkbox
        className="size-4"
        checked={checkedState}
        aria-label={`Select all tabs in ${row.title}`}
        onCheckedChange={() => onSelect(ids, !checked)}
      />
      {color && (
        <span
          className="size-2.5 shrink-0 rounded-full"
          aria-label={color}
          role="img"
          style={{ backgroundColor: groupColorSwatch(color) }}
        />
      )}
      {editing && isWindow ? (
        <>
          {currentLabel && (
            <span className="shrink-0 text-xs font-semibold max-[440px]:sr-only">
              Current window
            </span>
          )}
          <Input
            ref={nameInput}
            className="h-6 min-w-0 flex-1 px-1.5 text-xs md:text-xs"
            aria-label="Window name"
            title="Leave blank to restore the default name"
            placeholder={row.name.fallback}
            defaultValue={initialName}
            readOnly={saving}
            onBlur={event => void saveName(event.currentTarget.value)}
            onKeyDown={handleNameKey}
          />
        </>
      ) : (
        <Heading
          aria-label={isWindow ? `${displayTitle} (${ids.length})` : undefined}
          className="flex min-w-0 flex-1 items-center gap-1 text-xs font-semibold"
        >
          {isWindow ? (
            <>
              <OpenTabsAction
                label={`Focus ${row.title.toLowerCase()}`}
                title={`Focus ${row.title}`}
                className="h-6 w-auto min-w-0 shrink justify-start gap-1 text-[length:inherit] font-semibold text-foreground hover:underline"
                action={async () => {
                  const { state } = await chrome.windows.get(row.window.id);
                  await chrome.windows.update(row.window.id, {
                    focused: true,
                    state: state === "minimized" ? "normal" : undefined,
                  });
                }}
              >
                {currentLabel && (
                  <span className="shrink-0">
                    Current<span className="max-[440px]:hidden"> window</span> ·
                  </span>
                )}
                <span className="truncate">{row.title}</span>
              </OpenTabsAction>
              <IconButton
                ref={renameButton}
                label={`Rename ${row.title.toLowerCase()}`}
                title="Edit window name in TabVault"
                className="h-6 w-8"
                onClick={() => setInitialName(row.name.custom ?? "")}
              >
                <Pencil className="size-3.5" aria-hidden="true" />
              </IconButton>
            </>
          ) : (
            <span className="truncate" title={row.title}>
              {row.title}
            </span>
          )}
          <span className="shrink-0 font-normal text-muted-foreground">
            ({ids.length})
          </span>
        </Heading>
      )}
      {isWindow ? (
        showWindowActions && <OpenTabsWindowActions row={row} />
      ) : (
        <SaveControls
          tabs={row.tabs}
          groups={row.groups}
          name={row.groups[0].title}
          color={color}
          scope="group"
        />
      )}
    </div>
  );
}

/**
 * Render the browser and capture actions for the entire window.
 * @param {{ row: WindowRow }} props - Window and its complete tab and group membership.
 * @returns {React.ReactElement} Action buttons in keyboard navigation order.
 */
export function OpenTabsWindowActions({ row }: { row: WindowRow }) {
  const title = row.title.toLowerCase();
  return (
    <>
      <OpenTabsAction
        label={`New tab in ${title}`}
        action={() =>
          chrome.tabs.create({ windowId: row.window.id, active: false })
        }
      >
        <Plus className="size-3.5" />
      </OpenTabsAction>
      <SaveControls
        tabs={row.tabs}
        groups={row.groups}
        scope="window"
        name={row.name.custom}
      />
      <OpenTabsAction
        label={`Close ${title}`}
        title={`Close ${title} and all ${row.tabs.length} tabs`}
        action={() => chrome.windows.remove(row.window.id)}
      >
        <X className="size-3.5" />
      </OpenTabsAction>
    </>
  );
}
