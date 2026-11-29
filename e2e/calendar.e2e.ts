/** Pick a year, and open a day by click and by keyboard. */
import { describe, expect, test } from "bun:test";
import type { Page } from "playwright-core";
import { CLAUDE, ENGINES, GPT, eventually, load, useApp } from "./helpers";

/** The years that the calendar draws cells for. */
const years = (page: Page) =>
  page.evaluate(() => [
    ...new Set(
      [
        ...document.querySelectorAll<SVGElement>("#calendar-svg [data-day]"),
      ].map((cell) => cell.dataset.day!.slice(0, 4)),
    ),
  ]);

/** The text of an element, with its line breaks as spaces. */
const text = async (page: Page, selector: string) =>
  (await page.locator(selector).innerText()).replace(/\s+/g, " ");

for (const [name, type] of ENGINES)
  describe(name, () => {
    const open = useApp(type);

    test("view: a click and the arrow keys pick a year", async () => {
      const page = await open();
      await load(page, GPT, CLAUDE);
      expect(await years(page)).toEqual(["2024", "2025"]);
      // Step 1: A click on the tab.
      await page.locator("#year-tab-2025").click();
      await eventually(async () => expect(await years(page)).toEqual(["2025"]));
      expect(await page.locator("#summary-title").innerText()).toBe(
        "4 prompts in 2025",
      );
      // Step 2: The left arrow on the picked tab. A click does not focus the
      // radio in every engine, so focus it first.
      await page.locator("#year-tab-2025 input").focus();
      await page.keyboard.press("ArrowLeft");
      await eventually(async () => expect(await years(page)).toEqual(["2024"]));
      expect(await page.locator("#summary-title").innerText()).toBe(
        "1 prompt in 2024",
      );
    });

    test("day: a click opens the sheet with the counts", async () => {
      const page = await open();
      await load(page, GPT, CLAUDE);
      await page.locator('#calendar-svg [data-day="2025-03-14"]').click();
      await page.locator("#calendar-sheet[data-open]").waitFor();
      expect(await text(page, "#calendar-sheet")).toBe(
        "Fri, Mar 14, 2025 3 prompts ChatGPT 2 Plan a trip 2 Claude 1 Write an essay 1",
      );
    });

    test("day: Enter opens the sheet, Escape closes it and focus returns to the day", async () => {
      const page = await open();
      await load(page, GPT, CLAUDE);
      // Step 1: Tab from the year tabs into the calendar's one tab stop.
      await page.locator("#year-tab-all input").focus();
      await page.keyboard.press("Tab");
      const day = await page.evaluate(
        () => document.activeElement?.getAttribute("data-day") ?? "",
      );
      expect(day).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      // Step 2: Enter opens the sheet for that day and moves focus into it.
      await page.keyboard.press("Enter");
      await page.locator("#calendar-sheet[data-open]").waitFor();
      const date = new Date(`${day}T00:00:00Z`).toLocaleDateString("en-US", {
        weekday: "short",
        month: "short",
        day: "numeric",
        year: "numeric",
        timeZone: "UTC",
      });
      expect(await page.locator("#calendar-sheet-date").innerText()).toBe(date);
      expect(
        await page.evaluate(() =>
          document.activeElement?.closest("#calendar-sheet") ? true : false,
        ),
      ).toBe(true);
      // Step 3: Escape closes it and gives focus back to the day.
      await page.keyboard.press("Escape");
      await page
        .locator("#calendar-sheet[data-open]")
        .waitFor({ state: "detached" });
      expect(
        await page.evaluate(() =>
          document.activeElement?.getAttribute("data-day"),
        ),
      ).toBe(day);
    });
  });
