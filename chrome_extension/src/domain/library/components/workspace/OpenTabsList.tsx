import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";
import type { OpenTabsLayoutProps } from "./OpenTabsBlock";
import { isOpenTabDimmed } from "../../openTabs";
import { OpenTabsHeading } from "./OpenTabsHeading";
import { OpenTabRow } from "./OpenTabRow";

const ROW_HEIGHT = 32;
const OVERSCAN_ROWS = 8;
const VIRTUALIZE_AFTER = 200;

type OpenTabsListProps = OpenTabsLayoutProps & {
  details: {
    groups: chrome.tabGroups.TabGroup[];
    savedUrls: ReadonlySet<string>;
  };
};

/**
 * Render window and group actions alongside a bounded window of tab rows.
 * The focused row stays mounted so scrolling cannot interrupt its menu or dialog.
 * @param {OpenTabsListProps} props - Ordered rows, browser groups, and selection callbacks.
 * @returns {React.ReactElement} Scrolling Open Tabs list or empty status.
 */
export function OpenTabsList({
  rows,
  details: { groups, savedUrls },
  selectedIds,
  search,
  scroll,
  onSelectTab,
  onSelectScope,
}: OpenTabsListProps) {
  const scroller = useRef<HTMLDivElement>(null);
  const pendingFocus = useRef<number>(undefined);
  const [offset, setOffset] = useState(0);
  const [height, setHeight] = useState(0);
  const [focusedKey, setFocusedKey] = useState<string>();
  const virtual = rows.length > VIRTUALIZE_AFTER;
  useEffect(() => {
    if (!virtual) return;
    const element = scroller.current;
    if (!element) return;
    const observer = new ResizeObserver(() => {
      setHeight(element.clientHeight);
      setOffset(element.scrollTop);
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [virtual]);

  const first = Math.max(
    0,
    Math.min(
      Math.floor(offset / ROW_HEIGHT) - OVERSCAN_ROWS,
      rows.length - Math.ceil(height / ROW_HEIGHT)
    )
  );
  const last = Math.ceil((offset + height) / ROW_HEIGHT) + OVERSCAN_ROWS;
  const indices = virtual
    ? Array.from(
        { length: Math.min(last, rows.length) - first },
        (_, index) => first + index
      )
    : rows.map((_, index) => index);
  if (virtual) {
    // Keep an offscreen match mounted so it can receive focus on the same render.
    const pinned = [
      focusedKey,
      search?.activeId === undefined ? undefined : `tab-${search.activeId}`,
    ];
    for (const key of pinned) {
      if (!key) continue;
      const index = rows.findIndex(row => row.key === key);
      if (index >= 0 && !indices.includes(index)) indices.push(index);
    }
    indices.sort((left, right) => left - right);
  }

  useLayoutEffect(() => {
    if (scroller.current) scroller.current.scrollTop = scroll.read().top;
  }, [scroll]);

  useLayoutEffect(() => {
    if (pendingFocus.current === undefined) return;
    const target = scroller.current?.querySelector<HTMLButtonElement>(
      `[data-open-tab="${pendingFocus.current}"]`
    );
    if (target) {
      pendingFocus.current = undefined;
      target.focus({ preventScroll: true });
    }
  });

  /** Move between tab links, scrolling before focusing a virtualized row. @param {KeyboardEvent<HTMLDivElement>} event - Key press within the tab list. */
  function navigate(event: KeyboardEvent<HTMLDivElement>) {
    if (
      !(event.target instanceof HTMLElement) ||
      event.altKey ||
      event.ctrlKey ||
      event.metaKey ||
      event.nativeEvent.isComposing
    )
      return;
    const direction =
      event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : 0;
    const id = event.target.dataset.openTab;
    if (!direction || id === undefined) return;
    const current = rows.findIndex(
      row => row.kind === "tab" && row.tab.id === Number(id)
    );
    if (current < 0) return;
    event.preventDefault();
    let next = current + direction;
    while (rows[next] && rows[next].kind !== "tab") next += direction;
    const row = rows[next];
    const element = scroller.current;
    if (row?.kind !== "tab" || !element) return;
    if (event.shiftKey) onSelectTab(row.tab.id, true, Number(id));
    const top = next * ROW_HEIGHT;
    const bottom = top + ROW_HEIGHT;
    if (top < element.scrollTop) element.scrollTop = top;
    else if (bottom > element.scrollTop + element.clientHeight)
      element.scrollTop = bottom - element.clientHeight;
    const target = element.querySelector<HTMLButtonElement>(
      `[data-open-tab="${row.tab.id}"]`
    );
    if (target) target.focus({ preventScroll: true });
    else {
      pendingFocus.current = row.tab.id;
      setOffset(element.scrollTop);
    }
  }

  return (
    <div
      ref={scroller}
      role="region"
      aria-label="Open tab list"
      className="thin-scrollbar min-h-28 flex-1 overflow-y-auto rounded-lg border bg-card shadow-xs"
      onKeyDown={navigate}
      onScroll={event => {
        const top = event.currentTarget.scrollTop;
        scroll.update({ top });
        if (virtual) setOffset(top);
      }}
    >
      {rows.length === 0 && !search && (
        <p className="p-3 text-sm text-muted-foreground" role="status">
          No open tabs.
        </p>
      )}
      <div
        role="list"
        aria-label="Browser windows, groups and tabs"
        className="relative"
        style={virtual ? { height: rows.length * ROW_HEIGHT } : undefined}
      >
        {indices.map(index => {
          const row = rows[index];
          return (
            <div
              key={row.key}
              role="listitem"
              data-drop-row={row.kind === "tab" ? row.tab.id : undefined}
              data-drop-group={
                row.kind === "group" ? row.groups[0].id : undefined
              }
              data-drop-window={
                row.kind === "window" ? row.window.id : undefined
              }
              aria-setsize={rows.length}
              aria-posinset={index + 1}
              className={virtual ? "absolute inset-x-0" : undefined}
              data-match={
                (row.kind === "tab" && Boolean(search) && row.matchesSearch) ||
                undefined
              }
              data-current-match={
                (row.kind === "tab" && row.tab.id === search?.activeId) ||
                undefined
              }
              data-dimmed={
                (row.kind === "tab" &&
                  isOpenTabDimmed(row, selectedIds, Boolean(search))) ||
                undefined
              }
              style={{
                height: ROW_HEIGHT,
                top: virtual ? index * ROW_HEIGHT : undefined,
              }}
              onFocusCapture={
                virtual ? () => setFocusedKey(row.key) : undefined
              }
            >
              {row.kind === "tab" ? (
                <OpenTabRow
                  tab={row.tab}
                  groups={groups}
                  current={row.current}
                  search={search?.pattern}
                  checked={selectedIds.has(row.tab.id)}
                  saved={
                    row.tab.url !== undefined && savedUrls.has(row.tab.url)
                  }
                  onSelect={extend => onSelectTab(row.tab.id, extend)}
                />
              ) : (
                <OpenTabsHeading
                  row={row}
                  selectedIds={selectedIds}
                  onSelect={onSelectScope}
                />
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
