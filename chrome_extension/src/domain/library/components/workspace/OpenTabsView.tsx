import {
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  Clock,
  ChevronDown,
  ChevronUp,
  Copy,
  ExternalLink,
  Filter,
  Grid2X2,
  List,
  Moon,
  Pin,
  PinOff,
  Search,
  X,
  XCircle,
} from "lucide-react";
import { DragDropProvider } from "@dnd-kit/react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { isExtensionContext } from "@/extension/bridge";
import { watchLiveTabs, type LiveTabsSnapshot } from "@/extension/live-tabs";
import { useLibrary } from "../../library-context";
import {
  discardableOpenTabs,
  duplicateTabIds,
  openTabsRows,
  openTabRange,
  openTabSearch,
  recentTabIds,
  type OpenTab,
} from "../../openTabs";
import { OpenTabsAction } from "./OpenTabsAction";
import { OpenTabsBlock, type OpenTabsScroll } from "./OpenTabsBlock";
import { OpenTabsList } from "./OpenTabsList";
import { SaveControls } from "./SaveControls";
import { useOpenTabDrag } from "./useOpenTabDrag";

const VIEW_KEY = "tabvault.openTabsView";

/**
 * Open in Block view unless this browser profile explicitly saved List view.
 * @returns {boolean} Whether the popup should open in Block view.
 */
function readBlockView() {
  try {
    return localStorage.getItem(VIEW_KEY) !== "list";
  } catch {
    return true;
  }
}

/**
 * Retain a layout's position while the other layout is mounted.
 * @returns {OpenTabsScroll} Popup-local scroll and search position.
 */
function createScrollMemory(): OpenTabsScroll {
  let position: ReturnType<OpenTabsScroll["read"]> = { top: 0 };
  return {
    read: () => position,
    update: patch => {
      position = { ...position, ...patch };
    },
  };
}

/**
 * Show browser tabs and route user-initiated saves to the shared destination controls.
 * @returns {React.ReactElement} Open Tabs workspace or browser availability status.
 */
export default function OpenTabsView() {
  const { onScrollCapture, ...drag } = useOpenTabDrag();
  const { vault } = useLibrary();
  const headingId = useId();
  const searchInput = useRef<HTMLInputElement>(null);
  const workspace = useRef<HTMLElement>(null);
  const available =
    isExtensionContext() &&
    Boolean(chrome.tabs && chrome.tabGroups && chrome.windows);
  const [snapshot, setSnapshot] = useState<LiveTabsSnapshot>();
  const [failed, setFailed] = useState(false);
  const [blockView, setBlockView] = useState(readBlockView);
  const [query, setQuery] = useState("");
  const [navigation, setNavigation] = useState<{ id: number }>();
  const lastNavigation = useRef(navigation);
  const [matchesOnly, setMatchesOnly] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<number>>(() => new Set());
  const anchor = useRef<number>(undefined);
  const [listScroll] = useState(createScrollMemory);
  const [blockScroll] = useState(createScrollMemory);
  const pattern = useMemo(() => openTabSearch(query), [query]);

  useEffect(() => {
    if (!available) return;
    return watchLiveTabs(
      next => {
        const ids = new Set(next.tabs.map(tab => tab.id));
        setSelectedIds(previous => {
          const remaining = [...previous].filter(id => ids.has(id));
          return remaining.length === previous.size
            ? previous
            : new Set(remaining);
        });
        setFailed(false);
        setSnapshot(next);
      },
      () => setFailed(true)
    );
  }, [available]);

  const rows = useMemo(
    () => (snapshot ? openTabsRows(snapshot, query, matchesOnly) : []),
    [snapshot, query, matchesOnly]
  );
  const matches = useMemo(
    () =>
      pattern
        ? rows.flatMap(row =>
            row.kind === "tab" && row.matchesSearch ? [row.tab.id] : []
          )
        : [],
    [rows, pattern]
  );
  const matchIndex = Math.max(0, matches.indexOf(navigation?.id ?? -1));
  const activeId = matches[matchIndex];
  const search = useMemo(
    () => (pattern ? { pattern, matchesOnly, activeId } : undefined),
    [pattern, matchesOnly, activeId]
  );
  const scroll = blockView ? blockScroll : listScroll;

  useLayoutEffect(() => {
    const focus =
      navigation !== undefined && navigation !== lastNavigation.current;
    lastNavigation.current = navigation;
    if (!focus && scroll.read().search === search) return;
    scroll.update({ search });
    if (search?.activeId === undefined) return;
    const target = workspace.current?.querySelector<HTMLButtonElement>(
      `[data-open-tab="${search.activeId}"]`
    );
    target?.scrollIntoView({ block: "nearest", inline: "nearest" });
    if (focus) target?.focus({ preventScroll: true });
  }, [navigation, scroll, search]);

  /** Cycle through matching tabs in browser order. @param {number} step - One position forward or backward. */
  function moveMatch(step: number) {
    if (!matches.length) return;
    const index = (matchIndex + step + matches.length) % matches.length;
    setNavigation({ id: matches[index] });
  }
  const savedUrls = useMemo(
    () => new Set(vault.library.tabs.map(tab => tab.content.url)),
    [vault.library.tabs]
  );
  const allTabs =
    snapshot?.tabs.filter(
      (tab): tab is OpenTab => tab.id !== undefined && tab.id >= 0
    ) ?? [];
  const selectedTabs = allTabs.filter(tab => selectedIds.has(tab.id));
  const hasSelection = selectedTabs.length > 0;
  const discardable = discardableOpenTabs(selectedTabs);
  const allPinned = hasSelection && selectedTabs.every(tab => tab.pinned);
  const sourceWindows = new Map(
    snapshot?.windows.map(window => [window.id, window.type])
  );
  const mixedPrivacy = selectedTabs.some(
    tab => tab.incognito !== selectedTabs[0]?.incognito
  );
  const hasPopupTab = selectedTabs.some(
    tab => sourceWindows.get(tab.windowId) === "popup"
  );

  /** Replace the selection with the result of an explicit picker action. @param {number[]} ids - IDs returned by the picker. @param {string} emptyMessage - Feedback when the picker finds no tabs. */
  function pickTabs(ids: number[], emptyMessage: string) {
    if (!ids.length) {
      toast.info(emptyMessage);
      return;
    }
    anchor.current = undefined;
    setQuery("");
    setNavigation(undefined);
    setMatchesOnly(false);
    setSelectedIds(new Set(ids));
  }

  /**
   * Toggle a scope as one selection change, preserving other selections.
   * @param {number[]} ids - Current browser tab IDs in the scope.
   * @param {boolean} select - Whether to add or remove the scope.
   */
  function updateSelection(ids: number[], select: boolean) {
    setSelectedIds(previous => {
      const next = new Set(previous);
      for (const id of ids) {
        if (select) next.add(id);
        else next.delete(id);
      }
      return next;
    });
  }

  /**
   * Toggle one tab or extend from the previous anchor through the visible row order.
   * @param {number} id - ID of the clicked browser tab.
   * @param {boolean} extend - Whether Shift requested a range.
   * @param {number | undefined} from - Focused tab before Shift-arrow navigation.
   */
  function selectTab(id: number, extend: boolean, from?: number) {
    const start = anchor.current ?? from ?? id;
    const ids = extend ? openTabRange(rows, start, id) : [id];
    anchor.current = extend ? start : id;
    updateSelection(ids, extend || !selectedIds.has(id));
  }

  const layoutProps = {
    rows,
    selectedIds,
    search,
    scroll,
    onSelectTab: selectTab,
    onSelectScope: updateSelection,
  };
  const layoutLabel = blockView
    ? "Switch to List view"
    : "Switch to Block view";

  return (
    <section
      ref={workspace}
      onScrollCapture={onScrollCapture}
      aria-labelledby={headingId}
      className="flex min-h-0 flex-1 flex-col gap-2"
      onKeyDownCapture={event => {
        const { key, target } = event;
        if (
          (key !== "ArrowUp" && key !== "ArrowDown") ||
          event.nativeEvent.isComposing ||
          event.shiftKey ||
          event.altKey ||
          event.ctrlKey ||
          event.metaKey ||
          !matches.length ||
          !(target instanceof HTMLElement) ||
          (target !== searchInput.current &&
            target.dataset.openTab === undefined)
        )
          return;
        event.preventDefault();
        event.stopPropagation();
        moveMatch(key === "ArrowUp" ? -1 : 1);
      }}
    >
      {!snapshot && (
        <h1 id={headingId} className="text-sm font-semibold">
          Open tabs
        </h1>
      )}
      {!available && (
        <p>Open Tabs is available in the TabVault browser extension.</p>
      )}
      {available && !snapshot && !failed && (
        <p role="status">Reading browser tabs…</p>
      )}
      {available && failed && (
        <p role="alert">Could not read the open browser tabs.</p>
      )}
      {snapshot && (
        <>
          <div className="flex flex-none flex-wrap items-center gap-x-3 gap-y-1">
            <div className="shrink-0">
              <h1
                id={headingId}
                className="text-[15px] leading-5 font-bold tracking-tight"
              >
                Open tabs
              </h1>
              <p className="text-xs leading-4 text-muted-foreground">
                All windows
              </p>
            </div>
            <div className="flex min-w-0 max-w-full items-center gap-1">
              <div className="relative min-w-0">
                <Search
                  aria-hidden="true"
                  className="pointer-events-none absolute start-2 top-1/2 size-3.5 -translate-y-1/2 text-primary"
                />
                <Input
                  ref={searchInput}
                  type="search"
                  className="h-7 w-[min(10rem,43vw)] max-w-full bg-card py-0 ps-7 pe-2 text-xs md:text-xs"
                  aria-label="Search open tabs"
                  placeholder="Title or URL"
                  value={query}
                  onChange={event => {
                    const value = event.target.value;
                    setQuery(value);
                    setNavigation(undefined);
                    if (!value.trim()) setMatchesOnly(false);
                  }}
                />
              </div>
              {search && (
                <div className="flex h-7 shrink-0 items-center rounded-md border border-border bg-card">
                  <output
                    aria-label="Matching tabs"
                    className="px-1.5 text-xs whitespace-nowrap tabular-nums"
                  >
                    {matches.length
                      ? `${matchIndex + 1} of ${matches.length}`
                      : "0 matches"}
                  </output>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    className="size-7"
                    aria-label="Previous match"
                    title="Previous match"
                    disabled={!matches.length}
                    onClick={() => moveMatch(-1)}
                  >
                    <ChevronUp className="size-4" />
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    className="size-7"
                    aria-label="Next match"
                    title="Next match"
                    disabled={!matches.length}
                    onClick={() => moveMatch(1)}
                  >
                    <ChevronDown className="size-4" />
                  </Button>
                </div>
              )}
              <Button
                type="button"
                variant={matchesOnly ? "secondary" : "outline"}
                size="icon-sm"
                className="size-7 shrink-0"
                aria-label="Show matching tabs only"
                title="Show matching tabs only"
                aria-pressed={matchesOnly}
                disabled={!search}
                onClick={() => setMatchesOnly(previous => !previous)}
              >
                <Filter className="size-4" />
              </Button>
              <Button
                type="button"
                variant="outline"
                size="icon-sm"
                className="size-7 shrink-0"
                aria-label={layoutLabel}
                title={layoutLabel}
                onClick={() => {
                  const next = !blockView;
                  setBlockView(next);
                  try {
                    localStorage.setItem(VIEW_KEY, next ? "block" : "list");
                  } catch {
                    // The popup can still switch layouts if storage is unavailable.
                  }
                }}
              >
                {blockView ? (
                  <List className="size-4" />
                ) : (
                  <Grid2X2 className="size-4" />
                )}
              </Button>
            </div>
            <div
              role="group"
              aria-label="Quick tab selection"
              className="ml-auto flex shrink-0 items-center gap-1"
            >
              <OpenTabsAction
                label="Select duplicate open tabs"
                className="h-7 w-auto gap-1 px-1.5 text-xs"
                title="Select duplicate open tabs, keeping the last-used copy"
                disabled={allTabs.length < 2}
                action={() =>
                  pickTabs(duplicateTabIds(allTabs), "No duplicate open URLs")
                }
              >
                <Copy className="size-3.5" />
                Duplicates
              </OpenTabsAction>
              <OpenTabsAction
                label="Select recent tabs"
                className="h-7 w-auto gap-1 px-1.5 text-xs"
                title="Select tabs used in the last 15 minutes"
                disabled={!allTabs.length}
                action={() =>
                  pickTabs(
                    recentTabIds(allTabs, Date.now()),
                    "No tabs used in the last 15 minutes"
                  )
                }
              >
                <Clock className="size-3.5" />
                Recent
              </OpenTabsAction>
            </div>
          </div>
          {search && !matches.length && (
            <p className="text-xs text-muted-foreground" role="status">
              No matching open tabs.
            </p>
          )}
          <div
            role="group"
            aria-label="Tab selection actions"
            className={
              hasSelection
                ? "flex flex-none flex-wrap items-center gap-x-0.5 rounded-md bg-accent px-2 py-1 text-accent-foreground"
                : "sr-only"
            }
          >
            <span
              role="status"
              className="mr-1.5 text-xs text-muted-foreground tabular-nums"
            >
              {selectedTabs.length} selected
            </span>
            {hasSelection && (
              <>
                <OpenTabsAction
                  label={
                    allPinned ? "Unpin selected tabs" : "Pin selected tabs"
                  }
                  action={() =>
                    applyToTabs(
                      selectedTabs.filter(tab => tab.pinned !== !allPinned),
                      tab => chrome.tabs.update(tab.id, { pinned: !allPinned })
                    )
                  }
                >
                  {allPinned ? (
                    <PinOff className="size-3.5" />
                  ) : (
                    <Pin className="size-3.5" />
                  )}
                </OpenTabsAction>
                <OpenTabsAction
                  label="Discard selected tabs"
                  title="Discard selected inactive tabs to free memory"
                  disabled={!discardable.length}
                  action={() =>
                    applyToTabs(discardable, async tab => {
                      if (!(await chrome.tabs.discard(tab.id)))
                        throw new Error("Chrome could not discard the tab");
                    })
                  }
                >
                  <Moon className="size-3.5" />
                </OpenTabsAction>
                <OpenTabsAction
                  label="Move selected tabs to a new window"
                  title={
                    mixedPrivacy
                      ? "Move regular or incognito tabs separately"
                      : hasPopupTab
                        ? "Chrome can only move tabs from normal windows"
                        : undefined
                  }
                  disabled={mixedPrivacy || hasPopupTab}
                  action={() =>
                    moveToNewWindow(selectedTabs, snapshot.currentWindowId)
                  }
                >
                  <ExternalLink className="size-3.5" />
                </OpenTabsAction>
                <SaveControls
                  tabs={selectedTabs}
                  groups={snapshot.groups}
                  scope="selection"
                />
                <OpenTabsAction
                  label="Close selected tabs"
                  action={() =>
                    chrome.tabs.remove(selectedTabs.map(tab => tab.id))
                  }
                >
                  <X className="size-4" />
                </OpenTabsAction>
                <OpenTabsAction
                  label="Clear selection"
                  action={() => {
                    anchor.current = undefined;
                    setSelectedIds(new Set());
                    searchInput.current?.focus();
                  }}
                >
                  <XCircle className="size-3.5" />
                </OpenTabsAction>
              </>
            )}
          </div>
          <DragDropProvider {...drag}>
            {blockView ? (
              <OpenTabsBlock {...layoutProps} />
            ) : (
              <OpenTabsList
                {...layoutProps}
                details={{ groups: snapshot.groups, savedUrls }}
              />
            )}
          </DragDropProvider>
        </>
      )}
    </section>
  );
}

/**
 * Attempt every tab update before reporting the number Chrome could not apply.
 * @param {OpenTab[]} tabs - Tabs affected by the explicit batch action.
 * @param {(tab: OpenTab) => Promise<unknown>} apply - Per-tab Chrome operation.
 * @returns {Promise<void>} Resolves after all operations settle.
 * @throws {Error} One or more tab updates failed.
 */
async function applyToTabs(
  tabs: OpenTab[],
  apply: (tab: OpenTab) => Promise<unknown>
) {
  const results = await Promise.allSettled(tabs.map(tab => apply(tab)));
  const failures = results.filter(
    result => result.status === "rejected"
  ).length;
  if (failures)
    throw new Error(`${failures} of ${tabs.length} tabs could not be updated`);
}

/**
 * Move the selected tabs by ID so Chrome retains their current page state.
 * @param {OpenTab[]} tabs - Selected tabs from one privacy mode.
 * @param {number | undefined} currentWindowId - Window hosting this popup.
 * @returns {Promise<void>} Resolves when Chrome moves the tabs and focuses the new window.
 * @throws {Error} Chrome cannot create the destination or complete the move.
 */
async function moveToNewWindow(
  tabs: OpenTab[],
  currentWindowId: number | undefined
) {
  // Moving the popup window’s last tab would destroy the popup before the bulk move.
  const first = tabs.find(tab => tab.windowId !== currentWindowId) ?? tabs[0];
  const others = tabs.filter(tab => tab.id !== first.id);
  const destination = await chrome.windows.create({
    tabId: first.id,
    incognito: first.incognito,
    focused: false,
  });
  if (destination?.id === undefined)
    throw new Error("Chrome did not create a destination window");
  if (others.length) {
    const moved = await chrome.tabs.move(
      others.map(tab => tab.id),
      { windowId: destination.id, index: -1 }
    );
    if (moved.length !== others.length)
      throw new Error(
        `${moved.length + 1} of ${tabs.length} tabs moved to the new window`
      );
  }
  await chrome.windows.update(destination.id, { focused: true });
}
