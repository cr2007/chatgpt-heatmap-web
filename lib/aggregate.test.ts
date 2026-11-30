import { describe, it, expect } from "bun:test";
import { aggregateDateData } from "./aggregate";
import { check, type Random } from "../test/property";
import {
  dayFormatter,
  FIRST_PROMPT,
  summarizeChatGPT,
  summarizeClaude,
} from "./parse";
import { summarize } from "./stats";
import type { ConversationSummary } from "./types";

const gpt: ConversationSummary[] = [
  { title: "Chat 1", times: at("2024-01-10", "2024-01-10", "2024-01-11") },
  { title: "Chat 2", times: at("2024-01-15") },
];

const claude: ConversationSummary[] = [
  { title: "Claude A", times: at("2024-01-11", "2024-01-12") },
];

/** Prompt times at noon UTC on the given days. */
function at(...days: string[]): number[] {
  return days.map((d) => Date.parse(`${d}T12:00:00Z`));
}

const FIXTURES = `${import.meta.dir}/../test/fixtures`;

describe("aggregateDateData", () => {
  it("returns null when nothing is loaded", () => {
    expect(aggregateDateData(null, null, "UTC")).toBeNull();
    expect(aggregateDateData([], [], "UTC")).toBeNull();
  });

  it("merges both providers on a shared day", () => {
    const r = aggregateDateData(gpt, claude, "UTC")!;
    expect(r.data["2024-01-11"]).toEqual({ chatgpt: 1, claude: 1 });
    expect(r.edges.chatgpt).toEqual([1, 1, 2]);
    expect(r.edges.claude).toEqual([1, 1, 1]);
  });

  it("breaks each day down by provider and chat", () => {
    const r = aggregateDateData(gpt, claude, "UTC")!;
    expect(r.dayTitles["2024-01-10"]).toEqual({
      chatgpt: [{ title: "Chat 1", count: 2 }],
      claude: [],
    });
    expect(r.dayTitles["2024-01-11"]).toEqual({
      chatgpt: [{ title: "Chat 1", count: 1 }],
      claude: [{ title: "Claude A", count: 1 }],
    });
  });

  it("keeps chats with the same title apart, busiest first", () => {
    const r = aggregateDateData(
      [
        { title: "New chat", times: at("2024-02-01") },
        { title: "Other", times: at("2024-02-01", "2024-02-01") },
        {
          title: "New chat",
          times: at("2024-02-01", "2024-02-01", "2024-02-01"),
        },
      ],
      null,
      "UTC",
    )!;
    expect(r.dayTitles["2024-02-01"].chatgpt).toEqual([
      { title: "New chat", count: 3 },
      { title: "Other", count: 2 },
      { title: "New chat", count: 1 },
    ]);
  });

  it("spans from the first to the last prompt day, as local dates", () => {
    const r = aggregateDateData(gpt, claude, "UTC")!;
    const local = (d: Date) => [d.getFullYear(), d.getMonth() + 1, d.getDate()];
    expect(local(r.from)).toEqual([2024, 1, 10]);
    expect(local(r.to)).toEqual([2024, 1, 15]);
  });

  it("lists a year that has prompts but no chat starts", async () => {
    const raw = await Bun.file(`${FIXTURES}/chatgpt-export.json`).json();
    const r = aggregateDateData(raw.map(summarizeChatGPT), null, "UTC")!;
    expect(r.years).toEqual([2024, 2025]);
  });

  it("merges two ChatGPT files with a Claude file", async () => {
    const [a, b, c] = await Promise.all(
      [
        "chatgpt-export.json",
        "chatgpt-export-2.json",
        "claude-export.json",
      ].map((f) => Bun.file(`${FIXTURES}/${f}`).json()),
    );
    const r = aggregateDateData(
      [...a, ...b].map(summarizeChatGPT),
      c.map(summarizeClaude),
      "UTC",
    )!;
    expect(r.data["2024-03-10"]).toEqual({ chatgpt: 3, claude: 2 });
  });
});

/** Zones with offsets of 0, -5 (with daylight saving time), +5:30, +5:45 and +12:45. */
const ZONES = [
  "UTC",
  "America/New_York",
  "Asia/Kolkata",
  "Asia/Kathmandu",
  "Pacific/Chatham",
];

/** Random chats; few titles, so two chats often share one. */
function randomChats(r: Random, size: number): ConversationSummary[] {
  return Array.from({ length: r.int(0, size) }, () => ({
    title: r.pick(["", "New chat", "Untitled", "Plan"]),
    times: Array.from({ length: r.int(0, size) }, () =>
      r.int(FIRST_PROMPT, Date.UTC(2026, 11, 31)),
    ),
  }));
}

describe("aggregateDateData with summarize, random chats", () => {
  it("counts each prompt once, and the figures and the provider split add up", async () => {
    await check(
      (r, size) => ({
        gpt: r.bool(0.8) ? randomChats(r, size) : null,
        claude: r.bool(0.8) ? randomChats(r, size) : null,
        zone: r.pick(ZONES),
      }),
      ({ gpt, claude, zone }) => {
        const prompts = (s: ConversationSummary[] | null) =>
          s?.reduce((n, c) => n + c.times.length, 0) ?? 0;
        const agg = aggregateDateData(gpt, claude, zone);
        if (!agg) return expect(prompts(gpt) + prompts(claude)).toBe(0);
        // Step 1: No day is negative, and each day's chats add up to the day.
        const sum = (chats: { count: number }[]) =>
          chats.reduce((n, c) => n + c.count, 0);
        let rows = 0;
        const total = { chatgpt: 0, claude: 0 };
        for (const [day, c] of Object.entries(agg.data)) {
          expect(c.chatgpt).toBeGreaterThanOrEqual(0);
          expect(c.claude).toBeGreaterThanOrEqual(0);
          expect(sum(agg.dayTitles[day].chatgpt)).toBe(c.chatgpt);
          expect(sum(agg.dayTitles[day].claude)).toBe(c.claude);
          rows += agg.dayTitles[day].chatgpt.length;
          rows += agg.dayTitles[day].claude.length;
          total.chatgpt += c.chatgpt;
          total.claude += c.claude;
        }
        expect(total).toEqual({
          chatgpt: prompts(gpt),
          claude: prompts(claude),
        });
        // Step 2: Two chats with one title stay two rows: one row per chat and day.
        const toDay = dayFormatter(zone);
        const days = (s: ConversationSummary[] | null) =>
          s?.reduce((n, c) => n + new Set(c.times.map(toDay)).size, 0) ?? 0;
        expect(rows).toBe(days(gpt) + days(claude));
        // Step 3: The figures add up, for all years and year by year.
        const stats = summarize(agg.data)!;
        expect(stats.total).toBe(total.chatgpt + total.claude);
        expect([stats.chatgpt, stats.claude]).toEqual([
          total.chatgpt,
          total.claude,
        ]);
        const byYear = agg.years.map((y) => summarize(agg.data, y)!.total);
        expect(byYear.reduce((a, b) => a + b, 0)).toBe(stats.total);
        const busiest = Math.max(
          ...Object.values(agg.data).map((c) => c.chatgpt + c.claude),
        );
        expect(stats.busiest.count).toBe(busiest);
        expect(stats.streak.days).toBeLessThanOrEqual(stats.activeDays);
        expect(stats.activeDays).toBeLessThanOrEqual(stats.span.days);
      },
    );
  });
});
