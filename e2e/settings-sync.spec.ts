import { expect } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { openSchemaV5Library } from "./schema-v5-fixture";
import { readVault, seedServer, test } from "./transfer-fixture";

test("Check now reports invalid and reachable drafts without saving or syncing", async ({
  page,
  server,
}) => {
  await page.goto("/settings");
  await page.getByRole("button", { name: "Backend preferred" }).click();
  const endpoint = page.getByLabel("API endpoint");
  const check = page.getByRole("button", { name: "Check now" });
  const notifications = page.getByRole("region", { name: /Notifications/ });
  await endpoint.fill("invalid");
  await check.click();
  await expect(notifications.getByText(/HTTP or HTTPS/)).toBeVisible();

  const requests: string[] = [];
  page.on("request", request => {
    if (request.url().startsWith(server.url)) requests.push(request.url());
  });
  await endpoint.fill(server.url);
  await page.getByLabel("API key", { exact: true }).fill(server.apiKey);
  await check.click();
  const result = /Server reachable.*Save & check/;
  await expect(notifications.getByText(result)).toBeVisible();
  await expect(page.getByRole("main").getByText(result)).toBeVisible();
  expect(requests).toEqual([`${server.url}/api/v1/health`]);
  expect(
    await page.evaluate(() => localStorage.getItem("tabvault-api-key"))
  ).toBeNull();
  await expect(page.getByText("Synced to server")).toHaveCount(0);
});

test("Settings follows a connection saved in another window and preserves unsaved edits", async ({
  page,
  context,
  server,
}) => {
  await context.route("http://offline.test/**", route => route.abort());
  await page.goto("/settings");
  await page.getByRole("button", { name: "Backend preferred" }).click();
  const endpoint = page.getByLabel("API endpoint");
  await endpoint.fill("http://offline.test");
  await page.getByRole("button", { name: "Save & check" }).click();
  await expect(page.getByRole("alert")).toContainText("Sync paused");
  const clear = page.getByRole("button", { name: "Clear server library" });
  const confirm = page.getByRole("button", { name: "Confirm clear" });
  const refresh = page.getByRole("button", { name: "Refresh library now" });
  await clear.click();
  await expect(confirm).toBeVisible();

  const other = await context.newPage();
  await other.goto("/settings");
  const otherEndpoint = other.getByLabel("API endpoint");
  const save = other.getByRole("button", { name: "Save & check" });
  await otherEndpoint.fill(server.url);
  await other.getByLabel("API key", { exact: true }).fill(server.apiKey);
  await save.click();
  const synced = page.getByText("Synced to server", { exact: true });
  await expect(synced).toBeVisible();
  await expect(endpoint).toHaveValue(server.url);
  await expect(page.getByLabel("API key", { exact: true })).toHaveValue(
    server.apiKey
  );
  await expect(confirm).toHaveCount(0);

  // Only the first window fails to read the next saved endpoint.
  await clear.click();
  await page.evaluate(() => {
    const read = Storage.prototype.getItem;
    Storage.prototype.getItem = function (key) {
      const value = read.call(this, key);
      if (
        key === "tabvault-local-server-url" &&
        value === "http://offline.test"
      )
        throw new Error("Storage unavailable");
      return value;
    };
  });
  await otherEndpoint.fill("http://offline.test");
  await save.click();
  await expect(page.getByRole("main").getByRole("alert")).toContainText(
    "Could not read the saved connection"
  );
  await expect(confirm).toHaveCount(0);
  await expect(synced).toHaveCount(0);
  await expect(refresh).toBeDisabled();
  await expect(endpoint).toHaveValue(server.url);
  await otherEndpoint.fill(server.url);
  await save.click();
  await expect(synced).toBeVisible();
  await expect(refresh).toBeEnabled();

  await endpoint.fill("http://draft.test");
  await other.getByRole("button", { name: "Local only" }).click();
  await other.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("button", { name: "Set up sync" })).toBeVisible();
  await expect(endpoint).toHaveValue("http://draft.test");
  await expect(synced).toHaveCount(0);
  await expect(refresh).toBeDisabled();
});

test("a successful sidebar retry clears only checks for the saved connection", async ({
  page,
  server,
}) => {
  const health = `${server.url}/api/v1/health`;
  await page.route(health, route => route.abort());
  await page.goto("/settings");
  await page.getByRole("button", { name: "Backend preferred" }).click();
  await page.getByLabel("API endpoint").fill(server.url);
  const key = page.getByLabel("API key", { exact: true });
  await key.fill(server.apiKey);
  await page.getByRole("button", { name: "Save & check" }).click();
  const warning = page.getByRole("main").getByRole("alert");
  await expect(warning).toContainText("Could not reach the server");
  const check = page.getByRole("button", { name: "Check now" });
  const notifications = page.getByRole("region", { name: /Notifications/ });
  await check.click();
  await expect(
    notifications.getByText(/Could not reach the server/)
  ).toBeVisible();
  await expect(warning).toHaveCount(1);
  await page.unroute(health);
  await check.click();
  await expect(
    notifications.getByText(/Sync pending.*Refresh library now/)
  ).toBeVisible();
  await expect(warning).toContainText("Sync paused");
  const retry = page.getByRole("button", {
    name: "Refresh library",
    exact: true,
  });
  await retry.click();
  await expect(
    page.getByText("Synced to server", { exact: true })
  ).toBeVisible();
  await expect(warning).toHaveCount(0);
  await check.click();
  await expect(
    notifications.getByText(/Server reachable.*Last synced/)
  ).toBeVisible();

  await key.fill("invalid-draft-key");
  await check.click();
  await expect(notifications.getByText(/Check the API key/)).toBeVisible();
  await expect(warning).toContainText("Check the API key");
  await retry.click();
  await expect(retry).toBeEnabled();
  await expect(warning).toContainText("Check the API key");
});

test("switching servers protects pending edits and explains recovery before and after saving", async ({
  page,
  server,
}) => {
  await openSchemaV5Library(page);
  await page.evaluate(() => {
    const vault = JSON.parse(localStorage.getItem("tabvault-v3")!);
    vault.sync.generation = "previous-library";
    localStorage.setItem("tabvault-v3", JSON.stringify(vault));
  });
  await page.reload();
  await page.getByTestId("tab-row-t-1001").getByRole("checkbox").click();
  await expect
    .poll(async () => Object.keys((await readVault(page)).sync.pending).length)
    .toBeGreaterThan(0);
  const local = await readVault(page);
  const posts: unknown[] = [];
  page.on("request", request => {
    if (request.method() === "POST" && request.url().endsWith("/sync"))
      posts.push(request.postDataJSON());
  });
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByRole("button", { name: "Backend preferred" }).click();
  const endpoint = page.getByLabel("API endpoint");
  const key = page.getByLabel("API key", { exact: true });
  const check = page.getByRole("button", { name: "Check now" });
  const adopt = page.getByRole("button", {
    name: "Export local copy and load server library",
  });
  await endpoint.fill(server.url);
  await key.fill("invalid-test-key");
  await check.click();
  const warning = page.getByRole("main").getByRole("alert");
  await expect(warning).toContainText("Check the API key");
  await key.fill(server.apiKey);
  await expect(warning).toHaveCount(0);
  await check.click();
  await expect(warning).toContainText("different library");
  await expect(adopt).toBeDisabled();
  expect(
    await page.evaluate(() => localStorage.getItem("tabvault-storage-mode"))
  ).toBe("local");

  await page.getByRole("button", { name: "Save & check" }).click();
  await expect(warning).toContainText("Sync paused");
  await expect(warning).toContainText("different library");
  await expect(page.getByText("Server connected")).toHaveCount(0);
  await expect(adopt).toBeEnabled();
  await page.reload();
  await expect(warning).toContainText("different library");
  await expect(endpoint).toHaveValue(server.url);
  await check.click();
  await expect(
    page
      .getByRole("region", { name: /Notifications/ })
      .getByText(/different library/)
  ).toBeVisible();
  await expect(warning).toHaveCount(1);
  expect(await readVault(page)).toEqual(local);
  await page.getByRole("button", { name: /^All Tabs/ }).click();
  await page
    .getByRole("link", { name: "Connection and recovery settings" })
    .click();
  await endpoint.fill("http://127.0.0.1:1");
  await expect(adopt).toBeDisabled();
  await expect(
    page.getByRole("button", { name: "Refresh library now" })
  ).toBeDisabled();
  await endpoint.fill(server.url);
  expect(posts).toEqual([]);

  page.once("dialog", dialog => dialog.accept());
  const download = page.waitForEvent("download");
  await adopt.click();
  const backup = JSON.parse(
    await readFile(await (await download).path(), "utf8")
  );
  expect(backup).toEqual(local);
  await expect(
    page.getByText("Synced to server", { exact: true })
  ).toBeVisible();
  expect(posts).toEqual([{ schemaVersion: 5, generation: null, changes: [] }]);
  await expect(warning).toHaveCount(0);
  const remote = (await (await server.request.get("health")).json()).generation;
  expect((await readVault(page)).sync.generation).toBe(remote);
});

test("clearing only the server immediately marks the browser copy as out of sync", async ({
  page,
  server,
}) => {
  await seedServer(server);
  await openSchemaV5Library(page);
  await page.goto("/settings");
  await page.getByRole("button", { name: "Backend preferred" }).click();
  await page.getByLabel("API endpoint").fill(server.url);
  await page.getByLabel("API key", { exact: true }).fill(server.apiKey);
  await page.getByRole("button", { name: "Save & check" }).click();
  const synced = page.getByText("Synced to server", { exact: true });
  await expect(synced).toBeVisible();
  const vault = await readVault(page);
  expect(vault.library.tabs.length).toBeGreaterThan(0);
  await page.getByRole("button", { name: "Clear server library" }).click();
  await page.getByRole("button", { name: "Confirm clear" }).click();
  await expect(page.getByRole("main").getByRole("alert")).toContainText(
    "different library"
  );
  await expect(synced).toHaveCount(0);
  expect(await readVault(page)).toEqual(vault);
});

test("offline settings retain a local copy and local-only mode dismisses the failure", async ({
  page,
}) => {
  await openSchemaV5Library(page);
  const vault = await readVault(page);
  await page.route("http://offline.test/**", route => route.abort());
  await page.goto("/settings");
  await page.getByRole("button", { name: "Backend preferred" }).click();
  await page.getByLabel("API endpoint").fill("http://offline.test");
  await page.getByRole("button", { name: "Save & check" }).click();
  const warning = page.getByRole("main").getByRole("alert");
  await expect(warning).toContainText("Could not reach the server");
  await page.setViewportSize({ width: 320, height: 680 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    320
  );
  await page.getByRole("button", { name: "Local only" }).click();
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(warning).toHaveCount(0);
  await page.reload();
  await expect(
    page.getByRole("button", { name: "Local only" })
  ).toHaveAttribute("aria-pressed", "true");
  await expect(warning).toHaveCount(0);
  expect(await readVault(page)).toEqual(vault);
});
