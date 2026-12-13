import { expect } from "@playwright/test";
import { openSchemaV5Library, schemaV5Vault } from "./schema-v5-fixture";
import {
  test,
  emptyVault,
  openTransfer,
  readVault,
  seedServer,
  serverDocument,
  expectedDocument,
} from "./transfer-fixture";

for (const backend of [false, true]) {
  test(`tag choices, creation, removal and cancellation (${backend ? "server" : "local"})`, async ({
    page,
    server,
  }) => {
    if (backend) {
      await seedServer(server, expectedDocument(schemaV5Vault));
      await openTransfer(page, emptyVault(), server);
      await page.goto("/");
    } else await openSchemaV5Library(page);
    const row = page.getByTestId("tab-row-t-1001");
    await row.getByRole("button", { name: /^Edit / }).click();
    const dialog = page.getByRole("dialog", { name: "Edit tab" });
    const input = dialog.getByLabel("Tags", { exact: true });
    await expect(dialog.getByLabel("Selected tags")).toHaveText("product");
    await input.fill("MC");
    await dialog.getByRole("button", { name: "mcp", exact: true }).click();
    await expect(dialog.getByLabel("Selected tags")).toHaveText("productmcp");
    await input.fill("MCP");
    await expect(
      dialog.getByText("Tag already added", { exact: true })
    ).toBeVisible();
    await input.press("Enter");
    await input.fill("  new topic  ");
    await dialog
      .getByRole("button", { name: "Add new tag “new topic”" })
      .click();
    await input.fill("keyboard tag");
    await input.press("Enter");
    await dialog
      .getByRole("button", { name: "Remove tag product", exact: true })
      .click();
    await dialog.getByRole("button", { name: "Save tab", exact: true }).click();
    await expect(dialog).toHaveCount(0);
    const expected = ["keyboard tag", "mcp", "new topic"];
    await expect
      .poll(async () =>
        (await readVault(page)).library.tabs
          .find(tab => tab.id === "t-1001")!
          .annotations.tags.toSorted()
      )
      .toEqual(expected);
    if (backend) {
      await expect
        .poll(async () =>
          (await serverDocument(server)).library.tabs
            .find(tab => tab.id === "t-1001")!
            .annotations.tags.toSorted()
        )
        .toEqual(expected);
    }
    await page.reload();
    await row.getByRole("button", { name: /^Edit / }).click();
    for (const tag of expected)
      await expect(
        dialog.getByLabel(`Remove tag ${tag}`, { exact: true })
      ).toBeVisible();
    await dialog
      .getByRole("button", { name: "Remove tag mcp", exact: true })
      .click();
    await input.fill("discard me");
    await input.press("Enter");
    await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
    await row.getByRole("button", { name: /^Edit / }).click();
    for (const tag of expected)
      await expect(
        dialog.getByLabel(`Remove tag ${tag}`, { exact: true })
      ).toBeVisible();
    expect(
      (await readVault(page)).library.tags.map(tag => tag.name)
    ).not.toContain("discard me");
  });
}
