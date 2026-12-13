import { createRoot } from "react-dom/client";
import { Toaster } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { emptyBrowserVault } from "@/domain/library/codec";
import OpenTabsView from "@/domain/library/components/workspace/OpenTabsView";
import { SaveControls } from "@/domain/library/components/workspace/SaveControls";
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
   * @param {boolean | undefined} close - Initial close choice for the dialog.
   * @returns {void} Schedules a React render.
   */
  function render(
    tabs?: chrome.tabs.Tab[],
    groups?: chrome.tabGroups.TabGroup[],
    close?: boolean
  ) {
    root.render(
      <LibraryProvider initialVault={initialVault} autoSync={false}>
        <TooltipProvider disableHoverableContent>
          <OpenTabsView />
          <Toaster position="bottom-right" richColors />
          {tabs && groups && (
            <div hidden>
              <SaveControls
                key={++requestId}
                tabs={tabs}
                groups={groups}
                openInitially
                closeInitially={close}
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
