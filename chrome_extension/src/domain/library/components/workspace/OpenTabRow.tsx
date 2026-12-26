import { Pin, Volume2, VolumeX, X } from "lucide-react";
import { Checkbox } from "@/components/ui/checkbox";
import { domainFromUrl } from "../../codec";
import type { OpenTab } from "../../openTabs";
import { OpenTabSwitch } from "./OpenTabSwitch";
import { OpenTabsAction } from "./OpenTabsAction";
import { SaveControls } from "./SaveControls";

type OpenTabRowProps = {
  tab: OpenTab;
  groups: chrome.tabGroups.TabGroup[];
  checked: boolean;
  current: boolean;
  search: RegExp | undefined;
  saved: boolean;
  onSelect: (extend: boolean) => void;
};

/**
 * Mark literal search matches as React text, including text containing HTML characters.
 * @param {string} text - Browser-provided title or URL text.
 * @param {RegExp | undefined} search - Capturing pattern shared with the filter.
 * @returns {React.ReactNode} Original text with matching fragments marked.
 */
function highlight(text: string, search: RegExp | undefined) {
  return search
    ? text.split(search).map((part, index) =>
        index % 2 ? (
          <mark key={index} className="rounded-sm bg-amber-200 text-amber-950">
            {part}
          </mark>
        ) : (
          part
        )
      )
    : text;
}

/**
 * Render one browser tab with explicit actions and its live status.
 * @param {OpenTabRowProps} props - Tab, Chrome groups, exact URL match, and selection state.
 * @returns {React.ReactElement} Interactive tab row.
 */
export function OpenTabRow({
  tab,
  groups,
  checked,
  current,
  search,
  saved,
  onSelect,
}: OpenTabRowProps) {
  const title = tab.title || tab.url || "New tab";
  const domain = tab.url ? domainFromUrl(tab.url) : "";
  const url = tab.url ?? "";
  const urlMatch = search?.exec(url);
  const domainMatches = search?.test(domain);
  const urlSnippet =
    urlMatch && !domainMatches
      ? `${urlMatch.index ? "…" : ""}${url.slice(urlMatch.index)}`
      : "";
  const titleMatch = search?.exec(title);
  const titleSnippet =
    titleMatch && titleMatch.index > 20
      ? `…${title.slice(titleMatch.index - 8)}`
      : title;
  const eligible = /^https?:\/\//i.test(tab.url ?? "");

  return (
    <div
      className={`flex h-full items-center gap-1 border-b border-border px-1.5 ${checked ? "bg-[#ffe4d5]" : current ? "bg-accent" : "hover:bg-muted"}`}
    >
      <Checkbox
        className="size-4 mr-0.5"
        checked={checked}
        aria-label={`Select ${title}`}
        onClick={event => onSelect(event.shiftKey)}
      />
      <OpenTabSwitch
        tab={tab}
        current={current}
        className={`group h-7 min-w-0 flex-1 justify-start gap-1 p-0.5 text-left text-xs hover:bg-transparent has-[>svg]:px-0.5 sm:text-sm ${current ? "font-bold text-accent-foreground" : ""}`}
        onSelect={onSelect}
        tooltipSearch={search && { pattern: search, highlight }}
      >
        <span
          className={`min-w-0 truncate decoration-primary/60 underline-offset-2 group-hover:underline group-focus-visible:underline ${current || checked ? "underline" : ""}`}
        >
          {highlight(titleSnippet, search)}
        </span>
        {domain && (
          <span className="min-w-0 max-w-[30%] shrink-0 truncate text-[11px] font-normal text-muted-foreground sm:text-xs">
            {highlight(domain, search)}
          </span>
        )}
        {urlSnippet && (
          <span className="min-w-0 max-w-[35%] shrink-0 truncate text-[11px] font-normal text-muted-foreground sm:text-xs">
            {highlight(urlSnippet, search)}
          </span>
        )}
      </OpenTabSwitch>
      <span className="flex items-center gap-1 text-muted-foreground">
        {tab.pinned && (
          <span title="Pinned">
            <Pin className="size-3" role="img" aria-label="Pinned" />
          </span>
        )}
        {tab.mutedInfo?.muted ? (
          <span title="Muted">
            <VolumeX className="size-3" role="img" aria-label="Muted" />
          </span>
        ) : (
          tab.audible && (
            <span title="Playing audio">
              <Volume2
                className="size-3"
                role="img"
                aria-label="Playing audio"
              />
            </span>
          )
        )}
        {saved && (
          <span title="Already in your library" className="text-xs">
            Saved
          </span>
        )}
      </span>
      {eligible ? (
        <SaveControls tabs={[tab]} groups={groups} scope="tab" />
      ) : (
        <span
          tabIndex={0}
          title="Only HTTP and HTTPS tabs can be saved"
          aria-label="Save unavailable. Only HTTP and HTTPS tabs can be saved."
          className="px-1 text-[10px] text-muted-foreground"
        >
          Can’t save
        </span>
      )}
      <OpenTabsAction
        label={`Close ${title}`}
        action={() => chrome.tabs.remove(tab.id)}
      >
        <X className="size-3.5" />
      </OpenTabsAction>
    </div>
  );
}
