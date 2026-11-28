import { describe, expect, it } from "bun:test";
import type { YearView } from "@/lib/layout";
import { agentTools, type AgentPage } from "./agent-tools";

/** A page with two years; a view change lands later, as a React render does. */
function fakePage() {
  const s = { view: "all" as YearView, zone: "UTC", dark: false };
  const page: AgentPage = {
    views: () => ["all", 2024, 2025],
    view: () => s.view,
    pickView: (v) => queueMicrotask(() => (s.view = v)),
    day: (d) => (d === "2025-03-14" ? { chatgpt: 3, claude: 2 } : undefined),
    timeZone: () => s.zone,
    setTimeZone: (z) => (s.zone = z),
    dark: () => s.dark,
    toggleTheme: () => (s.dark = !s.dark),
  };
  const tools = Object.fromEntries(agentTools(page).map((t) => [t.name, t]));
  return { s, run: (name: string, input = {}) => tools[name]!.execute(input) };
}

describe("agent tools", () => {
  it("reads the state and a day, with no chat titles", async () => {
    const { run } = fakePage();
    expect(await run("get_state")).toEqual({
      views: ["all", "2024", "2025"],
      view: "all",
      timeZone: "UTC",
      theme: "light",
    });
    expect(await run("read_day", { date: "2025-03-14" })).toEqual({
      date: "2025-03-14",
      chatgpt: 3,
      claude: 2,
      total: 5,
    });
    expect(await run("read_day", { date: "2025-01-01" })).toMatchObject({
      total: 0,
    });
    expect(await run("read_day", { date: "March 14" })).toHaveProperty("error");
  });

  it("picks a view, and refuses one that does not exist", async () => {
    const { s, run } = fakePage();
    expect(await run("set_view", { view: "2025" })).toMatchObject({
      view: "2025",
    });
    expect(s.view).toBe(2025);
    expect(await run("set_view", { view: "1999" })).toHaveProperty("error");
    expect(s.view).toBe(2025);
  });

  it("sets the zone through the ranked search, typos and all", async () => {
    const { s, run } = fakePage();
    await run("set_time_zone", { query: "kolkta" });
    expect(s.zone).toMatch(/Kolkata|Calcutta/);
    expect(await run("set_time_zone", { query: "" })).toHaveProperty("error");
    expect(await run("set_time_zone", { query: "constructor" })).toBeDefined();
  });

  it("sets the theme only when it differs", async () => {
    const { s, run } = fakePage();
    await run("set_theme", { theme: "dark" });
    await run("set_theme", { theme: "dark" });
    expect(s.dark).toBe(true);
    expect(await run("set_theme", { theme: "blue" })).toHaveProperty("error");
  });
});
