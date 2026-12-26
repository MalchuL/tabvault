import { useState, type MouseEvent, type ReactNode } from "react";
import { useDraggable } from "@dnd-kit/react";
import { Globe } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import type { OpenTab } from "../../openTabs";
import { openTabTooltipText } from "./openTabTooltipText";

type TooltipSearch = {
  pattern: RegExp;
  highlight: (text: string, pattern: RegExp) => ReactNode;
};

type OpenTabSwitchProps = {
  tab: OpenTab;
  current: boolean;
  onSelect: (extend: boolean) => void;
  className: string;
  tooltipSearch?: TooltipSearch;
  children?: ReactNode;
  tileState?: {
    selected: boolean;
    match: boolean;
    activeMatch: boolean;
    dimmed: boolean;
  };
};

/**
 * Render bounded title and URL previews for the two live-tab layouts.
 * @param {{tab: OpenTab; search?: TooltipSearch}} props - Browser tab and optional search highlighting.
 * @returns {React.ReactElement} Text used by the floating tooltip and its accessible description.
 */
function OpenTabTooltip({
  tab,
  search,
}: {
  tab: OpenTab;
  search?: TooltipSearch;
}) {
  const title = tab.title || tab.url || "New tab";

  /**
   * Preview the browser text before constructing any search markup.
   * @param {string} text - Raw title or URL.
   * @param {boolean} isUrl - Whether to preserve a URL origin.
   * @returns {ReactNode} The bounded preview with optional highlighting.
   */
  function preview(text: string, isUrl: boolean) {
    const display = openTabTooltipText(text, search?.pattern, isUrl);
    return search ? search.highlight(display, search.pattern) : display;
  }

  return (
    <div className="max-h-[min(8rem,calc(100dvh_-_2rem))] space-y-0.5 overflow-hidden text-left whitespace-normal">
      <div className="line-clamp-2 text-[13px] font-semibold leading-4 [overflow-wrap:anywhere]">
        {preview(title, title === tab.url)}
      </div>
      {tab.url && tab.url !== title && (
        <div className="line-clamp-3 break-all text-[11px] leading-4 text-background/80">
          {preview(tab.url, true)}
        </div>
      )}
    </div>
  );
}

/**
 * Switch to a Chrome tab or select it with the popup's shared modifiers.
 * @param {OpenTabSwitchProps} props - Tab state, presentation, and selection callback.
 * @returns {React.ReactElement} Favicon button with a hover and focus tooltip.
 */
export function OpenTabSwitch({
  tab,
  current,
  onSelect,
  className,
  tooltipSearch,
  children,
  tileState,
}: OpenTabSwitchProps) {
  const title = tab.title || tab.url || "New tab";
  const { ref } = useDraggable({ id: tab.id });
  const [failedIcon, setFailedIcon] = useState<string>();
  const icon = tab.favIconUrl;
  const iconSize = tileState ? "size-[21px]" : "size-5";
  const showIcon =
    icon &&
    icon !== failedIcon &&
    /^(https?:\/\/|data:image\/|chrome(-extension)?:\/\/)/i.test(icon);

  /**
   * Activate the tab and focus its browser window, or extend selection with modifiers.
   * @param {MouseEvent<HTMLButtonElement>} event - Explicit click, including selection modifiers.
   * @returns {Promise<void>} Resolves after the browser finishes or reports failure.
   */
  async function activate(event: MouseEvent<HTMLButtonElement>) {
    if (event.shiftKey || event.ctrlKey || event.metaKey) {
      onSelect(event.shiftKey);
      return;
    }
    try {
      const current = await chrome.tabs.update(tab.id, { active: true });
      if (current)
        await chrome.windows.update(current.windowId, { focused: true });
    } catch {
      toast.error("Could not switch to the tab");
    }
  }

  return (
    <Tooltip delayDuration={250}>
      <TooltipTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          className={className}
          aria-current={current ? "true" : undefined}
          aria-label={`Switch to ${title}`}
          aria-pressed={tileState?.selected}
          data-open-tab={tab.id}
          ref={ref}
          data-match={tileState?.match || undefined}
          data-current-match={tileState?.activeMatch || undefined}
          data-dimmed={tileState?.dimmed || undefined}
          onClick={event => void activate(event)}
          onContextMenu={event => {
            event.preventDefault();
            onSelect(event.shiftKey);
          }}
          onKeyDown={event => {
            if (!tileState || (event.key !== " " && event.code !== "Space"))
              return;
            // Suppress the native click so Space only acts through selection.
            event.preventDefault();
            if (
              event.key === " " &&
              !event.nativeEvent.isComposing &&
              !event.repeat &&
              !event.altKey &&
              !event.ctrlKey &&
              !event.metaKey
            )
              onSelect(event.shiftKey);
          }}
        >
          {showIcon ? (
            <img
              className={`${iconSize} shrink-0 rounded-sm`}
              src={icon}
              draggable={false}
              alt=""
              loading={tileState ? "lazy" : undefined}
              referrerPolicy="no-referrer"
              onError={() => setFailedIcon(icon)}
            />
          ) : (
            <Globe
              className={`${iconSize} text-muted-foreground`}
              aria-hidden="true"
            />
          )}
          {children}
        </Button>
      </TooltipTrigger>
      <TooltipContent
        side="bottom"
        align="start"
        collisionPadding={8}
        className="pointer-events-none max-w-[min(22rem,calc(100vw_-_1rem))] text-wrap shadow-md"
      >
        <OpenTabTooltip tab={tab} search={tooltipSearch} />
      </TooltipContent>
    </Tooltip>
  );
}
