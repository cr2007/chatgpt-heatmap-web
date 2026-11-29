/**
 * The WebMCP tools of the page. Chromium only: it is the one engine with
 * `document.modelContext`, behind a flag.
 */
import { describe, expect, test } from "bun:test";
import { chromium, type Page } from "playwright-core";
import { CLAUDE, GPT, eventually, load, useApp } from "./helpers";

/** The page's `document.modelContext`, which only a flagged Chromium has. */
type ModelContext = {
  getTools: () => Promise<{ name: string }[]>;
  executeTool: (tool: object, input: object) => Promise<string>;
};

/** The names of the registered tools. */
const toolNames = (page: Page) =>
  page.evaluate(async () => {
    const context = (document as unknown as { modelContext: ModelContext })
      .modelContext;
    return (await context.getTools()).map((tool) => tool.name).sort();
  });

/** Runs one tool through `document.modelContext` and gives its JSON result. */
const run = (page: Page, name: string, input: object = {}) =>
  page.evaluate(
    async ([name, input]) => {
      const context = (document as unknown as { modelContext: ModelContext })
        .modelContext;
      const tool = (await context.getTools()).find((t) => t.name === name)!;
      return JSON.parse(await context.executeTool(tool, input));
    },
    [name, input] as const,
  );

describe("chromium", () => {
  const open = useApp(chromium, ["--enable-features=WebMCP"]);

  test("agent: the 5 tools register, read_day reads a day and set_view picks a year", async () => {
    const page = await open();
    await load(page, GPT, CLAUDE);
    await eventually(async () =>
      expect(await toolNames(page)).toEqual([
        "get_state",
        "read_day",
        "set_theme",
        "set_time_zone",
        "set_view",
      ]),
    );
    expect(await run(page, "read_day", { date: "2025-03-14" })).toEqual({
      date: "2025-03-14",
      chatgpt: 2,
      claude: 1,
      total: 3,
    });
    expect((await run(page, "set_view", { view: "2024" })).view).toBe("2024");
    await eventually(async () =>
      expect(await page.locator("#summary-title").innerText()).toBe(
        "1 prompt in 2024",
      ),
    );
  });
});
