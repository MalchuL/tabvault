import { useRef } from "react";
import {
  AutoScroller,
  Feedback,
  PointerActivationConstraints,
  PointerSensor,
} from "@dnd-kit/dom";
import type {
  DragDropProvider,
  DragEndEvent,
  DragMoveEvent,
} from "@dnd-kit/react";
import { toast } from "sonner";
import type { OpenTabDrop } from "@/extension/move-open-tab";

const sensors = [
  PointerSensor.configure({
    activationConstraints: [
      new PointerActivationConstraints.Distance({ value: 5 }),
    ],
  }),
];

// Tab buttons already own their keyboard shortcuts and pressed state.
const plugins = [
  // Keep the scroll zone within one row of the popup edge.
  AutoScroller.configure({ threshold: 0.07 }),
  Feedback.configure({ feedback: "clone", dropAnimation: null }),
];

type OpenTabDrag = React.ComponentProps<typeof DragDropProvider> & {
  onScrollCapture: () => void;
};

type DropHint = {
  tabId: number;
  element: HTMLElement;
  edge: "top" | "bottom" | "left" | "right" | "inside";
  target: OpenTabDrop;
};

/**
 * Include half the gutter in each tile without measuring every tab in the window.
 * @param {Element} hit - Element directly under the pointer.
 * @param {number} x - Horizontal position in viewport pixels.
 * @param {number} y - Vertical position in viewport pixels.
 * @returns {HTMLElement | null} Tile under the pointer or bordering the gutter.
 */
function tileAtPoint(hit: Element, x: number, y: number): HTMLElement | null {
  if (!hit.matches(".open-tab-tiles")) return hit.closest(".open-tab-tile");
  const gap = parseFloat(getComputedStyle(hit).gap) / 2;
  // The inert placeholder is invisible to hit testing. Treat its space as a self-drop.
  const origin = hit.querySelector<HTMLElement>("[data-dnd-placeholder]");
  const rect = origin?.getBoundingClientRect();
  if (
    rect &&
    x >= rect.left - gap &&
    x <= rect.right + gap &&
    y >= rect.top - gap &&
    y <= rect.bottom + gap
  )
    return origin;
  for (const dy of [-gap, gap]) {
    for (const dx of [-gap, gap]) {
      const tile = document
        .elementFromPoint(x + dx, y + dy)
        ?.closest<HTMLElement>(".open-tab-tile");
      if (tile?.parentElement === hit) return tile;
    }
  }
  return null;
}

/**
 * Resolve the row, tile or scope under the pointer, including the gutters between tiles.
 * @param {DragMoveEvent | DragEndEvent} event - Live tab and latest pointer position.
 * @returns {DropHint | undefined} Browser destination and its visible insertion marker.
 */
function dropHint({
  operation,
  nativeEvent,
}: DragMoveEvent | DragEndEvent): DropHint | undefined {
  const tabId = operation.source?.id;
  if (typeof tabId !== "number" || !(nativeEvent instanceof PointerEvent))
    return;
  const { clientX: x, clientY: y } = nativeEvent;
  // Pointer capture sends moves to the body, even over another tab.
  const hit = document.elementFromPoint(x, y);
  if (!hit) return;
  const row = hit.closest<HTMLElement>("[data-drop-row]");
  const element = row ?? tileAtPoint(hit, x, y);
  if (element) {
    const id = Number(element.dataset.dropRow ?? element.dataset.openTab);
    if (tabId === id) return;
    const rect = element.getBoundingClientRect();
    const after = row
      ? y >= rect.top + rect.height / 2
      : x >= rect.left + rect.width / 2;
    return {
      tabId,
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
      tabId,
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
 * @returns {OpenTabDrag} Pointer feedback, scroll tracking and drop handlers shared by both layouts.
 */
export function useOpenTabDrag(): OpenTabDrag {
  const lastMove = useRef<DragMoveEvent | null>(null);
  const marker = useRef<HTMLElement | null>(null);

  /** Recheck the target when auto-scroll moves rows below a stationary pointer. */
  function updateMarker() {
    const hint = lastMove.current && dropHint(lastMove.current);
    if (marker.current && marker.current !== hint?.element)
      delete marker.current.dataset.dropEdge;
    marker.current = hint?.element ?? null;
    if (hint && hint.element.dataset.dropEdge !== hint.edge)
      hint.element.dataset.dropEdge = hint.edge;
  }

  return {
    sensors,
    plugins,
    onScrollCapture: updateMarker,
    onDragMove(event) {
      lastMove.current = event;
      updateMarker();
    },
    onDragEnd(event) {
      lastMove.current = null;
      updateMarker();
      if (event.canceled) return;
      const hint = dropHint(event);
      if (!hint) return;
      void chrome.runtime
        .sendMessage({
          type: "TABVAULT_MOVE_OPEN_TAB",
          tabId: hint.tabId,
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
