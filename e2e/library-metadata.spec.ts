import { expect, test } from "@playwright/test";
import { openSchemaV5Library } from "./schema-v5-fixture";

const TAB_TITLE = "Agents can organize the web better than we can";

test("tracks viewed state and preserves editable agent review", async ({
  page,
}) => {
  await openSchemaV5Library(page);
  const viewed = page.getByTestId("tab-row-t-1001").getByRole("checkbox", {
    name: `Mark ${TAB_TITLE} as viewed`,
  });
  await expect(viewed).not.toBeChecked();
  await viewed.click();
  await expect(viewed).toBeChecked();

  const row = page.getByTestId("tab-row-t-1001");
  await row.hover();
  await row.getByLabel(`Edit ${TAB_TITLE}`).click();
  await page
    .getByLabel("agentReview", { exact: true })
    .fill("Concise agent summary");
  await page.getByRole("button", { name: "Save tab" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await row.hover();
  await row.getByLabel(`Edit ${TAB_TITLE}`).click();
  await expect(page.getByLabel("agentReview", { exact: true })).toHaveValue(
    "Concise agent summary"
  );

  await page.getByRole("button", { name: "Cancel" }).click();
  await page.getByLabel("Compact tab view").click();
});

test("editing a session description makes it manual when saved", async ({
  page,
}) => {
  await openSchemaV5Library(page);
  await page.getByLabel("Edit Session Aug 23 13:00").click();
  await expect(page.getByLabel("Category")).toHaveValue("session");
  await page.getByLabel("Description").fill("Curated by a human");
  await expect(page.getByLabel("Category")).toHaveValue("manual");
  await page.getByRole("button", { name: "Save collection" }).click();
  await expect(
    page
      .getByRole("navigation")
      .getByRole("link", { name: "Session Aug 23 13:00" })
  ).toBeVisible();

  const saved = await page.evaluate(() =>
    JSON.parse(localStorage.getItem("tabvault-v3") || "{}")
  );
  expect(
    saved.library.vaultGroups.find(
      (group: { id: string }) => group.id === "session"
    ).details.category
  ).toBe("manual");
});

test("the category dropdown can keep an edited collection as a session", async ({
  page,
}) => {
  await openSchemaV5Library(page);
  await page.getByLabel("Edit Session Aug 23 13:00").click();
  await page.getByLabel("Description").fill("A new session bucket");
  await expect(page.getByLabel("Category")).toHaveValue("manual");
  await page.getByLabel("Category").selectOption("session");
  await page.getByRole("button", { name: "Save collection" }).click();

  await expect
    .poll(() =>
      page.evaluate(() => {
        const vault = JSON.parse(localStorage.getItem("tabvault-v3") || "{}");
        return vault.library.vaultGroups?.find(
          (group: { id: string }) => group.id === "session"
        )?.details.category;
      })
    )
    .toBe("session");
});

test("renaming a session inline adds it to the sidebar until switched back", async ({
  page,
}) => {
  await openSchemaV5Library(page);
  await page
    .getByRole("button", { name: "Session Aug 23 13:00", exact: true })
    .click();
  const name = page.getByRole("textbox", {
    name: "Rename Session Aug 23 13:00",
  });
  await name.fill("Reading list");
  await name.press("Enter");
  const shortcut = page
    .getByRole("navigation")
    .getByRole("link", { name: "Reading list" });
  await expect(shortcut).toBeVisible();
  await page
    .getByRole("button", { name: "Change Reading list to Session" })
    .click();
  await expect(shortcut).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Change Reading list to Manual" })
  ).toBeVisible();
});

test("changing a session color on the board makes it manual", async ({
  page,
}) => {
  await openSchemaV5Library(page);
  await page
    .getByRole("button", { name: "Collection-group board view" })
    .click();
  await page
    .getByRole("button", { name: "Choose color for Session Aug 23 13:00" })
    .click();
  await page.getByRole("button", { name: "Set color to blue" }).click();
  await expect(
    page
      .getByRole("navigation")
      .getByRole("link", { name: "Session Aug 23 13:00" })
  ).toBeVisible();
});

test("incompatible browser data offers adjacent raw download and clear actions", async ({
  page,
}) => {
  await page.goto("/");
  await page.evaluate(() => {
    localStorage.clear();
    localStorage.setItem(
      "tabvault-v3",
      JSON.stringify({ schemaVersion: 1, tabs: [{ url: "legacy" }] })
    );
  });
  await page.reload();
  await expect(page.getByText("Recovery required")).toBeVisible();
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download raw data" }).click();
  expect((await download).suggestedFilename()).toMatch(
    /^tabvault-browser-recovery-.*\.json$/
  );
  await page.getByRole("button", { name: "Clear and start empty" }).click();
  await expect(page.getByText("All tabs", { exact: true })).toBeVisible();
});
