import { useDroppable } from "@dnd-kit/react";
import {
  pointerIntersection,
  type CollisionDetector,
} from "@dnd-kit/collision";
import { Droppable } from "@dnd-kit/dom";
import type { VaultGroup } from "@/domain/library/types";
import { categoryColor } from "@/domain/library/categoryColor";

/**
 * Offer manual groups as quick drop targets during tab dragging.
 * Automatic groups are excluded because they are not manual destinations.
 * @param {{ groups: VaultGroup[] }} props - Available vault groups.
 * @returns {JSX.Element | null} Drop shelf, or null without manual groups.
 */
export function CollectionDropShelf({ groups }: { groups: VaultGroup[] }) {
  const manualGroups = groups.filter(
    group => group.details.category === "manual"
  );
  if (!manualGroups.length) return null;

  return (
    <div
      data-testid="collection-drop-shelf"
      className="thin-scrollbar flex items-center gap-1.5 overflow-x-auto pt-2"
    >
      <span className="shrink-0 text-xs text-muted-foreground">
        Drag tabs to
      </span>
      {manualGroups.map(group => (
        <CollectionDropChip key={group.id} group={group} />
      ))}
    </div>
  );
}

/**
 * Exclude the part of a chip clipped by the scrolling shelf from pointer drops.
 * @param {Parameters<CollisionDetector>[0]} input - Candidate chip and drag position.
 * @returns {ReturnType<CollisionDetector>} The original keyboard or visible pointer hit, otherwise null.
 */
const visibleChipIntersection: CollisionDetector = input => {
  const hit = pointerIntersection(input);
  const { dragOperation, droppable } = input;
  if (!hit || dragOperation.activatorEvent instanceof KeyboardEvent) return hit;
  const { x, y } = dragOperation.position.current;
  return droppable instanceof Droppable &&
    droppable.element?.contains(document.elementFromPoint(x, y))
    ? hit
    : null;
};

/**
 * Register one group as a droppable tab destination.
 * @param {{ group: VaultGroup }} props - Manual group represented by the chip.
 * @returns {JSX.Element} Chip with active drop feedback.
 */
function CollectionDropChip({ group }: { group: VaultGroup }) {
  const { isDropTarget, ref } = useDroppable({
    id: `collection-drop:${group.id}`,
    data: { groupId: group.id },
    collisionDetector: visibleChipIntersection,
    // Quick-move chips take priority over nearby tab collisions.
    collisionPriority: 4,
  });

  return (
    <div
      ref={ref}
      data-testid={`collection-drop-${group.id}`}
      data-drop-active={isDropTarget ? "true" : "false"}
      className={`flex max-w-[65%] shrink-0 items-center gap-1.5 rounded-md border px-2 py-1 text-xs font-medium transition ${isDropTarget ? "border-[#e95224] bg-[#fff0ea] text-[#c84b26]" : "border-[#d9d3c6] bg-[#fffdf8] text-[#596353]"}`}
      aria-label={`Drop a tab into ${group.details.name}`}
    >
      <span
        className="h-1.5 w-1.5 rounded-full"
        style={{ backgroundColor: categoryColor(group.details.category) }}
      />
      <span className="truncate">{group.details.name}</span>
    </div>
  );
}
