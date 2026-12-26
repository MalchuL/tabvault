# Browser tab capture messages

`TABVAULT_SAVE_TABS` accepts browser `tabs`, an explicit `closeAfterSave`
boolean, and one destination.

| Destination | Fields                              | Effect                                                                                   |
| ----------- | ----------------------------------- | ---------------------------------------------------------------------------------------- |
| `auto`      | `kind`                              | Puts one eligible tab first in Unassigned or creates a session for multiple tabs.        |
| `session`   | `kind`, optional `name`             | Creates a session collection with the supplied name or a local timestamp.                |
| `window`    | `kind`                              | Creates a session collection using the source window’s custom name or a local timestamp. |
| `new`       | `kind`, `name`, optional `color`    | Creates a manual collection.                                                             |
| `existing`  | `kind`, `groupId`, optional `order` | Adds to the given collection, or Unassigned for a null ID. Defaults to `append`.         |
| `split`     | `kind`, `groups`                    | Each `{ tabIds, name, color? }` entry creates a manual collection for its eligible tabs. |

The popup's **Save current tab to Unassigned** button sends `existing` with
`groupId: null`, `order: "prepend"` and `closeAfterSave: false`. Workers from
before the introduction of `auto` also accept this destination and append the
tab to Unassigned using their original ordering.

The worker commits all saved records together in the local library. A successful
response includes `success: true`, `savedCount`, `closedCount`, and
`skippedCount`. Skipped entries include unsupported pages and repeated browser
tab IDs. Repeated URLs from distinct tabs remain separate saved occurrences.
Invalid requests and local write failures return `{ success: false, error }`.

When closing is requested, the worker reserves undo space in Chrome session
storage before checking each saved tab's URL and pending navigation again.
If the reservation fails, the save still succeeds and returns `closedCount: 0`
with a `warning` explaining why the tabs stayed open. `closedCount` counts only
successful removals, which return an `undoToken`. If the final session write
fails, the running worker keeps the confirmed removals available for undo
until the token expires.

`TABVAULT_GET_CLOSE_UNDO` returns the latest confirmed
`{ undoToken, closedCount, expiresAt }` receipt or `null`.

`TABVAULT_UNDO_CLOSE` accepts that `undoToken` for ten seconds and consumes it
once. Its response is `{ success, restoredCount, error? }`. Undo restores pages in
tab order with their pinned state, using the original window when it still
exists. The saved library records remain available after undo.

The popup reads the latest unexpired entry from Chrome session storage when it
opens and when the worker updates the entries. It uses the entry's tab count
and original expiry so reopening the popup preserves the remaining time. The
worker continues to own writes and token consumption.

Successful captures update up to five recent collection IDs at
`tabvault.recentCollections` in Chrome local storage. Backend sync can retry from
pending changes. `TABVAULT_FAST_SAVE_AND_CLOSE` uses `auto` after filtering
unsupported pages and duplicate IDs, closes saved tabs and returns `serverSynced`.
