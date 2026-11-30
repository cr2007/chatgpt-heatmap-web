import { describe, it, expect } from "bun:test";
import { check, randomJson, type Random } from "../test/property";
import {
  dayFormatter,
  detectFormat,
  FIRST_PROMPT,
  outsideCount,
  outsideNote,
  summarizeChatGPT,
  summarizeClaude,
} from "./parse";

const FIXTURES = `${import.meta.dir}/../test/fixtures`;
const chatgpt = (await Bun.file(
  `${FIXTURES}/chatgpt-export.json`,
).json()) as unknown[];
const claude = (await Bun.file(
  `${FIXTURES}/claude-export.json`,
).json()) as unknown[];

describe("detectFormat", () => {
  it.each([
    ["chatgpt", chatgpt],
    ["claude", claude],
    ["unknown", []],
    ["unknown", [{ foo: "bar" }]],
    ["unknown", [{ create_time: "string", mapping: {} }]],
    ["unknown", [{ create_time: 1, mapping: null }]],
    ["unknown", [{ create_time: 1, mapping: 5 }]],
    ["unknown", [{ created_at: "x", chat_messages: "no" }]],
  ] as [ReturnType<typeof detectFormat>, unknown[]][])(
    "detects %s",
    (expected, input) => {
      expect(detectFormat(input)).toBe(expected);
    },
  );
});

describe("titles", () => {
  it.each([
    ["chatgpt", chatgpt.map(summarizeChatGPT)],
    ["claude", claude.map(summarizeClaude)],
  ])("%s trims titles and keeps a missing one empty", (_name, parsed) => {
    const titles = parsed.map((c) => c.title);
    // A blank, empty or null title becomes "", so the UI can tell it apart.
    expect(titles).toContain("");
    expect(titles).not.toContain("   ");
    // A chat really named "Untitled" keeps its name, once.
    expect(titles.filter((t) => t === "Untitled")).toHaveLength(1);
  });
});

describe("summarizeChatGPT", () => {
  it("skips malformed conversations and times instead of throwing", () => {
    const bad = [
      { title: "No mapping", create_time: 1 },
      {
        title: "Bad time",
        create_time: 1,
        mapping: {
          a: {
            message: {
              author: { role: "user" },
              create_time: Number.NaN,
              content: { content_type: "text" },
            },
          },
        },
      },
    ];
    expect(bad.map(summarizeChatGPT).flatMap((c) => c.times)).toEqual([]);
  });

  it("keeps a title that is not a string empty", () => {
    expect([{ title: 5, mapping: {} }].map(summarizeChatGPT)[0]?.title).toBe(
      "",
    );
  });
});

describe("summarizeClaude", () => {
  it("skips malformed conversations and times instead of throwing", () => {
    const bad = [
      { name: "No messages", created_at: "2024-01-01T00:00:00Z" },
      {
        name: "Bad time",
        created_at: "x",
        chat_messages: [{ sender: "human", created_at: "not a date" }],
      },
    ];
    expect(bad.map(summarizeClaude).flatMap((c) => c.times)).toEqual([]);
  });

  it("skips a name or chat_messages of the wrong type", () => {
    expect([{ name: ["x"], chat_messages: {} }].map(summarizeClaude)).toEqual([
      { title: "", times: [] },
    ]);
    expect(
      [{ name: "Map", chat_messages: { a: 1 } }].map(summarizeClaude),
    ).toEqual([{ title: "Map", times: [] }]);
  });

  it("skips a created_at that is not a string, also one that cannot become text", () => {
    const at = (created_at: unknown) => ({ sender: "human", created_at });
    const c = summarizeClaude({
      chat_messages: [at({ toString: 1 }), at(1710072000000), at(null)],
    });
    expect(c).toEqual({ title: "", times: [] });
  });
});

describe("null parts", () => {
  it("reads a null conversation, node or message as empty", () => {
    const gpt = [null, { title: "n", mapping: { a: null, b: {} } }].map(
      summarizeChatGPT,
    );
    expect(gpt).toEqual([
      { title: "", times: [] },
      { title: "n", times: [] },
    ]);
    const cl = [null, { name: "n", chat_messages: [null] }].map(
      summarizeClaude,
    );
    expect(cl).toEqual([
      { title: "", times: [] },
      { title: "n", times: [] },
    ]);
  });
});

describe("dayFormatter", () => {
  it("keeps the cache of the current zone only", () => {
    const utc = dayFormatter("UTC");
    expect(dayFormatter("UTC")).toBe(utc); // same zone: reused
    dayFormatter("Asia/Kolkata");
    expect(dayFormatter("UTC")).not.toBe(utc); // the old cache was dropped
  });

  // Offsets of +5:30, +5:45 and +12:45, and zones with daylight saving time.
  const zones = [
    "UTC",
    "Asia/Kolkata",
    "Asia/Kathmandu",
    "Pacific/Chatham",
    "America/New_York",
    "Europe/London",
    "Australia/Lord_Howe",
  ];

  it("matches Intl for any time, although it caches 15-minute blocks", () => {
    let seed = 7;
    const random = () =>
      (seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31;
    for (const timeZone of zones) {
      const plain = new Intl.DateTimeFormat("sv-SE", {
        timeZone,
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
      });
      const cached = dayFormatter(timeZone);
      for (let i = 0; i < 20_000; i++) {
        const ms =
          Date.UTC(2020, 0, 1) + Math.floor(random() * 7 * 365 * 864e5);
        if (cached(ms) !== plain.format(ms))
          throw new Error(`${timeZone} at ${new Date(ms).toISOString()}`);
      }
    }
  });
});

describe("prompt dates", () => {
  it("counts only times from ChatGPT's launch to one day from now", () => {
    const msg = (created_at: string) => ({ sender: "human", created_at });
    const c = summarizeClaude({
      name: "Clock",
      chat_messages: [
        msg("1970-01-01T00:00:00Z"),
        msg("2022-11-29T23:59:59Z"),
        msg("2022-11-30T00:00:00Z"),
        msg("2100-01-01T00:00:00Z"),
      ],
    });
    expect(c.times).toEqual([Date.UTC(2022, 10, 30)]);
    expect(c.outside).toBe(3);
  });
});

describe("prompt dates, the upper edge", () => {
  it("counts a time 12 hours ahead (clock skew), not 36", () => {
    const msg = (h: number) => ({
      sender: "human",
      created_at: new Date(Date.now() + h * 36e5).toISOString(),
    });
    const c = summarizeClaude({ chat_messages: [msg(12), msg(36)] });
    expect(c.times).toHaveLength(1);
    expect(c.outside).toBe(1);
  });
});

describe("outsideNote", () => {
  it("says how many prompts do not count", () => {
    expect(outsideCount([{ title: "", times: [], outside: 2 }])).toBe(2);
    expect(outsideNote(1)).toBe(
      "1 prompt with a date before November 2022 or in the future does not count.",
    );
    expect(outsideNote(2)).toStartWith("2 prompts with a date");
  });
});

/**
 * A random conversation: any JSON value, or an export shape whose fields
 * often have the wrong type.
 */
function randomConversation(r: Random, size: number): unknown {
  const any = () => randomJson(r, size, 2);
  const maybe = <T>(right: () => T) => (r.bool() ? right() : any());
  const gptMessage = () => ({
    author: maybe(() => ({ role: maybe(() => "user") })),
    create_time: maybe(() => r.int(1.6e9, 1.8e9)),
    content: any(),
    metadata: any(),
  });
  const claudeMessage = () => ({
    sender: maybe(() => "human"),
    created_at: maybe(() => "2024-03-10T12:00:00Z"),
  });
  const list = <T>(make: () => T) =>
    Array.from({ length: r.int(0, size) }, make);
  return r.pick([
    any,
    () => ({
      title: any(),
      create_time: maybe(() => 1.7e9),
      mapping: maybe(() =>
        Object.fromEntries(
          list(() => [
            String(r.int(0, 99)),
            maybe(() => ({ message: maybe(gptMessage) })),
          ]),
        ),
      ),
    }),
    () => ({
      name: any(),
      created_at: maybe(() => "2024-03-10T12:00:00Z"),
      chat_messages: maybe(() => list(() => maybe(claudeMessage))),
    }),
  ])();
}

describe("summarize, random conversations", () => {
  it("never throws, and keeps only times in the counted range", async () => {
    await check(randomConversation, (conversation) => {
      const latest = Date.now() + 864e5;
      for (const summarizeOne of [summarizeChatGPT, summarizeClaude]) {
        const s = summarizeOne(conversation);
        expect(typeof s.title).toBe("string");
        for (const t of s.times) {
          expect(t).toBeGreaterThanOrEqual(FIRST_PROMPT);
          expect(t).toBeLessThanOrEqual(latest);
        }
      }
      // Upload passes only objects and arrays to detectFormat.
      if (typeof conversation === "object" && conversation !== null)
        detectFormat([conversation]);
    });
  });

  it("counts a prompt time only from ChatGPT's launch to one day from now", async () => {
    const now = Date.now();
    await check(
      (r, size) =>
        // Whole seconds, so the ChatGPT time in seconds is exact.
        Array.from({ length: r.int(0, size) }, () =>
          r.pick([
            () => r.int(-1e8, FIRST_PROMPT / 1000 - 1) * 1000, // before the launch
            () => r.int(FIRST_PROMPT / 1000, now / 1000 - 60) * 1000, // counts
            () => r.int((now + 864e5) / 1000 + 60, 8.64e12) * 1000, // after tomorrow
          ])(),
        ),
      (times) => {
        const counted = times.filter((t) => t >= FIRST_PROMPT && t <= now);
        const gpt = summarizeChatGPT({
          mapping: Object.fromEntries(
            times.map((t, i) => [
              i,
              { message: { author: { role: "user" }, create_time: t / 1000 } },
            ]),
          ),
        });
        const claude = summarizeClaude({
          chat_messages: times.map((t) => ({
            sender: "human",
            created_at: new Date(t).toISOString(),
          })),
        });
        for (const s of [gpt, claude]) {
          expect(s.times.toSorted()).toEqual(counted.toSorted());
          expect(s.outside ?? 0).toBe(times.length - counted.length);
        }
      },
    );
  });
});

describe("dayFormatter, random zone changes", () => {
  it("matches Intl when the zone changes between calls", async () => {
    const zones = [
      "UTC",
      "America/New_York",
      "Asia/Kolkata",
      "Asia/Kathmandu",
      "Pacific/Chatham",
    ];
    const plain = new Map(
      zones.map((timeZone) => [
        timeZone,
        new Intl.DateTimeFormat("sv-SE", {
          timeZone,
          year: "numeric",
          month: "2-digit",
          day: "2-digit",
        }),
      ]),
    );
    await check(
      (r, size) =>
        Array.from({ length: size }, () => ({
          zone: r.pick(zones),
          ms: r.int(FIRST_PROMPT, Date.UTC(2027, 0, 1)),
        })),
      (calls) => {
        for (const { zone, ms } of calls)
          expect(dayFormatter(zone)(ms)).toBe(plain.get(zone)!.format(ms));
      },
    );
  });
});
