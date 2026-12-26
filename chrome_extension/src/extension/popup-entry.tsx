import { createRoot } from "react-dom/client";
import { SyncNotice } from "@/components/shared/SyncNotice";
import { Toaster } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { emptyBrowserVault } from "@/domain/library/codec";
import OpenTabsView from "@/domain/library/components/workspace/OpenTabsView";
import {
  SaveControls,
  type SaveDialogOptions,
} from "@/domain/library/components/workspace/SaveControls";
import { LibraryProvider } from "@/domain/library/LibraryProvider";
import { readBrowserVault } from "@/domain/server/browserStorage";
import { initializePopup } from "./popup";
import "../index.css";
import "./popup.css";

/** Fit the document to a viewport that Chrome has already sized. @returns {void} Enables the viewport width constraint. */
function fitViewport() {
  document.documentElement.classList.add("popup-fit-viewport");
}

if (
  globalThis.chrome?.extension?.getViews?.({ type: "popup" }).includes(window)
) {
  // Give Chrome a layout at the intrinsic width before fitting an on-screen constraint.
  requestAnimationFrame(() => requestAnimationFrame(fitViewport));
} else {
  fitViewport();
}

/**
 * Mount live tabs and their shared save dialog backed by the local library.
 * @returns {Promise<void>} Resolves after requesting the first render and wiring the toolbar.
 */
async function mountPopup() {
  const root = createRoot(document.getElementById("popup-content")!);
  const initialVault =
    (await readBrowserVault().catch(() => undefined)) ?? emptyBrowserVault();
  let requestId = 0;

  /**
   * Render the live list and optionally open a fresh dialog for a toolbar request.
   * @param {chrome.tabs.Tab[] | undefined} tabs - Snapshot selected by the toolbar or shortcut.
   * @param {chrome.tabGroups.TabGroup[] | undefined} groups - Browser group metadata at opening.
   * @param {SaveDialogOptions | undefined} options - Destinations and close preference for this gesture.
   * @returns {void} Schedules a React render.
   */
  function render(
    tabs?: chrome.tabs.Tab[],
    groups?: chrome.tabGroups.TabGroup[],
    options?: SaveDialogOptions
  ) {
    root.render(
      <LibraryProvider initialVault={initialVault} autoSync={false}>
        <TooltipProvider disableHoverableContent>
          <SyncNotice compact>
            <a
              className="font-semibold underline underline-offset-2"
              href="index.html?view=tab#/settings"
              target="_blank"
              rel="noopener noreferrer"
            >
              Sync settings
            </a>
          </SyncNotice>
          <OpenTabsView />
          <Toaster position="bottom-right" richColors />
          {tabs && groups && options && (
            <div hidden>
              <SaveControls
                key={++requestId}
                tabs={tabs}
                groups={groups}
                initialDialog={options}
              />
            </div>
          )}
        </TooltipProvider>
      </LibraryProvider>
    );
  }

  render();
  if (globalThis.chrome?.tabs && chrome.storage?.local) {
    initializePopup(render);
  } else {
    document.getElementById("tab-count")!.textContent =
      "Browser tabs unavailable";
  }
}

void mountPopup();
