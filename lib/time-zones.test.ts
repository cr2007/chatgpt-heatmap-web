import { describe, expect, it } from "bun:test";
import { check, randomString } from "../test/property";
import {
  buildIndex,
  distance,
  nearestFirst,
  placeOf,
  searchZones,
  zoneLabel,
  zoneList,
} from "./time-zones";

describe("zoneList", () => {
  it("adds UTC and the computer's zone when the engine's list lacks them", () => {
    // Chromium's list has no "UTC"; a legacy name can be missing too.
    expect(zoneList("Asia/Calcutta", ["Asia/Kolkata", "Europe/Paris"])).toEqual(
      ["UTC", "Asia/Calcutta", "Asia/Kolkata", "Europe/Paris"],
    );
  });

  it("keeps one copy of each zone", () => {
    expect(zoneList("UTC", ["UTC", "Europe/Paris"])).toEqual([
      "UTC",
      "Europe/Paris",
    ]);
  });
});

describe("searchZones", () => {
  // January: no daylight saving time in the north, so offsets are fixed.
  const index = buildIndex(zoneList(), new Date(Date.UTC(2026, 0, 15)));
  const first = (q: string) => searchZones(index, q)[0]?.zone;
  const resolve = (z: string) =>
    new Intl.DateTimeFormat("en", { timeZone: z }).resolvedOptions().timeZone;

  /** Query, then the zone it must find first. */
  it.each([
    ["dubai", "Asia/Dubai"],
    ["Asia/Dubai", "Asia/Dubai"],
    ["new york", "America/New_York"],
    ["new_york", "America/New_York"],
    ["utc", "UTC"],
    ["kolkata", "Asia/Kolkata"],
    ["calcutta", "Asia/Kolkata"],
    ["kyiv", "Europe/Kyiv"],
    ["sao paulo", "America/Sao_Paulo"],
    ["são paulo", "America/Sao_Paulo"],
    ["ist", "Asia/Kolkata"],
    ["PST", "America/Los_Angeles"],
    ["gulf standard", "Asia/Dubai"],
    ["india standard time", "Asia/Kolkata"],
    // Typos: 1 wrong letter in a short name, 2 in a long one.
    ["dubay", "Asia/Dubai"],
    ["dubia", "Asia/Dubai"], // two letters swapped
    ["londn", "Europe/London"],
    ["tokio", "Asia/Tokyo"],
    ["newyork", "America/New_York"],
    ["singapur", "Asia/Singapore"],
    ["jerusalm", "Asia/Jerusalem"],
    ["johanesburg", "Africa/Johannesburg"],
    // Countries (Intl.DisplayNames from the tzdata country code).
    ["india", "Asia/Kolkata"],
    ["germany", "Europe/Berlin"],
    ["united arab emirates", "Asia/Dubai"],
    ["japan", "Asia/Tokyo"],
  ])("%s finds %s first", (q, zone) => {
    expect(first(q)).toBe(resolve(zone));
  });

  it("matches offsets in any common form", () => {
    for (const q of ["+4", "gmt+4", "UTC+04:00", "+04"])
      expect(searchZones(index, q).map((e) => e.zone)).toContain("Asia/Dubai");
    expect(searchZones(index, "+5:30").map((e) => e.zone)).toContain(
      resolve("Asia/Kolkata"),
    );
  });

  it("lists every candidate of an ambiguous abbreviation first", () => {
    expect(
      searchZones(index, "ist")
        .slice(0, 3)
        .map((e) => e.zone),
    ).toEqual(["Asia/Kolkata", "Europe/Dublin", "Asia/Jerusalem"].map(resolve));
  });

  it("finds nothing for text that is no zone", () => {
    expect(searchZones(index, "zzzz")).toEqual([]);
    expect(searchZones(index, "Mars/Base")).toEqual([]);
  });

  it("does not read the prototype of the abbreviation table", () => {
    for (const q of ["constructor", "__proto__", "toString", "hasOwnProperty"])
      expect(() => searchZones(index, q)).not.toThrow();
  });

  /** Query parts: prototype keys, abbreviations, offsets, cities, odd text. */
  const PARTS = [
    ...Object.getOwnPropertyNames(Object.prototype),
    "__proto__",
    "IST",
    "est",
    "+5:30",
    "gmt-3",
    "UTC+14",
    "-0",
    "new york",
    "kolkata",
    "Asia/",
    "\u00e9",
    "(",
    "[",
    "\\",
    "*",
    "  ",
    "_",
  ];

  it("never throws for random text, and gives only listed zones", async () => {
    const zones = new Set(zoneList());
    await check(
      (r, size) => {
        let q = "";
        for (let n = r.int(1, Math.min(2, size)); n > 0; n--)
          q += r.bool(0.7) ? r.pick(PARTS) : randomString(r, size);
        return { q: r.bool(0.3) ? q.toUpperCase() : q, limit: r.int(1, 80) };
      },
      ({ q, limit }) => {
        const found = searchZones(index, q, limit).map((e) => e.zone);
        expect(found.length).toBeLessThanOrEqual(limit);
        expect(new Set(found).size).toBe(found.length);
        for (const zone of found) expect(zones.has(zone)).toBe(true);
      },
      // The typo search costs about 4 ms a query: keep the run short.
      { runs: 150, maxSize: 8 },
    );
  });
});

describe("nearestFirst", () => {
  const date = new Date(Date.UTC(2026, 0, 15));
  /** Home zone, then the zones that must follow UTC, in order. The
   *  neighbours are real: Dhaka is 245 km from Kolkata, Toronto 550 km
   *  from New York (tzdata coordinates, 0.1 degree). */
  it.each([
    ["Asia/Dubai", ["Asia/Dubai", "Asia/Qatar", "Asia/Muscat", "Asia/Bahrain"]],
    ["Asia/Kolkata", ["Asia/Kolkata", "Asia/Dhaka", "Asia/Thimphu"]],
    [
      "America/New_York",
      ["America/New_York", "America/Toronto", "America/Detroit"],
    ],
    ["Europe/London", ["Europe/London", "Europe/Guernsey", "Europe/Jersey"]],
  ] as const)("from %s", (home, after) => {
    const resolve = (z: string) =>
      new Intl.DateTimeFormat("en", { timeZone: z }).resolvedOptions().timeZone;
    const list = nearestFirst(buildIndex(zoneList(home), date, home)).map(
      (e) => e.zone,
    );
    expect(list.slice(0, after.length + 1)).toEqual(
      ["UTC", ...after].map((z) => (z === "UTC" ? z : resolve(z))),
    );
  });

  it("finds the place of a legacy name and measures in km", () => {
    const kolkata = placeOf("Asia/Calcutta")!;
    expect(kolkata.cc).toBe("IN");
    // Kolkata to Dhaka by great circle: about 245 km.
    expect(Math.round(distance(kolkata, placeOf("Asia/Dhaka")!))).toBeWithin(
      235,
      255,
    );
    expect(placeOf("UTC")).toBeUndefined();
  });

  it("keeps the sign of a place less than one degree west or south", () => {
    // zone.tab: London "-0000731", Galapagos "-0054"; Number("-00") is -0.
    expect(placeOf("Europe/London")!.lon).toBeLessThan(0);
    expect(placeOf("Pacific/Galapagos")!.lat).toBeLessThan(0);
  });
});

describe("zoneLabel", () => {
  it("shows the city's current name, with spaces", () => {
    // Chromium resolves "Kolkata" to the old id.
    expect(zoneLabel("Asia/Calcutta")).toBe("Asia/Kolkata");
    expect(zoneLabel("Asia/Saigon")).toBe("Asia/Ho Chi Minh");
    expect(zoneLabel("America/Port_of_Spain")).toBe("America/Port of Spain");
    expect(zoneLabel("America/North_Dakota/New_Salem")).toBe(
      "America/North Dakota/New Salem",
    );
    expect(zoneLabel("UTC")).toBe("UTC");
  });
});
