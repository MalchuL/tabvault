import { CloudOff } from "lucide-react";
import type { ReactNode } from "react";
import { useLibrary } from "@/domain/library/library-context";

type SyncNoticeProps = {
  compact?: boolean;
  children?: ReactNode;
};

/**
 * Keep the last failed attempt visible until sync succeeds or local mode is saved.
 * @param {SyncNoticeProps} props - Optional popup density and navigation to the saved connection.
 * @returns {React.ReactElement | null} Accessible error and recovery action, or nothing after success.
 */
export function SyncNotice({ compact, children }: SyncNoticeProps) {
  const { syncStatus } = useLibrary();
  if (!syncStatus?.error) return null;
  return (
    <div
      role="alert"
      className={`flex flex-none items-start gap-2 rounded-lg border border-[#dfb78f] bg-[#fff3e5] text-[#743913] ${compact ? "mb-2 px-2 py-1.5 text-xs" : "px-4 py-3 text-sm"}`}
    >
      <CloudOff className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
      <div className="flex min-w-0 flex-1 flex-wrap gap-2 [overflow-wrap:anywhere]">
        <div className={compact ? "flex-1" : "flex-[1_1_18rem]"}>
          <strong>Sync paused.</strong> Changes stay in this browser.{" "}
          {!compact && syncStatus.error}
        </div>
        {children}
      </div>
    </div>
  );
}
