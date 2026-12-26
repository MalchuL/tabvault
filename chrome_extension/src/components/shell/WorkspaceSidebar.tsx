import { Button } from "@/components/ui/button";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  Archive,
  Cloud,
  ArrowDownToLine,
  Menu,
  Eye,
  Folder,
  LayoutDashboard,
  LayoutList,
  Plus,
  RefreshCw,
  Settings2,
  SlidersHorizontal,
  Sparkles,
  Tag,
  X,
} from "lucide-react";
import { Link, useLocation } from "wouter";
import { toast } from "sonner";
import { useLibrary } from "@/domain/library/library-context";
import { captureTabs } from "@/domain/library/operations";
import { libraryStats, sortGroups } from "@/domain/library/selectors";

import { SyncNotice } from "@/components/shared/SyncNotice";
import { getActiveChromeTab, isExtensionContext } from "@/extension/bridge";
import {
  LIBRARY_OPEN_TAGS_FLAG,
  WorkspaceSidebarContext,
  type LibrarySidebarBridge,
} from "@/components/shell/workspace-sidebar-context";

/**
 * Show the current Chrome binding and refresh it when focus returns from shortcut settings.
 * @returns {React.ReactElement | null} The assigned shortcut, or nothing if unassigned.
 */
function CaptureShortcutHint() {
  const [shortcut, setShortcut] = useState(
    /Mac/.test(navigator.platform) ? "⌘⇧S" : "Ctrl+Shift+S"
  );
  useEffect(() => {
    const readShortcut = () => {
      void chrome.commands
        ?.getAll()
        .then(commands => {
          setShortcut(
            commands.find(command => command.name === "save-current-tab")
              ?.shortcut ?? ""
          );
        })
        .catch(() => undefined);
    };
    readShortcut();
    window.addEventListener("focus", readShortcut);
    return () => window.removeEventListener("focus", readShortcut);
  }, []);
  return shortcut ? (
    <span className="truncate rounded border border-current px-1 py-0.5 text-[10px]">
      {shortcut}
    </span>
  ) : null;
}

/**
 * Shared application rail used on every workspace route.
 *
 * @param {{ children: ReactNode }} props - Routed page content rendered beside the navigation rail.
 * @returns {JSX.Element} The shared application shell.
 */
export function WorkspaceSidebar({ children }: { children: ReactNode }) {
  const [location, setLocation] = useLocation();
  const { vault, mutate, synchronize, syncStatus } = useLibrary();
  const [open, setOpen] = useState(false);
  const navigationTrigger = useRef<HTMLButtonElement>(null);
  const closeNavigation = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    closeNavigation.current?.focus();
    const trigger = navigationTrigger.current;
    // A docked sidebar must not leave the workspace inert after resizing.
    const docked = window.matchMedia("(min-width: 1024px)");
    const close = () => setOpen(false);
    docked.addEventListener("change", close);
    return () => {
      docked.removeEventListener("change", close);
      trigger?.focus();
    };
  }, [open]);
  const [bridge, setBridge] = useState<LibrarySidebarBridge | null>(null);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const extensionContext = isExtensionContext();
  const contextValue = useMemo(
    () => ({
      setBridge: (next: LibrarySidebarBridge | null) => {
        setBridge(next);
      },
    }),
    []
  );

  const stats = bridge?.counts ?? libraryStats(vault);
  const manualCollections = useMemo(
    () =>
      sortGroups(
        vault.library.vaultGroups.filter(
          group => group.details.category === "manual"
        )
      ),
    [vault.library.vaultGroups]
  );
  const localOnly = !syncStatus || syncStatus.state === "local_only";
  const isAllTabsPage =
    location === "/" || location === "/all-tabs" || location === "/collections";
  const closeAndGo = useCallback(
    (href: string) => {
      // Reset even when the user selects the route that is already open.
      bridge?.actions.onResetSearch();
      setOpen(false);
      setLocation(href);
    },
    [bridge, setLocation]
  );

  /**
   * Save the active page without waiting for the lazy library route to mount.
   * The shared library provider owns persistence, failure feedback and sync.
   * @returns {Promise<void>} Resolves after the local save or a browser error.
   */
  const captureActiveTab = async () => {
    setOpen(false);
    let tab: chrome.tabs.Tab | undefined;
    try {
      tab = await getActiveChromeTab();
    } catch {
      toast.error("Could not read the active tab");
      return;
    }
    const url = tab?.url;
    if (!url || !/^https?:\/\//i.test(url)) {
      toast.error("Open an HTTP(S) page to capture");
      return;
    }
    const saved = await mutate(current =>
      captureTabs(current, [{ url, title: tab.title }])
    ).catch(() => undefined);
    if (saved) toast.success("Saved to [Unassigned]");
  };

  /**
   * Open the library tag manager.
   *
   * Navigate to the library and request its tag dialog through the sidebar context.
   */
  const openTags = () => {
    setOpen(false);
    if (bridge) {
      bridge.actions.onResetSearch();
      bridge.actions.onOpenTags();
      return;
    }
    sessionStorage.setItem(LIBRARY_OPEN_TAGS_FLAG, "1");
    setLocation("/");
  };

  /**
   * Retry through the same sync owner on every route, including the side panel.
   * @returns {Promise<void>} Resolves after the attempt or navigation to connection setup.
   */
  const refreshLibrary = async () => {
    if (localOnly) {
      closeAndGo("/settings");
      return;
    }
    setIsRefreshing(true);
    try {
      await synchronize();
      toast.success("Library refreshed");
    } catch {
      toast.error("Could not refresh tabs and collections");
    } finally {
      setIsRefreshing(false);
    }
  };

  return (
    <WorkspaceSidebarContext.Provider value={contextValue}>
      <div className="min-h-dvh bg-background text-foreground lg:pl-[232px]">
        <a
          inert={open}
          href="#workspace-content"
          onClick={event => {
            event.preventDefault();
            document.getElementById("workspace-content")?.focus();
          }}
          className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-[60] focus:rounded focus:bg-card focus:p-3"
        >
          Skip to content
        </a>
        <header
          inert={open}
          className="navigation-surface fixed inset-x-0 top-0 z-30 flex h-14 items-center gap-2 border-b px-3 lg:hidden"
        >
          <Button
            ref={navigationTrigger}
            variant="ghost"
            type="button"
            onClick={() => setOpen(true)}
            className="size-9 p-0"
            aria-label="Open navigation"
            aria-expanded={open}
            aria-controls="workspace-navigation"
          >
            <Menu className="h-4 w-4" />
          </Button>
          <img src="/icon-32.png" className="size-7" alt="" />
          <span className="text-lg font-bold tracking-tight">TabVault</span>
          {extensionContext && (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => void captureActiveTab()}
              className="capture-active-tab ml-auto gap-1 px-2 text-xs font-semibold"
            >
              <Plus /> Save active tab
            </Button>
          )}
        </header>
        <aside
          id="workspace-navigation"
          onKeyDown={event => {
            if (event.key === "Escape") setOpen(false);
          }}
          data-testid="workspace-sidebar"
          className={`navigation-surface fixed inset-y-0 left-0 z-50 w-[232px] flex-col border-r px-3 py-5 ${open ? "flex shadow-[16px_0_50px_rgba(24,38,31,0.14)]" : "hidden lg:flex"}`}
        >
          <div className="flex items-center justify-between px-2">
            <div className="flex items-center gap-2.5">
              <img
                src="/icon-128.png"
                alt=""
                className="h-9 w-9 object-contain"
              />
              <div>
                <span className="block text-xl font-bold leading-none tracking-tight">
                  TabVault
                </span>
              </div>
            </div>
            <Button
              ref={closeNavigation}
              variant="ghost"
              type="button"
              onClick={() => setOpen(false)}
              className="rounded-md p-2 lg:hidden"
              aria-label="Close navigation"
            >
              <X className="h-4 w-4" />
            </Button>
          </div>

          {extensionContext && (
            <div className="mt-5">
              <Button
                variant="ghost"
                type="button"
                onClick={() => void captureActiveTab()}
                className="capture-active-tab flex h-10 w-full items-center justify-between gap-1 rounded-md px-2 text-left"
              >
                <span className="flex items-center gap-1 text-[13px] font-semibold">
                  <Plus className="h-4 w-4" /> Save active tab
                </span>
                <CaptureShortcutHint />
              </Button>
            </div>
          )}

          <nav
            className="thin-scrollbar mt-5 flex flex-1 flex-col gap-5 overflow-y-auto px-1 py-1"
            aria-label="Workspace"
          >
            <div className="space-y-1">
              <Button
                variant="ghost"
                type="button"
                onClick={() => closeAndGo("/")}
                aria-current={isAllTabsPage ? "page" : undefined}
                className="navigation-item"
              >
                <LayoutList className="h-3.5 w-3.5" /> All Tabs{" "}
                <span className="navigation-count">{stats.activeCount}</span>
              </Button>
              {(stats.archivedCount > 0 || location === "/archive") && (
                <Button
                  variant="ghost"
                  type="button"
                  onClick={() => closeAndGo("/archive")}
                  aria-current={location === "/archive" ? "page" : undefined}
                  className="navigation-item"
                >
                  <Archive className="h-3.5 w-3.5" /> Archive{" "}
                  <span className="navigation-count">
                    {stats.archivedCount}
                  </span>
                </Button>
              )}
              {(stats.hiddenCount > 0 || location === "/hidden") && (
                <Button
                  variant="ghost"
                  type="button"
                  onClick={() => closeAndGo("/hidden")}
                  aria-current={location === "/hidden" ? "page" : undefined}
                  className="navigation-item"
                >
                  <Eye className="h-3.5 w-3.5" /> Hidden{" "}
                  <span className="navigation-count">{stats.hiddenCount}</span>
                </Button>
              )}
              <Button
                variant="ghost"
                type="button"
                onClick={() => closeAndGo("/dashboard")}
                aria-current={location === "/dashboard" ? "page" : undefined}
                className="navigation-item"
              >
                <LayoutDashboard className="h-3.5 w-3.5" /> Dashboard
              </Button>
              <Button
                variant="ghost"
                type="button"
                onClick={() => closeAndGo("/deduplicate")}
                aria-current={location === "/deduplicate" ? "page" : undefined}
                className="navigation-item"
              >
                <Sparkles className="h-3.5 w-3.5" /> Deduplicate
              </Button>
            </div>
            {manualCollections.length > 0 && (
              <section
                className="border-t pt-5"
                aria-labelledby="workspace-manual-collections"
              >
                <h2
                  id="workspace-manual-collections"
                  className="px-3 pb-2 text-xs font-semibold text-muted-foreground"
                >
                  Manual collections
                </h2>
                {manualCollections.map(group => {
                  const href = `/collections/${encodeURIComponent(group.id)}`;
                  const active = location === decodeURI(href);
                  return (
                    <Button
                      key={group.id}
                      asChild
                      variant="ghost"
                      className="navigation-item"
                    >
                      <Link
                        href={href}
                        aria-current={active ? "page" : undefined}
                        title={group.details.name}
                        onClick={() => {
                          bridge?.actions.onResetSearch();
                          setOpen(false);
                        }}
                      >
                        <Folder
                          className="h-3.5 w-3.5 shrink-0"
                          aria-hidden="true"
                        />
                        <span className="truncate">{group.details.name}</span>
                      </Link>
                    </Button>
                  );
                })}
              </section>
            )}
            <div className="mt-auto space-y-0.5 border-t pt-3">
              <Button
                variant="ghost"
                type="button"
                onClick={openTags}
                className="navigation-item"
              >
                <Tag className="h-3.5 w-3.5" />
                <span className="text-sm">Tags</span>
                <span className="navigation-count">{stats.tagCount}</span>
              </Button>
              <Button
                variant="ghost"
                type="button"
                onClick={() => closeAndGo("/transfer")}
                aria-current={location === "/transfer" ? "page" : undefined}
                className="navigation-item"
              >
                <ArrowDownToLine className="h-3.5 w-3.5" />
                <span>Import & Export</span>
              </Button>
              <Button
                variant="ghost"
                type="button"
                onClick={() => closeAndGo("/custom-properties")}
                aria-current={
                  location === "/custom-properties" ? "page" : undefined
                }
                className="navigation-item"
              >
                <SlidersHorizontal className="h-3.5 w-3.5" />
                <span>Custom Properties</span>
              </Button>
              <Button
                variant="ghost"
                type="button"
                onClick={() => closeAndGo("/settings")}
                aria-current={location === "/settings" ? "page" : undefined}
                className="navigation-item"
              >
                <Settings2 className="h-3.5 w-3.5" />
                <span className="text-sm">Settings</span>
              </Button>
              <Button
                variant="ghost"
                type="button"
                onClick={() => void refreshLibrary()}
                disabled={isRefreshing || !syncStatus}
                className="navigation-item"
              >
                {localOnly ? (
                  <Cloud />
                ) : (
                  <RefreshCw
                    className={isRefreshing ? "animate-spin" : undefined}
                  />
                )}
                <span>
                  {localOnly
                    ? "Set up sync"
                    : isRefreshing
                      ? "Refreshing…"
                      : "Refresh library"}
                </span>
              </Button>
            </div>
          </nav>
        </aside>
        {open ? (
          <Button
            variant="ghost"
            type="button"
            onClick={() => setOpen(false)}
            tabIndex={-1}
            className="fixed inset-0 z-40 h-auto w-auto rounded-none bg-[#18261f]/20 p-0 hover:bg-[#18261f]/20 lg:hidden"
            aria-label="Close navigation overlay"
          />
        ) : null}
        <div
          id="workspace-content"
          inert={open}
          tabIndex={-1}
          className="min-h-dvh pt-14 lg:pt-0"
        >
          {location !== "/settings" && syncStatus?.error && (
            <div className="mx-auto max-w-[1540px] px-4 pt-4 sm:px-7">
              <SyncNotice>
                <Link
                  className="font-semibold underline underline-offset-2"
                  href="/settings"
                >
                  Connection and recovery settings
                </Link>
              </SyncNotice>
            </div>
          )}
          {children}
        </div>
      </div>
    </WorkspaceSidebarContext.Provider>
  );
}
