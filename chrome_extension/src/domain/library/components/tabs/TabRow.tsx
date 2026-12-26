import { pointerIntersection } from "@dnd-kit/collision";
import { useSortable } from "@dnd-kit/react/sortable";
import { GripVertical } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { TabRowActions } from "./TabRowActions";
import { TabFavicon, ViewedCheckbox } from "./TabContentParts";
import { openSavedLink } from "./tabLinkEvents";
import type { VaultTab, VaultGroup, TabViewMode } from "@/domain/library/types";
export type TabActions = {
  onMove: (id: string, groupId: string | null) => void;
  onEdit: (tab: VaultTab) => void;
  onOpen: (tab: VaultTab, url?: string) => void;
  onViewedChange: (id: string, viewed: boolean) => void;
  onDelete: (tab: VaultTab) => void;
  onFilterTag: (tag: string) => void;
};
export type TabLifecycleActions = {
  lifecycleMode: "visible" | "hidden" | "archived";
  onRestore?: (tab: VaultTab) => void;
  onHide?: (tab: VaultTab, duration: number) => void;
  onUnhide?: (tab: VaultTab) => void;
  onProlong?: (tab: VaultTab, duration: number) => void;
};
export type TabRowProps = {
  tab: VaultTab;
  groups: VaultGroup[];
  presentation: { viewMode: TabViewMode; index: number };
  navigation: { active: boolean; onActive: () => void };
  actions: TabActions;
  lifecycle: TabLifecycleActions;
};
/** Render a sortable occurrence without selection or page capture. @param {TabRowProps} props - Record, navigation, and domain callbacks. @returns {React.ReactElement} Tab row. */
export function SortableTabRow({
  tab,
  groups,
  presentation,
  navigation,
  actions,
  lifecycle,
}: TabRowProps) {
  const { ref, handleRef, isDragging } = useSortable({
    id: tab.id,
    index: presentation.index,
    collisionDetector: pointerIntersection,
    collisionPriority: 3,
    disabled: lifecycle.lifecycleMode === "archived",
    group: tab.placement.groupId ?? "unassigned",
  });
  const compact = presentation.viewMode === "compact";
  return (
    <article
      ref={ref}
      id={`search-result-${tab.id}`}
      data-testid={`tab-row-${tab.id}`}
      data-tab-id={tab.id}
      data-dragging={isDragging ? "true" : "false"}
      onMouseEnter={navigation.onActive}
      className={`group flex flex-wrap items-center gap-2 border-b px-2 py-3 sm:flex-nowrap sm:gap-3 sm:px-3 ${compact ? "sm:h-[45px] sm:py-0" : "min-h-24"} ${isDragging ? "opacity-0" : ""} ${navigation.active ? "bg-[#fff7f1]" : "hover:bg-[#f6f4ec]"}`}
    >
      <Button
        ref={handleRef}
        size="icon-sm"
        variant="ghost"
        aria-label={`Reorder ${tab.content.title}`}
        data-testid={`tab-drag-handle-${tab.id}`}
        className="touch-none cursor-grab text-muted-foreground"
      >
        <GripVertical className="h-4 w-4" />
      </Button>
      <TabFavicon tab={tab} size={compact ? "compact" : "standard"} />
      <div className="min-w-0 flex-1">
        <a
          href={tab.content.url}
          target="_blank"
          rel="noreferrer"
          onClick={event => openSavedLink(event, tab, actions.onOpen)}
          onAuxClick={event => openSavedLink(event, tab, actions.onOpen)}
          className="line-clamp-2 break-words text-[15px] font-semibold leading-6 hover:underline sm:block sm:truncate"
        >
          {tab.content.title}
        </a>
        {!compact && (
          <>
            {tab.lifecycle.hiddenUntil &&
              lifecycle.lifecycleMode === "hidden" && (
                <p className="text-xs">
                  Resting until{" "}
                  {new Date(tab.lifecycle.hiddenUntil).toLocaleString()}
                </p>
              )}
            <p className="truncate text-[13px] text-[#626a60]">
              {tab.content.domain}
            </p>
          </>
        )}
      </div>
      <div
        className={`flex w-full items-center justify-end gap-1 sm:w-auto sm:gap-2 ${tab.annotations.tags.length ? "sm:max-w-[60%] sm:shrink-0" : ""}`}
      >
        {tab.annotations.tags.length > 0 && (
          <div
            aria-label="Tab tags"
            className={`flex min-w-0 flex-1 flex-wrap justify-end gap-0.5 ${compact ? "max-h-[38px] overflow-y-auto" : ""}`}
          >
            {tab.annotations.tags.map(tag => (
              <Badge
                key={tag}
                className="min-w-0 rounded px-1.5 py-0 text-[11px] leading-4"
              >
                <button
                  type="button"
                  title={`Filter by #${tag}`}
                  className="truncate rounded-sm hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring"
                  onClick={() => actions.onFilterTag(tag)}
                >
                  #{tag}
                </button>
              </Badge>
            ))}
          </div>
        )}
        <ViewedCheckbox
          tab={tab}
          hidden={lifecycle.lifecycleMode === "hidden"}
          onChange={actions.onViewedChange}
        />
        <span
          data-tab-drag-space
          data-testid={`tab-drag-space-${tab.id}`}
          className="hidden h-6 min-w-5 touch-none cursor-grab sm:block"
        />
        <TabRowActions
          tab={tab}
          viewMode={presentation.viewMode}
          groups={groups}
          actions={actions}
          lifecycle={lifecycle}
        />
      </div>
    </article>
  );
}
/** Show a noninteractive floating drag label. @param {{tab:VaultTab}} props - Moving record. @returns {React.ReactElement} Drag feedback. */
export function TabDragPreview({ tab }: { tab: VaultTab }) {
  return (
    <div
      data-testid="tab-drag-preview"
      className="rounded bg-[#fffdf8] p-3 shadow-lg"
    >
      {tab.content.title}
    </div>
  );
}
