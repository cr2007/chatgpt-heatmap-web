/** WCAG 2.2 AA (contrast and target size included) on the loaded screen and its open parts, with axe-core. */
import { describe, expect, test } from "bun:test";
import { CLAUDE, ENGINES, GPT, load, useApp, type App } from "./helpers";

const AXE = await Bun.file(require.resolve("axe-core/axe.min.js")).text();

/** The axe rules that fail on the page, each with its first places. */
async function violations(page: App) {
  // Check the page at rest: mid fade-in a colour reads paler (Firefox in CI).
  await page.evaluate(() =>
    Promise.all(
      document.getAnimations().map((a) => a.finished.catch(() => {})),
    ),
  );
  // An evaluated script, not a script tag: the build's CSP blocks inline scripts.
  await page.evaluate(AXE);
  return page.evaluate(async () => {
    const axe = (window as unknown as { axe: { run: Function } }).axe;
    const r = await axe.run(document, {
      runOnly: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"],
    });
    return r.violations.map(
      (v: { id: string; nodes: { target: string[] }[] }) =>
        `${v.id}: ${v.nodes
          .slice(0, 3)
          .map((n) => n.target.join(" "))
          .join(", ")}`,
    );
  });
}

for (const [name, type] of ENGINES)
  describe(name, () => {
    const open = useApp(type);

    test("a11y: the loaded screen, an open day and the export help pass axe", async () => {
      const page = await open();
      await load(page, GPT, CLAUDE);
      expect(await violations(page)).toEqual([]);
      await page.locator("rect[data-day][tabindex='0']").first().focus();
      await page.keyboard.press("Enter");
      await page.locator(".day-sheet[data-open]").waitFor();
      expect(await violations(page)).toEqual([]);
      await page.keyboard.press("Escape");
      await page
        .getByRole("button", { name: /how to export/i })
        .first()
        .click();
      await page.locator("#export-help-providers").waitFor();
      expect(await violations(page)).toEqual([]);
    });
  });
