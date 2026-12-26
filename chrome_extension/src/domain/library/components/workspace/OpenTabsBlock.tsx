import { useLayoutEffect, useMemo, useRef, type KeyboardEvent } from "react";
import { groupColorSwatch } from "../../collectionColor";
import { isOpenTabDimmed, type OpenTabsRow } from "../../openTabs";
import { OpenTabsHeading, OpenTabsWindowActions } from "./OpenTabsHeading";
import { OpenTabSwitch } from "./OpenTabSwitch";

type TabRow = Extract<OpenTabsRow, { kind: "tab" }>;
type GroupRow = Extract<OpenTabsRow, { kind: "group" }>;
type WindowRow = Extract<OpenTabsRow, { kind: "window" }>;
type TabRun = { heading?: GroupRow; tabs: TabRow[] };
type WindowCard = { heading: WindowRow; runs: TabRun[] };

const COMPACT_RUN_CAPACITY = 6;

type OpenTabsSearch =
  | { pattern: RegExp; matchesOnly: boolean; activeId: number | undefined }
  | undefined;

type OpenTabsScrollState = { top: number; search?: OpenTabsSearch };

export type OpenTabsScroll = {
  read: () => Readonly<OpenTabsScrollState>;
  update: (patch: Partial<OpenTabsScrollState>) => void;
};

export type OpenTabsLayoutProps = {
  rows: OpenTabsRow[];
  selectedIds: ReadonlySet<number>;
  search: OpenTabsSearch;
  scroll: OpenTabsScroll;
  onSelectTab: (id: number, extend: boolean, from?: number) => void;
  onSelectScope: (ids: number[], select: boolean) => void;
};

/**
 * Partition the displayed strip into window cards and consecutive runs of tiles.
 * @param {OpenTabsRow[]} rows - Ordered browser rows, already filtered for search.
 * @returns {WindowCard[]} Windows with tab runs in their original display order.
 */
function windowCards(rows: OpenTabsRow[]): WindowCard[] {
  const cards: WindowCard[] = [];
  let card: WindowCard | undefined;
  let run: TabRun | undefined;
  for (const row of rows) {
    if (row.kind === "window") {
      card = { heading: row, runs: [] };
      cards.push(card);
      run = undefined;
    } else if (card && row.kind === "group") {
      run = { heading: row, tabs: [] };
      card.runs.push(run);
    } else if (card && row.kind === "tab") {
      if (
        !run ||
        (run.heading && run.heading.groups[0].id !== row.tab.groupId)
      ) {
        run = { tabs: [] };
        card.runs.push(run);
      }
      run.tabs.push(row);
    }
  }
  return cards;
}

/**
 * Fill six-column rows in tab-strip order. Two compact windows can share the
 * space beside a busy one without moving their controls in keyboard order.
 * @param {WindowCard[]} cards - Windows and tab runs visible in Block view.
 * @returns {string[]} Wide-screen grid sizes in the same order as the windows.
 */
function windowCardSizes(cards: WindowCard[]): string[] {
  const busy = cards.map(
    ({ runs }) =>
      runs.length > 1 ||
      runs.some(run => run.tabs.length > COMPACT_RUN_CAPACITY)
  );
  const sizes: string[] = [];
  while (sizes.length < cards.length) {
    const index = sizes.length;
    const first = busy[index];
    const second = busy[index + 1];
    const third = busy[index + 2];
    if (second === undefined)
      sizes.push(first || index === 0 ? "full" : "small");
    else if (second === false && third === false)
      sizes.push(first ? "tall" : "small", "small", "small");
    else if (first === second) sizes.push("half", "half");
    else sizes.push(first ? "wide" : "small", second ? "wide" : "small");
  }
  return sizes;
}

/**
 * Render one compact card per window, with shared heading controls and tab tiles.
 * @param {OpenTabsLayoutProps} props - Ordered rows, search state, and shared selection callbacks.
 * @returns {React.ReactElement} Scrollable grid of browser windows.
 */
export function OpenTabsBlock({
  rows,
  selectedIds,
  search,
  scroll,
  onSelectTab,
  onSelectScope,
}: OpenTabsLayoutProps) {
  const scroller = useRef<HTMLDivElement>(null);
  const cards = useMemo(() => windowCards(rows), [rows]);
  const sizes = useMemo(() => windowCardSizes(cards), [cards]);

  useLayoutEffect(() => {
    if (scroller.current) scroller.current.scrollTop = scroll.read().top;
  }, [scroll]);

  /**
   * Move through the displayed strip order across groups and windows.
   * @param {KeyboardEvent<HTMLDivElement>} event - A key press inside the card grid.
   */
  function navigate(event: KeyboardEvent<HTMLDivElement>) {
    if (
      !(event.target instanceof HTMLElement) ||
      event.altKey ||
      event.ctrlKey ||
      event.metaKey ||
      event.nativeEvent.isComposing
    )
      return;
    const id = event.target.dataset.openTab;
    const direction =
      event.key === "ArrowRight" || event.key === "ArrowDown"
        ? 1
        : event.key === "ArrowLeft" || event.key === "ArrowUp"
          ? -1
          : 0;
    if (id === undefined || !direction) return;
    event.preventDefault();
    const tiles = Array.from(
      event.currentTarget.querySelectorAll<HTMLButtonElement>("[data-open-tab]")
    );
    const next = tiles.findIndex(tile => tile === event.target) + direction;
    const target = tiles[next];
    if (!target) return;
    if (event.shiftKey)
      onSelectTab(Number(target.dataset.openTab), true, Number(id));
    target.focus();
  }

  return (
    <div
      ref={scroller}
      role="region"
      aria-label="Open tab blocks"
      className="thin-scrollbar min-h-28 flex-1 overflow-y-auto rounded-lg border bg-card shadow-xs"
      onKeyDown={navigate}
      onScroll={event => {
        scroll.update({ top: event.currentTarget.scrollTop });
      }}
    >
      {cards.length === 0 && !search && (
        <p className="p-3 text-sm text-muted-foreground" role="status">
          No open tabs.
        </p>
      )}
      <div className="open-tab-cards">
        {cards.map(({ heading, runs }, index) => (
          <section
            className="open-tab-card"
            data-drop-window={heading.window.id}
            data-size={sizes[index]}
            key={heading.key}
          >
            <OpenTabsHeading
              row={heading}
              selectedIds={selectedIds}
              onSelect={onSelectScope}
              showWindowActions={false}
            />
            <div className="open-tab-runs">
              {runs.map(({ heading: group, tabs }) => (
                <div
                  className={group ? "open-tab-group" : undefined}
                  data-drop-group={group?.groups[0].id}
                  data-wide={tabs.length > COMPACT_RUN_CAPACITY || undefined}
                  key={group?.key ?? tabs[0].key}
                  style={
                    group
                      ? {
                          borderInlineStartColor: groupColorSwatch(
                            group.groups[0].color
                          ),
                        }
                      : undefined
                  }
                >
                  {group && (
                    <OpenTabsHeading
                      row={group}
                      selectedIds={selectedIds}
                      onSelect={onSelectScope}
                    />
                  )}
                  <div className="open-tab-tiles">
                    {tabs.map(row => {
                      const { tab, current, matchesSearch, key } = row;
                      return (
                        <OpenTabSwitch
                          key={key}
                          tab={tab}
                          current={current}
                          className="open-tab-tile"
                          tileState={{
                            selected: selectedIds.has(tab.id),
                            match: Boolean(search) && matchesSearch,
                            activeMatch: tab.id === search?.activeId,
                            dimmed: isOpenTabDimmed(
                              row,
                              selectedIds,
                              Boolean(search)
                            ),
                          }}
                          onSelect={extend => onSelectTab(tab.id, extend)}
                        />
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
            <footer className="open-tab-card-actions">
              <OpenTabsWindowActions row={heading} />
            </footer>
          </section>
        ))}
      </div>
    </div>
  );
}
