import { sortGroups } from "@/domain/library/selectors";
import { readBrowserVault } from "@/domain/server/browserStorage";
import { synchronizeLibrary } from "@/domain/server/sync";
import { saveTabs } from "./tab-capture";

const MENU_ROOT = "tabvault-save-to";
const UNASSIGNED = `${MENU_ROOT}:unassigned`;
const COLLECTION = `${MENU_ROOT}:group:`;
let rendered = "";
let refresh: Promise<void> = Promise.resolve();

/**
 * Append the browser page to the collection selected in the native menu.
 * @param {chrome.contextMenus.OnClickData} info - Selected menu item and page context.
 * @param {chrome.tabs.Tab | undefined} tab - Browser tab that owns the clicked page.
 * @returns {void} Requests a nonclosing save for this page only.
 */
function savePage(
  info: chrome.contextMenus.OnClickData,
  tab?: chrome.tabs.Tab
) {
  const id = String(info.menuItemId);
  if (!tab || (id !== UNASSIGNED && !id.startsWith(COLLECTION))) return;
  void saveTabs({
    tabs: [tab],
    destination: {
      kind: "existing",
      groupId: id === UNASSIGNED ? null : id.slice(COLLECTION.length),
    },
    closeAfterSave: false,
  })
    .then(result => {
      if (result.savedCount) return synchronizeLibrary();
    })
    .catch(() => undefined);
}

/**
 * Synchronize collection titles after permission grants or library writes.
 * @returns {void} Queues native menu writes in storage event order.
 */
function refreshPageMenu() {
  const menus = chrome.contextMenus;
  if (!menus) return;
  if (!menus.onClicked.hasListener(savePage))
    menus.onClicked.addListener(savePage);
  refresh = refresh
    .then(async () => {
      if (
        !(await chrome.permissions.contains({ permissions: ["contextMenus"] }))
      )
        return;
      const vault = await readBrowserVault().catch(() => undefined);
      const groups = sortGroups(vault?.library.vaultGroups ?? []);
      const signature = JSON.stringify(
        groups.map(group => [group.id, group.details.name])
      );
      if (signature === rendered) return;
      await menus.removeAll();
      menus.create({
        id: MENU_ROOT,
        title: "Save to TabVault",
        contexts: ["page"],
        documentUrlPatterns: ["http://*/*", "https://*/*"],
      });
      menus.create({
        id: UNASSIGNED,
        parentId: MENU_ROOT,
        title: "Unassigned",
        contexts: ["page"],
      });
      for (const group of groups)
        menus.create({
          id: `${COLLECTION}${group.id}`,
          parentId: MENU_ROOT,
          title: group.details.name,
          contexts: ["page"],
        });
      rendered = signature;
    })
    .catch(() => {
      rendered = "";
    });
}

chrome.permissions?.onAdded.addListener(permissions => {
  if (permissions.permissions?.includes("contextMenus")) refreshPageMenu();
});
chrome.permissions?.onRemoved.addListener(permissions => {
  if (permissions.permissions?.includes("contextMenus")) rendered = "";
});
chrome.storage.onChanged?.addListener((changes, area) => {
  if (area === "local" && "tabvault-v3" in changes) refreshPageMenu();
});
refreshPageMenu();
