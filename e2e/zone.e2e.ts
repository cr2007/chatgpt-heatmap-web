/** Change the time zone with the keyboard. */
import { describe, expect, test } from "bun:test";
import { CLAUDE, ENGINES, GPT, eventually, load, useApp } from "./helpers";

for (const [name, type] of ENGINES)
  describe(name, () => {
    const open = useApp(type);

    test("zone: a city with a typo, picked with Enter, changes the days and keeps focus; the option reads as words", async () => {
      const page = await open();
      await load(page, GPT, CLAUDE);
      const busiest = page.locator("#figure-busiest-day");
      expect(await busiest.innerText()).toContain("3 prompts");
      const field = page.locator("#bar-time-zone");
      await field.focus();
      await page.keyboard.type("kolkta");
      const first = page.locator("[role=option]").first();
      await first.waitFor();
      // The parts of a name have spaces, so a screen reader reads words.
      expect(await first.textContent()).toMatch(
        /^Kolkata India India Standard Time GMT\+5:30$/,
      );
      await page.keyboard.press("Enter");
      // Kolkata is UTC+5:30, so the Claude prompt of 20:00 UTC on Mar 14 moves to Mar 15.
      await eventually(async () =>
        expect(await busiest.innerText()).toContain("2 prompts"),
      );
      expect(await field.inputValue()).toBe("Asia/Kolkata");
      expect(await page.locator("#summary-range").innerText()).toContain(
        "counted in Asia/Kolkata time",
      );
      expect(await page.evaluate(() => document.activeElement?.id)).toBe(
        "bar-time-zone",
      );
    });
  });
