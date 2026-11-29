/** Load, reject and remove exports: the first things a person does. */
import { describe, expect, test } from "bun:test";
import {
  CLAUDE,
  ENGINES,
  GPT,
  NOT_AN_EXPORT,
  eventually,
  load,
  useApp,
} from "./helpers";

const ERROR = "notes.json: no conversations found";
/** The headline with both exports. */
const BOTH = "5 prompts in 134 days";

for (const [name, type] of ENGINES)
  describe(name, () => {
    const open = useApp(type);

    test("load: a ChatGPT and a Claude export give the loaded screen", async () => {
      const page = await open();
      await load(page, GPT, CLAUDE);
      expect(await page.locator("#summary-title").innerText()).toBe(BOTH);
      expect(await page.locator("#figure-providers").innerText()).toContain(
        "3 ChatGPT, 2 Claude",
      );
    });

    test("load: a wrong file shows its error and keeps the page", async () => {
      const page = await open();
      // Step 1: On the welcome screen, the error shows and the screen stays.
      await page.locator("#welcome-file").setInputFiles(NOT_AN_EXPORT);
      await eventually(async () =>
        expect(await page.locator("#welcome-hero").innerText()).toContain(
          ERROR,
        ),
      );
      expect(await page.locator("#calendar-svg").count()).toBe(0);
      // Step 2: On the loaded screen, the error shows and the data stays.
      await load(page, GPT, CLAUDE);
      await page.locator("#add-export-file").setInputFiles(NOT_AN_EXPORT);
      await eventually(async () =>
        expect(await page.locator("#toasts").innerText()).toContain(ERROR),
      );
      expect(await page.locator("#summary-title").innerText()).toBe(BOTH);
    });

    test("toast: Remove an export, then Undo brings it back", async () => {
      const page = await open();
      await load(page, GPT, CLAUDE);
      await page.locator("#export-claude button[aria-label^='Remove']").click();
      await page.locator("#export-claude").waitFor({ state: "detached" });
      expect(await page.locator("#summary-title").innerText()).toBe(
        "3 prompts in 133 days",
      );
      await page.getByRole("button", { name: "Undo" }).click();
      await page.locator("#export-claude").waitFor();
      expect(await page.locator("#summary-title").innerText()).toBe(BOTH);
    });
  });
