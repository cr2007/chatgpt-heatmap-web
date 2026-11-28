import type { CalHeatmapDay } from "@/lib/types";
import type { YearView } from "@/lib/layout";
import { buildIndex, searchZones, zoneList } from "@/lib/time-zones";

/** What the page lets an agent read and change. Chat titles are not in it. */
export interface AgentPage {
  /** The views in the year tabs' order. */
  views: () => YearView[];
  /** The view on screen. */
  view: () => YearView;
  /** Shows a view, the same way a tap on its tab does. */
  pickView: (view: YearView) => void;
  /** The prompt counts of a `YYYY-MM-DD` local day, or undefined. */
  day: (date: string) => CalHeatmapDay | undefined;
  /** The IANA zone that sets the local day. */
  timeZone: () => string;
  /** Changes the zone, the same way the time zone field does. */
  setTimeZone: (zone: string) => void;
  /** True while the page shows the dark theme. */
  dark: () => boolean;
  /** Flips the theme, the same way the theme button does. */
  toggleTheme: () => void;
}

/** A tool as WebMCP's `registerTool` takes it. */
export interface Tool {
  name: string;
  description: string;
  inputSchema: object;
  annotations?: { readOnlyHint?: boolean };
  execute: (input: Record<string, unknown>) => Promise<unknown>;
}

const viewName = (v: YearView) => (v === "all" ? "all" : String(v));

/**
 * The page's WebMCP tools: read the state and a day, pick a view, set the
 * time zone, set the theme.
 *
 * @remarks
 * Nothing here reads a chat title or removes an export: a browser agent sends
 * what a tool returns to its model, and the app promises that the export
 * stays on the device. Each change goes through the page's own setters, so a
 * person sees it happen.
 *
 * @param page - The page's reads and setters ({@link AgentPage}).
 * @returns The tool definitions.
 */
export function agentTools(page: AgentPage): Tool[] {
  const state = () => ({
    views: page.views().map(viewName),
    view: viewName(page.view()),
    timeZone: page.timeZone(),
    theme: page.dark() ? "dark" : "light",
  });
  let index: ReturnType<typeof buildIndex> | undefined;
  return [
    {
      name: "get_state",
      description:
        "Read the heatmap's views (all years, or one year), the view on screen, the time zone and the theme.",
      inputSchema: { type: "object", properties: {} },
      annotations: { readOnlyHint: true },
      execute: async () => state(),
    },
    {
      name: "read_day",
      description:
        "Read how many prompts the loaded exports have on one local day, per provider. Chat titles are not given.",
      inputSchema: {
        type: "object",
        properties: {
          date: { type: "string", description: "The day, as YYYY-MM-DD." },
        },
        required: ["date"],
      },
      annotations: { readOnlyHint: true },
      execute: async ({ date }) => {
        if (typeof date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(date))
          return { error: "Give the date as YYYY-MM-DD." };
        const c = page.day(date) ?? { chatgpt: 0, claude: 0 };
        return { date, ...c, total: c.chatgpt + c.claude };
      },
    },
    {
      name: "set_view",
      description:
        'Show all years ("all") or one year ("2025") in the heatmap.',
      inputSchema: {
        type: "object",
        properties: { view: { type: "string" } },
        required: ["view"],
      },
      execute: async ({ view }) => {
        const next = page.views().find((v) => viewName(v) === String(view));
        if (next === undefined)
          return { error: `No view "${view}".`, ...state() };
        page.pickView(next);
        // React draws the change later, so the state still has the old view.
        return { ...state(), view: viewName(next) };
      },
    },
    {
      name: "set_time_zone",
      description:
        'Set the time zone that decides the local day. Takes a city, a zone, an abbreviation or an offset ("Kolkata", "Europe/Paris", "PST", "+5:30"); the best match wins.',
      inputSchema: {
        type: "object",
        properties: { query: { type: "string" } },
        required: ["query"],
      },
      execute: async ({ query }) => {
        index ??= buildIndex(zoneList());
        const [best] = searchZones(index, String(query ?? ""), 1);
        if (!String(query ?? "").trim() || !best)
          return { error: `No time zone matches "${query}".`, ...state() };
        page.setTimeZone(best.zone);
        return { ...state(), timeZone: best.zone };
      },
    },
    {
      name: "set_theme",
      description: 'Show the page in the "light" or the "dark" theme.',
      inputSchema: {
        type: "object",
        properties: { theme: { type: "string", enum: ["light", "dark"] } },
        required: ["theme"],
      },
      execute: async ({ theme }) => {
        if (theme !== "light" && theme !== "dark")
          return { error: 'Give "light" or "dark".', ...state() };
        if ((theme === "dark") !== page.dark()) page.toggleTheme();
        return { ...state(), theme };
      },
    },
  ];
}

/**
 * Registers {@link agentTools} with the browser's agent, when it has one.
 *
 * @param page - The page's reads and setters.
 * @param signal - Unregisters the tools when aborted.
 * @see https://webmachinelearning.github.io/webmcp/
 */
export function registerAgentTools(page: AgentPage, signal: AbortSignal) {
  const context = (
    document as Document & {
      modelContext?: {
        registerTool: (tool: Tool, options: { signal: AbortSignal }) => unknown;
      };
    }
  ).modelContext;
  for (const tool of agentTools(page))
    Promise.resolve(context?.registerTool(tool, { signal })).catch(() => {});
}
