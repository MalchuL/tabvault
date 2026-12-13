# TabVault feature guide

## Save open browser tabs

Click the TabVault toolbar icon in Chromium to see open tabs from all windows below the save controls. Tabs are grouped by window and Chrome group. Click a link to switch to its tab. Search by title or URL. Matching tabs have a tinted background. The current match has a stronger highlight and a border. The counter shows your position among matching tabs. Use the up and down arrows beside the field to scroll to and focus each match. Tabs outside the search and selection fade. Turn on **Show matching tabs only** to hide the dimmed tabs. Select checkboxes individually, Shift-click to extend a range, or use a window or group checkbox to select its tabs. **Saved** marks an exact URL match in the library. [Search in the popup](screenshots/open-tabs-search.png)

Use the view button beside search to switch between **List** and **Block**. In Block view, busy windows and larger Chrome groups get wider cards. Smaller windows can stack beside them, and cards form a single column in a narrow popup. Each favicon represents a tab. Hover or focus a tab in either view to see its title and a shortened URL. In Block view, click a favicon to switch tabs or right-click to select it for an action. With the keyboard, use the arrows to move between icons and Space to select. The popup remembers your view and keeps your search and selection when you switch. [List view](screenshots/open-tabs-popup.png) · [Block view](screenshots/open-tabs-block.png) · [Tab tooltip](screenshots/open-tabs-hover.png)

Windows without a name appear as `[Unnamed window 1]`, `[Unnamed window 2]`, and so on. Click a window’s name to edit it in place. Click elsewhere, press Tab, or press Enter to save. Escape cancels the edit. Clear the name to restore the numbered label. Names last for the lifetime of the open window in the current browser session. In Block view, window actions are at the bottom of each card, below its tabs. **Focus window** brings that window forward with its active tab and restores it if minimized.

**Save window** immediately saves the window’s eligible tabs as a new session collection and leaves the tabs open. A named window supplies the collection name. An unnamed window uses the usual session date and time, such as `Session Sep 04 03:07`.

Use **Save to…** to append to an existing collection or to **Unassigned**. For more options, choose **Save to… → New collection…**. This opens the same dialog as **Save selected** and **Save group**, where you can name and color a collection or split it by Chrome group. The dialog shows how many pages can be saved and asks for confirmation when a URL already exists. Saving again creates another occurrence.

Collection saves from the list leave tabs open by default. When you enable closing after save, the popup offers to restore the closed tabs for ten seconds. Browser-internal pages stay visible in the list and are skipped during capture. **Side panel** and **Library** open the saved library. For directional capture and keyboard controls, see the [popup and shortcut guide](../extension/README.md).

## Organize

Use Standard or Compact rows to browse and edit saved occurrences. The collection board shows collection members as favicons. Drag handles, row drag space, and board favicons share placement commands; Escape cancels without writing. Quick Move lives directly beneath the search field and offers manual-category collections.

Search covers titles, URLs, tags, and resolved custom properties. Collection actions open, copy, hide, edit, or delete their members. Individual rows support editing, viewed status, moving, hiding, archiving, restoring, and permanent removal from Archive.

Quick Clean archives records with identical original URL, title, raw property values, and case-insensitive tags. Advanced Deduplicator groups exact URLs, previews survivors, and merges string, boolean, and tag values according to selected policies. Other property values retain the survivor's explicit value, or the first explicit value when the survivor has none.

## Custom properties

Manage definitions on **Custom Properties**. Supported types are string, integer, float, boolean, and JSON. Edit a tab to inspect and change its declared values. The editor distinguishes defaults from explicit values, validates drafts, and provides **Use default** to remove an override. It retains undeclared raw values visibly without rewriting them.

`note`, `agentReview`, and `viewed` are client conventions. MCP declares missing definitions when writing these properties. Existing definitions are never silently replaced. Arbitrary property definitions use the same management and synchronization path.

## Storage

Local only works without a server. Backend preferred saves locally first and retries synchronization when needed. The Dashboard shows storage status and server backups. Settings configures connection, polling, clearing, and explicit recovery after a server replacement. Import & Export downloads portable JSON and supports merge or replacement.

Schema v5 deliberately does not upgrade old data. The recovery page can download the untouched browser value. Preserve an old server directory and choose a fresh directory for v5. See [storage lifecycle](STORAGE_AND_ARCHIVE_LIFECYCLE.md) for the synchronization and recovery guarantees.
