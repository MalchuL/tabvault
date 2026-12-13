import {
  useRef,
  useState,
  type ComponentProps,
  type KeyboardEvent,
} from "react";
import { toast } from "sonner";
import { IconButton } from "@/components/shared/IconButton";
import { isShortcutMatch } from "../../shortcuts";

type OpenTabsActionProps = Omit<
  ComponentProps<typeof IconButton>,
  "onClick"
> & {
  action: () => void | Promise<unknown>;
};

/**
 * Run an explicit popup action once at a time and report Chrome API failures.
 * @param {OpenTabsActionProps} props - Accessible icon button properties and user-requested action.
 * @returns {React.ReactElement} Compact action button.
 */
export function OpenTabsAction({
  action,
  disabled,
  label,
  title = label,
  ...props
}: OpenTabsActionProps) {
  const inFlight = useRef(false);
  const [pending, setPending] = useState(false);

  /** Block modifier chords, repeats and IME events before native button activation. @param {KeyboardEvent<HTMLButtonElement>} event - Key event on this action. */
  function guardActivation(event: KeyboardEvent<HTMLButtonElement>) {
    if (
      event.key === "Process" ||
      event.nativeEvent.isComposing ||
      ((event.key === "Enter" || event.key === " ") &&
        !isShortcutMatch(event.nativeEvent, event.key))
    ) {
      event.preventDefault();
    }
  }

  return (
    <IconButton
      className="size-6 shrink-0"
      {...props}
      label={label}
      title={title}
      disabled={disabled || pending}
      onKeyDown={guardActivation}
      onKeyUp={guardActivation}
      onClick={async event => {
        if (
          inFlight.current ||
          event.altKey ||
          event.ctrlKey ||
          event.metaKey ||
          event.shiftKey
        )
          return;
        inFlight.current = true;
        setPending(true);
        try {
          await action();
        } catch (failure) {
          toast.error(`${label} failed`, {
            description: failure instanceof Error ? failure.message : undefined,
          });
        } finally {
          inFlight.current = false;
          setPending(false);
        }
      }}
    />
  );
}
