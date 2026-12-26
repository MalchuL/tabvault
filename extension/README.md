# TabVault Chrome Extension

After `pnpm build`, the Chrome Manifest V3 package in `dist/public/` contains the built toolbar popup, side panel, library workspace, background worker, and TabVault icons.

To install the extension locally, open `chrome://extensions`, enable **Developer mode**, select **Load unpacked**, and choose the `dist/public/` directory. Click the toolbar icon to open the TabVault popup. Use **Side panel** to open the saved library in the current window or **Library** to open it in a browser tab.

GitHub Actions builds the extension on pushes, pull requests, and manual runs of **Build Chrome extension**. Download the `tabvault-chrome-extension-<version>` artifact from the workflow run and extract it to load it as an unpacked extension. Both the extension build and backend packaging use the release version in `server/VERSION.txt`. Update that file and run `cd server && uv lock` when preparing a new version. Vite adds the version to the built manifest, and CI reads that manifest to name the artifact.

## Toolbar popup

The popup opens in **Block** view by default. Each browser window has a card with tab icons arranged by Chrome group. Click an icon to switch to that tab or right-click to select it. Use the view button beside search to switch to **List** for tab titles and individual checkboxes. TabVault remembers your choice.

The toolbar popup uses up to 800 × 600 pixels, depending on the space available. In either view, click a window’s name to bring it forward or click the adjacent pencil to edit its name. Click elsewhere in the popup, press Tab, or press Enter to save. Escape cancels, and saving an empty name restores the default.

Search by title or URL. TabVault highlights matching text in List view and shows the current match and total beside the field. Use the arrow buttons or the Up and Down keys to move between matching tabs. Navigation wraps at either end. Use the filter button to show only matches. Shift-click to select a range, or use a window or group checkbox to select all its tabs. **Saved** in List view marks an exact URL match in the library. The selection toolbar can select extra copies of the same URL while keeping the most recently used copy, or select tabs used in the last 15 minutes. Actions for selected tabs include saving, pinning or unpinning, discarding inactive tabs, moving tabs to a new window, and closing. Window controls add a tab, focus the window (restoring it if minimized), save its tabs, or close it.

Click **Save current tab to Unassigned** to save the active page at the top of **Unassigned** and keep it open.

On the row below, choose a collection under **Save to** and check whether those tabs should close after saving. Each icon shows the number of tabs it covers. Hover for a description. **←** and **→** save tabs before or after the active tab. **↔** saves the entire current window. The checkmark saves tabs highlighted in Chrome and falls back
to the active tab if Chrome reports no highlights. Chrome internal pages stay
open.

The directional buttons default to **New session** for any number of eligible tabs.
Closing starts enabled for a new session and off for other collections. If you change the
checkbox, the popup remembers your choice. Click a save button or focus it and
press Enter. Space activates the selection only when closing is off.

Choose an existing collection directly, or select **Choose collection…** before clicking a direction to create or search for a collection. Use the list to save an individual tab, a selection, a Chrome group, or a window. After a save closes tabs, use **Restore closed tabs** within ten seconds to reopen them. If Chrome dismisses the popup, reopen it to restore the most recent close with the time still remaining. Your saved library entries stay available after restoration.

Click **Enable page context menu** in the popup to grant the optional
permission. Right-click an HTTP(S) page and choose **Save to TabVault** and a
destination to save just that page with its source tab left open.

## Shortcuts and manual Chromium QA

Open `chrome://extensions/shortcuts` to see or change the bindings. **Choose a
collection for the active tab** has no default shortcut. When assigned, it opens the popup and shows the destination picker for the tab that was active when the shortcut ran. Programmatic popup opening is available in Chrome 127 and later. [Chrome extensions action API](https://developer.chrome.com/docs/extensions/reference/api/action#method-openPopup)

**Open TabVault and save the active tab** keeps Ctrl+Shift+S on Windows and Linux and Command+Shift+S on macOS. Like **Save active tab** in the sidebar, it saves the page at the top of **Unassigned** and leaves it open. Ctrl+Shift can conflict with system input switching. If Chrome does not receive the shortcut, assign a different chord in Chrome's shortcut settings.

With English and Russian layouts installed, use a disposable profile for the
following checks.

| Setup                                      | Action                                                                                                                           | Expected result                                                                                                   |
| ------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| Popup open with tabs selected              | Switch layouts with Alt+Shift, Ctrl+Shift or Win+Space on Windows, Control+Space or Command+Space on macOS, Super+Space on Linux | No capture starts and browser tabs stay open. The OS may dismiss the popup as it takes focus.                     |
| Popup open with a direction button focused | Switch layouts, then press Space while closing is checked                                                                        | No capture starts. The OS may dismiss the popup as it takes focus.                                                |
| Popup open with closing checked            | Click a direction or focus it and press Enter, then choose Restore within ten seconds                                            | The selected eligible pages are saved first, then closed. Restore reopens them in order with their pinned status. |
| Popup dismissed after closing tabs         | Reopen before ten seconds, then dismiss it and reopen after the original deadline                                                | The first reopen offers Restore for the most recent close. The button is absent after the deadline.               |
| Legacy shortcut on a cold extension worker | Invoke the assigned shortcut in each layout with an HTTP(S) tab active                                                           | Chrome opens the side panel and saves that page when it receives the shortcut. The page stays open.               |
| Collection shortcut assigned               | Invoke it with an HTTP(S) tab active while other windows are open                                                                | The destination picker opens in the toolbar popup for the original tab. Saving waits for confirmation.            |
| Library search with composition active     | Use arrow keys, Enter and Escape during composition, then press Enter after committing text                                      | Composition leaves search navigation alone. A regular Enter opens the selected saved page.                        |
| Page context menu permission granted       | Rename a collection, then use Save to TabVault on a separate page                                                                | The menu reflects the new collection name and leaves the source open.                                             |

The extension stores its library in `chrome.storage.local`. The website preview
uses browser `localStorage` when Chrome extension APIs are unavailable. See the
[Supatabs interaction reference](../docs/SUPATABS_REFERENCE.md) for the
directional interaction source.
