import { useRef, type DragEvent } from "react";
import { toast } from "sonner";
import type { OpenTabDrop } from "@/extension/move-open-tab";

const TAB_DRAG_TYPE = "application/x-tabvault-open-tab";

type DropHint = {
  element: HTMLElement;
  edge: "top" | "bottom" | "left" | "right" | "inside";
  target: OpenTabDrop;
};

/**
 * Resolve the row, tile or scope under the pointer, including the gutters between tiles.
 * @param {DragEvent<HTMLElement>} event - Drag position inside the Open Tabs workspace.
 * @param {number | null} sourceId - Tab being dragged by this popup, or null when idle.
 * @returns {DropHint | undefined} Browser destination and its visible insertion marker.
 */
function dropHint(
  event: DragEvent<HTMLElement>,
  sourceId: number | null
): DropHint | undefined {
  if (
    sourceId === null ||
    !event.dataTransfer.types.includes(TAB_DRAG_TYPE) ||
    !(event.target instanceof Element)
  )
    return;
  const hit = event.target;
  const row = hit.closest<HTMLElement>("[data-drop-row]");
  let tile = hit.closest<HTMLElement>(".open-tab-tile");
  if (!tile && hit.matches(".open-tab-tiles")) {
    // The tiles have a real gap. Extend their drop zones to the midpoint of that gap.
    const gap = parseFloat(getComputedStyle(hit).gap) / 2;
    for (const item of hit.querySelectorAll<HTMLElement>("[data-open-tab]")) {
      const rect = item.getBoundingClientRect();
      if (
        event.clientX >= rect.left - gap &&
        event.clientX <= rect.right + gap &&
        event.clientY >= rect.top - gap &&
        event.clientY <= rect.bottom + gap
      ) {
        tile = item;
        break;
      }
    }
  }
  const element = row ?? tile;
  if (element) {
    const id = Number(element.dataset.dropRow ?? element.dataset.openTab);
    if (sourceId === id) return;
    const rect = element.getBoundingClientRect();
    const after = row
      ? event.clientY >= rect.top + rect.height / 2
      : event.clientX >= rect.left + rect.width / 2;
    return {
      element,
      edge: row ? (after ? "bottom" : "top") : after ? "right" : "left",
      target: { kind: "tab", id, after },
    };
  }
  const scope = hit.closest<HTMLElement>(
    "[data-drop-window], [data-drop-group]"
  );
  if (scope) {
    const group = scope.dataset.dropGroup;
    return {
      element: scope,
      edge: "inside",
      target: {
        kind: group === undefined ? "window" : "group",
        id: Number(group ?? scope.dataset.dropWindow),
      },
    };
  }
}

/**
 * Handle a popup-local drag and send only its completed drop to the service worker.
 * Native dragging supplies scrolling and Escape cancellation, with no tab activation.
 * @returns {React.DOMAttributes<HTMLElement>} Delegated drag handlers shared by both layouts.
 */
export function useOpenTabDrag(): React.DOMAttributes<HTMLElement> {
  const source = useRef<number | null>(null);
  const marker = useRef<HTMLElement | null>(null);

  /** Clear the previous marker when the pointer leaves a target or the gesture ends. */
  function clearMarker() {
    if (marker.current) delete marker.current.dataset.dropEdge;
    marker.current = null;
  }

  return {
    onDragStart(event) {
      const button =
        event.target instanceof Element &&
        event.target.closest<HTMLElement>("[data-open-tab]");
      if (!button) return;
      source.current = Number(button.dataset.openTab);
      event.dataTransfer.effectAllowed = "move";
      event.dataTransfer.setData(TAB_DRAG_TYPE, String(source.current));
    },
    onDragOver(event) {
      const hint = dropHint(event, source.current);
      if (!hint) {
        clearMarker();
        return;
      }
      event.preventDefault();
      event.dataTransfer.dropEffect = "move";
      if (marker.current !== hint.element) clearMarker();
      marker.current = hint.element;
      hint.element.dataset.dropEdge = hint.edge;
    },
    onDragLeave(event) {
      if (
        !(event.relatedTarget instanceof Node) ||
        !event.currentTarget.contains(event.relatedTarget)
      )
        clearMarker();
    },
    onDragEnd() {
      source.current = null;
      clearMarker();
    },
    onDrop(event) {
      const tabId = source.current;
      if (
        tabId === null ||
        event.dataTransfer.getData(TAB_DRAG_TYPE) !== String(tabId)
      )
        return;
      const hint = dropHint(event, tabId);
      event.preventDefault();
      source.current = null;
      clearMarker();
      if (!hint) return;
      void chrome.runtime
        .sendMessage({
          type: "TABVAULT_MOVE_OPEN_TAB",
          tabId,
          target: hint.target,
        })
        .then(result => {
          if (!result?.success)
            throw new Error(result?.error || "The tab could not be moved");
        })
        .catch((error: Error) =>
          toast.error("Could not move tab", { description: error.message })
        );
    },
  };
}
