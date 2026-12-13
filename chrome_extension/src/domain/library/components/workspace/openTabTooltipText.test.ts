import { describe, expect, it } from "vitest";
import { openTabSearch } from "../../openTabs";
import { openTabTooltipText } from "./openTabTooltipText";

describe("openTabTooltipText", () => {
  it.each([
    "https://example.com:8443/path?q=one#two",
    "chrome://settings/privacy",
    "about:blank",
    "file:///tmp/report.html",
    "",
    "New tab",
  ])("preserves short display text %s", text => {
    expect(openTabTooltipText(text, undefined, true)).toBe(text);
  });

  it.each([
    "https://example.com/",
    "https://example.com/?q=",
    "data:text/plain,",
  ])("bounds unbroken text after %s", prefix => {
    const text = prefix + "x".repeat(100_000);
    const preview = openTabTooltipText(text, undefined, true);
    expect(preview).toBe(text.slice(0, 159) + "…");
  });

  it("keeps the original origin and a distant highlighted URL match", () => {
    const url = `https://example.com:8443/${"x".repeat(1000)}?find=Report[1]`;
    const search = openTabSearch("report[1]");
    const preview = openTabTooltipText(url, search, true);
    expect(preview).toMatch(/^https:\/\/example\.com:8443…/);
    expect(search?.exec(preview)?.[0]).toBe("Report[1]");
    expect(preview.length).toBeLessThanOrEqual(160);
  });

  it("keeps a distant title match in a bounded preview", () => {
    const title = `${"x".repeat(1000)} Quarterly report`;
    expect(
      openTabTooltipText(title, openTabSearch("Quarterly"), false)
    ).toMatch(/^….{8}Quarterly report$/);
  });
});
