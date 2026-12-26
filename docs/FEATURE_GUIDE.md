# TabVault feature guide

## Save open browser tabs

Click the TabVault toolbar icon in Chromium to see open tabs from all windows below the save controls. The popup opens in **Block** view by default, with a card for each window and an icon for each tab. Search by title or URL. Matching tabs have a tinted background. The current match has a stronger highlight and a border. The counter shows your position among matching tabs. Use the up and down arrows beside the field to scroll to and focus each match. Tabs outside the search and selection fade. Turn on **Show matching tabs only** to hide the dimmed tabs. In **List** view, select checkboxes individually or Shift-click to extend a range. **Saved** marks an exact URL match in the library. In either view, use a window or group checkbox to select its tabs. [Search in the popup](screenshots/open-tabs-search.png)

Use the view button beside search to switch between **List** and **Block**. In Block view, busy windows and larger Chrome groups get wider cards. Smaller windows can stack beside them, and cards form a single column in a narrow popup. Each favicon represents a tab. Hover or focus a tab in either view to see its title and a shortened URL. In Block view, click a favicon to switch tabs or right-click to select it for an action. With the keyboard, use the arrows to move between icons and Space to select. The popup remembers your view and keeps your search and selection when you switch. [List view](screenshots/open-tabs-popup.png) · [Block view](screenshots/open-tabs-block.png) · [Tab tooltip](screenshots/open-tabs-hover.png)

Drag an open tab by its title in List view or its favicon in Block view. The highlighted edge shows where it will go in the browser. Drop beside a tab to join its window and group, on a group heading to append to the group, or on a window heading to move it outside the groups. Pinned tabs stay pinned. Press Escape to cancel before dropping.

Click a window’s name to bring that window and its active tab forward, even if the window is minimized. Click the pencil beside the name to edit it. The field opens with the current name selected. Click elsewhere in the popup, press Tab, or press Enter to save. Escape cancels. Clear the name to restore its numbered label, such as `[Unnamed window 1]`. Names last for the lifetime of the open window in the current browser session. In Block view, the new tab, save, and close actions are below each window’s tabs.

**Save window** immediately saves the window’s eligible tabs as a new session collection and leaves the tabs open. A named window supplies the collection name. An unnamed window uses the usual session date and time, such as `Session Sep 04 03:07`.

**Save current tab to Unassigned** saves the active page in one click and keeps it open. The row below saves a range to the collection selected under **Save to**. Its close checkbox applies to the four range buttons.

When one eligible tab is selected from the open-tabs list, its save dialog defaults to **Unassigned**. The **Save to…** menu also lists **Unassigned** first for a single tab. Choose **New collection…** to name and color a collection. **Save selected** and **Save group** offer the same dialog and can split multiple tabs by Chrome group. The dialog shows how many pages can be saved and asks for confirmation when a URL already exists. Saving again creates another occurrence.

Collection saves from the list leave tabs open by default. When you enable closing after save, the popup offers to restore the closed tabs for ten seconds. Browser-internal pages stay visible in the list and are skipped during capture. Choose **Side panel** to [browse saved tabs beside the current page](screenshots/workspace-narrow.png) or **Library** to open the full workspace. For directional capture and keyboard controls, see the [popup and shortcut guide](../extension/README.md).

## Organize

Choose **Standard** for details, **Compact** for shorter rows, or **Board** to browse each collection by favicon. Drag a row by its handle or drag a board favicon to reorder it. Drop a tab on a manual collection beneath the search field to move it. Escape cancels the move. [Saved library](screenshots/workspace-library.png)

Search covers titles, URLs, tags, and resolved custom properties. Collection actions open, copy, hide, edit, or delete their members. Individual rows support editing, viewed status, moving, hiding, archiving, restoring, and permanent removal from Archive.

Quick Clean archives records with identical original URL, title, raw property values, and case-insensitive tags. Advanced Deduplicator groups exact URLs, previews survivors, and merges string, boolean, and tag values according to selected policies. Other property values retain the survivor's explicit value, or the first explicit value when the survivor has none.

## Custom properties

Manage definitions on **Custom Properties**. Supported types are string, integer, float, boolean, and JSON. Edit a tab to inspect and change its declared values. The editor distinguishes defaults from explicit values, validates drafts, and provides **Use default** to remove an override. It retains undeclared raw values visibly without rewriting them.

`note`, `agentReview`, and `viewed` are client conventions. MCP declares missing definitions when writing these properties. Existing definitions are never silently replaced. Arbitrary property definitions use the same management and synchronization path.

## Storage

**Local only** works without a server. **Backend preferred** saves locally first and retries synchronization when needed. In Settings, **Check now** tests the endpoint and API key without saving or sending edits. **Save & check** applies the connection and attempts to sync. The Dashboard shows storage status and server backups. Import & Export downloads portable JSON and supports merge or replacement.

If you see **Sync paused**, your edits remain in this browser. Open **Sync settings** from the popup or **Connection and recovery settings** from the library. Correct the connection or reconnect to the previous server to keep syncing your edits. To switch to a different library, confirm **Export local copy and load server library**. The download includes unsent edits. [Server change and recovery](screenshots/sync-recovery.png)

Schema v5 deliberately does not upgrade old data. The recovery page can download the untouched browser value. Preserve an old server directory and choose a fresh directory for v5. See [storage lifecycle](STORAGE_AND_ARCHIVE_LIFECYCLE.md) for the synchronization and recovery guarantees.
