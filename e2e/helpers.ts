/**
 * Shared set-up for the end-to-end tests: a server for the production build,
 * the three engines, a page that records errors, and synthetic exports.
 *
 * @remarks
 * All data is synthetic and the zone is UTC. Run the build first
 * (`bun --bun run build`); the `e2e` script does both.
 */
import { afterAll, afterEach, beforeAll, expect } from "bun:test";
import {
  chromium,
  firefox,
  webkit,
  type Browser,
  type BrowserContext,
  type BrowserType,
  type Page,
} from "playwright-core";

/** The three engines, as named in the tests. `bun test -t firefox` runs one. */
export const ENGINES: [string, BrowserType][] = [
  ["chromium", chromium],
  ["firefox", firefox],
  ["webkit", webkit],
];

/** Serves `dist/` read-only on a free port, and gives its address. */
function serveDist() {
  const dist = `${import.meta.dir}/../dist`;
  const server = Bun.serve({
    port: 0,
    async fetch(req) {
      const path = new URL(req.url).pathname;
      const file = Bun.file(dist + (path === "/" ? "/index.html" : path));
      return (await file.exists())
        ? new Response(file)
        : new Response("not found", { status: 404 });
    },
  });
  return { url: server.url.href, stop: () => server.stop(true) };
}

/** A page of the app, and what went wrong in it so far. */
export type App = Page & { problems: string[] };

/**
 * Launches one engine and one server for a `describe` block.
 *
 * @remarks
 * After each test, it closes the pages and fails the test when a page had a
 * page error, a console error or a CSP violation.
 *
 * @param type - The engine.
 * @param args - Extra launch flags (Chromium only).
 * @returns `open`: a new page on the welcome screen.
 */
export function useApp(type: BrowserType, args: string[] = []) {
  let browser: Browser;
  let contexts: BrowserContext[] = [];
  let pages: App[] = [];
  const server = serveDist();
  beforeAll(async () => {
    browser = await type.launch({ args });
  });
  afterEach(async () => {
    const problems = pages.flatMap((page) => page.problems);
    await Promise.all(contexts.map((context) => context.close()));
    contexts = [];
    pages = [];
    expect(problems).toEqual([]);
  });
  afterAll(async () => {
    await browser.close();
    await server.stop();
  });
  return async (): Promise<App> => {
    const context = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      timezoneId: "UTC",
      locale: "en-US",
    });
    contexts.push(context);
    const page = (await context.newPage()) as App;
    pages.push(page);
    page.problems = [];
    page.on("pageerror", (e) => page.problems.push(`pageerror: ${e.message}`));
    page.on("console", (m) => {
      if (m.type() === "error") page.problems.push(`console: ${m.text()}`);
    });
    // The console shows a CSP report too, but its text differs by engine.
    await page.addInitScript(() =>
      document.addEventListener("securitypolicyviolation", (e) =>
        console.error(`CSP blocked ${e.violatedDirective} ${e.blockedURI}`),
      ),
    );
    await page.goto(server.url);
    await page.locator("#welcome-file").waitFor({ state: "attached" });
    return page;
  };
}

/**
 * Runs an assertion again until it passes, for a change the page draws later.
 *
 * @param check - The assertion; it throws when it fails.
 * @param ms - How long to retry before the last error is thrown.
 */
export async function eventually(check: () => unknown, ms = 5000) {
  const end = Date.now() + ms;
  for (;;) {
    try {
      return await check();
    } catch (error) {
      if (Date.now() > end) throw error;
      await Bun.sleep(50);
    }
  }
}

/** One chat of a synthetic export: its title and its prompt times (UTC, ISO). */
type Chat = { title: string; prompts: string[] };

const sec = (iso: string) => Date.parse(iso) / 1000;

/** A ChatGPT export file with one visible user prompt per time. */
const chatgptFile = (chats: Chat[]) => ({
  name: "conversations.json",
  mimeType: "application/json",
  buffer: Buffer.from(
    JSON.stringify(
      chats.map((c) => ({
        title: c.title,
        create_time: sec(c.prompts[0]),
        mapping: Object.fromEntries(
          c.prompts.map((t, i) => [
            `m${i}`,
            {
              message: {
                author: { role: "user" },
                create_time: sec(t),
                content: { content_type: "text", parts: ["x"] },
                metadata: {},
              },
            },
          ]),
        ),
      })),
    ),
  ),
});

/** A Claude export file with one human message per time. */
const claudeFile = (chats: Chat[]) => ({
  name: "claude.json",
  mimeType: "application/json",
  buffer: Buffer.from(
    JSON.stringify(
      chats.map((c) => ({
        name: c.title,
        created_at: c.prompts[0],
        chat_messages: c.prompts.map((t) => ({
          sender: "human",
          created_at: t,
        })),
      })),
    ),
  ),
});

/**
 * A ChatGPT export: 3 prompts, 2 of them on 2025-03-14.
 * With {@link CLAUDE}: 5 prompts, 4 in 2025 and 1 in 2024.
 */
export const GPT = chatgptFile([
  {
    title: "Plan a trip",
    prompts: ["2025-03-14T09:00:00Z", "2025-03-14T09:05:00Z"],
  },
  { title: "Fix a bug", prompts: ["2024-11-02T12:00:00Z"] },
]);

/** A Claude export: 2 prompts, 1 on 2025-03-14 and 1 on 2025-03-15. */
export const CLAUDE = claudeFile([
  {
    title: "Write an essay",
    prompts: ["2025-03-14T20:00:00Z", "2025-03-15T08:00:00Z"],
  },
]);

/** A JSON file that is no export. */
export const NOT_AN_EXPORT = {
  name: "notes.json",
  mimeType: "application/json",
  buffer: Buffer.from('{"not":"an export"}'),
};

/**
 * Picks files with the welcome screen's file input, like a person does, and
 * waits for the loaded screen.
 */
export async function load(page: Page, ...files: (typeof GPT)[]) {
  await page.locator("#welcome-file").setInputFiles(files);
  await page.locator("#calendar-svg").waitFor({ timeout: 10_000 });
}
