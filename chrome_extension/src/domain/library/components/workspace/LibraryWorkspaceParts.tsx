import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/shared/IconButton";
import { ContextHelp } from "@/components/shared/ContextHelp";
import {
  Grid2X2,
  Cloud,
  HardDrive,
  Plus,
  Sparkles,
  SlidersHorizontal,
  ChevronRight,
  LayoutList,
  Rows3,
  Search,
} from "lucide-react";
import { Link } from "wouter";
import type { SyncStatus } from "@/domain/server/browserStorage";
import type { LibraryViewMode } from "@/domain/library/types";

type LibraryHeaderProps = {
  title: string;
  query: string;
  visibleCount: number;
  syncStatus?: SyncStatus;
  onOpenDashboard: () => void;
};

/**
 * Pair the current result count with the page title and a link to storage details.
 * @param {LibraryHeaderProps} props - Scope, matching count, durable sync outcome and dashboard navigation.
 * @returns {React.ReactElement} Library title and current storage state.
 */
export function LibraryHeader({
  title,
  query,
  visibleCount,
  syncStatus,
  onOpenDashboard,
}: LibraryHeaderProps) {
  const synced = syncStatus?.state === "synced";
  const StatusIcon = synced ? Cloud : HardDrive;
  return (
    <header className="flex flex-wrap items-center justify-between gap-2">
      <div className="flex min-w-0 items-center gap-2.5">
        <h1
          className="truncate text-2xl font-bold tracking-tight max-[369px]:text-xl"
          title={title}
        >
          {title}
        </h1>
        <h2
          aria-live="polite"
          className="shrink-0 rounded-md bg-secondary px-2 py-1 text-xs font-semibold tabular-nums text-muted-foreground"
        >
          {query
            ? `${visibleCount} matches`
            : `${visibleCount} ${visibleCount === 1 ? "tab" : "tabs"}`}
        </h2>
      </div>
      <Button
        variant="ghost"
        size="sm"
        onClick={onOpenDashboard}
        className="gap-1 px-1 text-xs text-muted-foreground hover:text-foreground max-[369px]:px-0"
        title="Open dashboard"
      >
        <StatusIcon />
        {synced
          ? "Synced to server"
          : syncStatus?.state === "pending" && !syncStatus.error
            ? "Sync pending"
            : "Stored locally"}
        <ChevronRight className="hidden size-3.5 min-[370px]:block" />
      </Button>
    </header>
  );
}

type LibraryActionsProps = {
  showCleanup: boolean;
  isQuickCleaning: boolean;
  onQuickClean: () => void;
  onAdvancedDedupe: () => void;
  onCreate: () => void;
};

/**
 * Keep duplicate cleanup and collection creation together above the results.
 * @param {LibraryActionsProps} props - Available actions and progress for the active library.
 * @returns {React.ReactElement} Library commands, with cleanup hidden during search.
 */
export function LibraryActions({
  showCleanup,
  isQuickCleaning,
  onQuickClean,
  onAdvancedDedupe,
  onCreate,
}: LibraryActionsProps) {
  return (
    <div className="flex items-center gap-1.5 sm:gap-2">
      {showCleanup && (
        <div className="flex items-center rounded-md border bg-card">
          <Button
            size="sm"
            variant="ghost"
            onClick={onQuickClean}
            disabled={isQuickCleaning}
            className="w-8 px-0 sm:w-auto sm:px-2.5"
            title="Quick clean · Archive exact duplicates"
          >
            <Sparkles className="size-3.5" />
            <span className="max-sm:sr-only">
              {isQuickCleaning ? "Cleaning…" : "Quick clean"}
            </span>
          </Button>
          <IconButton
            className="size-8 rounded-l-none border-l"
            label="Advanced deduplication"
            onClick={onAdvancedDedupe}
          >
            <SlidersHorizontal />
          </IconButton>
        </div>
      )}
      <Button
        size="sm"
        title="New collection"
        className="gap-1 px-2"
        onClick={onCreate}
      >
        <Plus />{" "}
        <span className="max-[370px]:sr-only">
          New<span className="max-[475px]:sr-only"> collection</span>
        </span>
      </Button>
    </div>
  );
}

type LibraryViewControlsProps = {
  tabView: LibraryViewMode;
  onViewChange: (view: LibraryViewMode) => void;
};

/**
 * Show library display modes and reordering guidance.
 * @param {LibraryViewControlsProps} props - Display values and callbacks supplied by the owner.
 * @returns {React.ReactElement} View-mode buttons and reordering help.
 */
export function LibraryViewControls({
  tabView,
  onViewChange,
}: LibraryViewControlsProps) {
  return (
    <div className="flex items-center gap-1">
      <div
        className="flex items-center gap-0.5 rounded-lg border bg-card p-0.5"
        role="group"
        aria-label="Tab view mode"
      >
        {(
          [
            ["standard", "Standard tab view", "Standard", LayoutList],
            ["compact", "Compact tab view", "Compact", Rows3],
            ["groups", "Collection-group board view", "Board", Grid2X2],
          ] as const
        ).map(([view, label, text, Icon]) => (
          <IconButton
            key={view}
            label={label}
            onClick={() => onViewChange(view)}
            aria-pressed={tabView === view}
            className="h-8 w-auto gap-1.5 rounded-md px-2 text-[13px] aria-pressed:bg-accent aria-pressed:font-semibold aria-pressed:text-accent-foreground"
          >
            <Icon className="size-4" />
            <span className="hidden xl:inline">{text}</span>
          </IconButton>
        ))}
      </div>
      <ContextHelp
        title="Tab views and reordering"
        side="bottom"
        align="start"
        className="size-7 border-0 bg-transparent px-1 text-muted-foreground"
      >
        Standard shows tab details. Compact fits more tabs on screen. Board
        groups favicons by collection. Drag a row by its handle to reorder it.
      </ContextHelp>
    </div>
  );
}

type LibraryEmptyStateProps = {
  query: string;
  isArchivePage: boolean;
  isHiddenPage: boolean;
  workspaceLabel: string;
};

/**
 * Describe empty archive, hidden, or search-result views.
 * Lifecycle pages explain their contents; a search with no matches offers search guidance.
 * @param {LibraryEmptyStateProps} props - Query and lifecycle page used to choose the message.
 * @returns {React.ReactElement} Empty-state message for the current page and query.
 */
export function LibraryEmptyState({
  query,
  isArchivePage,
  isHiddenPage,
  workspaceLabel,
}: LibraryEmptyStateProps) {
  return (
    <div className="rounded-lg border bg-card px-5 py-12 text-center">
      <Search className="mx-auto h-5 w-5 text-[#e95224]" />
      <p className="mt-3 text-base font-bold">
        {(isArchivePage || isHiddenPage) && !query
          ? `${workspaceLabel} is empty.`
          : query
            ? "No links matched that query."
            : "Your library is empty."}
      </p>
      <p className="mt-1 text-sm text-[#626a60]">
        {isArchivePage && !query
          ? "Archived links remain recoverable here until you permanently delete them."
          : isHiddenPage && !query
            ? "Tabs with future hide deadlines appear here."
            : query
              ? "Try a topic, note, or tag. Search includes custom-property values."
              : "Save tabs with the TabVault extension, or import an existing library."}
      </p>
      {!query && !isArchivePage && !isHiddenPage && (
        <Button asChild className="mt-4">
          <Link href="/transfer">Import a library</Link>
        </Button>
      )}
    </div>
  );
}
