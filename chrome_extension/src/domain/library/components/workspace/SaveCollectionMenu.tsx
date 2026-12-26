import { Bookmark, ChevronDown } from "lucide-react";
import { useRef, useState, type RefObject } from "react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { RECENT_COLLECTIONS_KEY } from "@/extension/tab-capture";
import { groupColorSwatch } from "../../collectionColor";
import { useLibrary } from "../../library-context";
import type { VaultGroup } from "../../types";

type CollectionChoice = { group: VaultGroup; count: number };
type ChooseGroup = (groupId: string | null) => void;

/**
 * Read selectable collections and their current saved-tab counts.
 * @returns {CollectionChoice[]} Manual and session collections in library order.
 */
function useCollectionChoices(): CollectionChoice[] {
  const { vault } = useLibrary();
  const counts = new Map<string, number>();
  for (const tab of vault.library.tabs) {
    const id = tab.placement.groupId;
    if (id !== null && !tab.lifecycle.archived)
      counts.set(id, (counts.get(id) ?? 0) + 1);
  }
  return vault.library.vaultGroups
    .filter(group => ["manual", "session"].includes(group.details.category))
    .map(group => ({ group, count: counts.get(group.id) ?? 0 }));
}

/** Render an identified collection and its size. @param {CollectionChoice} props - Collection and non-archived tab count. @returns {React.JSX.Element} Swatch, name and count. */
function CollectionChoiceLabel({ group, count }: CollectionChoice) {
  return (
    <>
      <span
        aria-hidden="true"
        className="size-2.5 shrink-0 rounded-full border border-current/20"
        style={{ backgroundColor: groupColorSwatch(group.details.accent) }}
      />
      <span className="min-w-0 flex-1 truncate">{group.details.name}</span>
      <span className="text-muted-foreground">{count}</span>
    </>
  );
}

/** Find collections by case-insensitive name substring. @param {CollectionChoice[]} choices - Selectable collections. @param {string} query - Search text. @returns {CollectionChoice[]} Matching collections in original order. */
function matchingCollections(choices: CollectionChoice[], query: string) {
  return choices.filter(({ group }) =>
    group.details.name.toLowerCase().includes(query.trim().toLowerCase())
  );
}

/** Offer searchable destinations inside a save dialog. @param {{selected?: string | null; includeUnassigned: boolean; onChoose: ChooseGroup}} props - Current destination, allowed scope and selection handler. @returns {React.JSX.Element} Search and collection buttons. */
export function CollectionChoices({
  selected,
  includeUnassigned,
  onChoose,
}: {
  selected?: string | null;
  includeUnassigned: boolean;
  onChoose: ChooseGroup;
}) {
  const [query, setQuery] = useState("");
  const choices = matchingCollections(useCollectionChoices(), query);
  return (
    <div className="grid gap-2">
      <Input
        aria-label="Search collections"
        placeholder="Search collections"
        value={query}
        onChange={event => setQuery(event.target.value)}
      />
      <div
        className="grid max-h-40 gap-1 overflow-y-auto"
        aria-label="Collections"
      >
        {includeUnassigned &&
          "unassigned".includes(query.trim().toLowerCase()) && (
            <Button
              type="button"
              variant={selected === null ? "outline" : "ghost"}
              aria-pressed={selected === null}
              className="justify-start"
              onClick={() => onChoose(null)}
            >
              Unassigned
            </Button>
          )}
        {choices.map(choice => (
          <Button
            key={choice.group.id}
            type="button"
            variant={selected === choice.group.id ? "outline" : "ghost"}
            aria-pressed={selected === choice.group.id}
            className="min-w-0 justify-start"
            onClick={() => onChoose(choice.group.id)}
          >
            <CollectionChoiceLabel {...choice} />
          </Button>
        ))}
      </div>
    </div>
  );
}

/** Render the quick destinations only while the menu is mounted. @param {{recent: string[]; singleTab: boolean; onChoose: (groupId?: string | null) => void}} props - Recent IDs, whether Unassigned comes first, and the destination callback. @returns {React.JSX.Element} New, recent, searchable, and unassigned destinations. */
function SaveMenuItems({
  recent,
  singleTab,
  onChoose,
}: {
  recent: string[];
  singleTab: boolean;
  onChoose: (groupId?: string | null) => void;
}) {
  const choices = useCollectionChoices();
  const [query, setQuery] = useState("");
  const recentChoices = recent.flatMap(id =>
    choices.filter(choice => choice.group.id === id)
  );
  const matches = matchingCollections(choices, query);
  const search = useRef<HTMLInputElement>(null);
  const results = useRef<HTMLDivElement>(null);
  const unassigned = (
    <DropdownMenuItem onSelect={() => onChoose(null)}>
      Unassigned
    </DropdownMenuItem>
  );
  return (
    <>
      {singleTab && unassigned}
      <DropdownMenuItem onSelect={() => onChoose()}>
        New collection…
      </DropdownMenuItem>
      {recentChoices.length > 0 && (
        <>
          <DropdownMenuSeparator />
          <DropdownMenuLabel>Recent</DropdownMenuLabel>
          {recentChoices.map(choice => (
            <DropdownMenuItem
              key={choice.group.id}
              onSelect={() => onChoose(choice.group.id)}
            >
              <CollectionChoiceLabel {...choice} />
            </DropdownMenuItem>
          ))}
          <DropdownMenuSeparator />
        </>
      )}
      <DropdownMenuSub>
        <DropdownMenuSubTrigger
          onKeyDown={event => {
            if (["ArrowRight", "Enter", " "].includes(event.key)) {
              // Focus search after Radix opens and focuses the submenu.
              requestAnimationFrame(() => search.current?.focus());
            }
          }}
        >
          Existing collections
        </DropdownMenuSubTrigger>
        <DropdownMenuSubContent className="w-56">
          <Input
            ref={search}
            aria-label="Search collections"
            placeholder="Search collections"
            className="mb-1 h-8"
            value={query}
            onChange={event => setQuery(event.target.value)}
            onKeyDown={event => {
              if (event.key === "Escape" || event.key === "Tab") return;
              // Radix roves between menu items, so hand off keyboard focus from search.
              event.stopPropagation();
              if (event.key === "ArrowDown" && !event.nativeEvent.isComposing) {
                event.preventDefault();
                results.current
                  ?.querySelector<HTMLElement>('[role="menuitem"]')
                  ?.focus();
              }
            }}
          />
          <div ref={results} className="max-h-60 overflow-y-auto">
            {matches.map(choice => (
              <DropdownMenuItem
                key={choice.group.id}
                onSelect={() => onChoose(choice.group.id)}
              >
                <CollectionChoiceLabel {...choice} />
              </DropdownMenuItem>
            ))}
            {!matches.length && (
              <DropdownMenuLabel>No matching collections</DropdownMenuLabel>
            )}
          </div>
        </DropdownMenuSubContent>
      </DropdownMenuSub>
      {!singleTab && unassigned}
    </>
  );
}

/** Offer the save menu and read recents when the menu opens. @param {{disabled: boolean; singleTab: boolean; triggerRef: RefObject<HTMLButtonElement | null>; onChoose: (groupId?: string | null) => void}} props - Availability, single-tab scope, trigger focus target, and a callback receiving a group ID, null for unassigned, or undefined for new. @returns {React.JSX.Element} Dropdown and destination items. */
export function SaveCollectionMenu({
  disabled,
  singleTab,
  triggerRef,
  onChoose,
}: {
  disabled: boolean;
  singleTab: boolean;
  triggerRef: RefObject<HTMLButtonElement | null>;
  onChoose: (groupId?: string | null) => void;
}) {
  const [recent, setRecent] = useState<string[]>([]);
  return (
    <DropdownMenu
      modal={false}
      onOpenChange={open => {
        if (open) {
          void chrome.storage.local
            .get(RECENT_COLLECTIONS_KEY)
            .then(result => {
              const ids: unknown = result[RECENT_COLLECTIONS_KEY];
              setRecent(
                Array.isArray(ids)
                  ? [
                      ...new Set(ids.filter(id => typeof id === "string")),
                    ].slice(0, 5)
                  : []
              );
            })
            .catch(() => setRecent([]));
        }
      }}
    >
      <DropdownMenuTrigger asChild>
        <Button
          ref={triggerRef}
          type="button"
          size="icon"
          className="h-6 w-7 gap-0 text-muted-foreground"
          variant="ghost"
          aria-label="Save to…"
          title="Save to…"
          disabled={disabled}
        >
          <Bookmark className="size-3.5" />
          <ChevronDown className="size-2.5" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-48">
        <SaveMenuItems
          recent={recent}
          singleTab={singleTab}
          onChoose={onChoose}
        />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
