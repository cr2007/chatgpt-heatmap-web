/**
 * A small seeded property test runner and the random JSON that several
 * property tests share.
 *
 * @remarks
 * Every run gets the same inputs, so CI is stable. Set `PROP_SEED` to try
 * other inputs. There is no full shrinker: the input size grows from 1 over
 * the runs, and after a failure the runner tries smaller sizes and reports
 * the smallest failing input that it finds.
 */

/** The seed when `PROP_SEED` is not set. */
const SEED = Number(process.env.PROP_SEED ?? 20261130);
/** The most inputs that the runner tries after a failure, to find a smaller one. */
const SHRINK_TRIES = 60;

/** A seeded source of random values (mulberry32). */
export class Random {
  constructor(private state: number) {}

  /** A float from 0 up to 1, not 1. */
  next(): number {
    let t = (this.state = (this.state + 0x6d2b79f5) | 0);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
  }

  /** An integer from `lo` to `hi`, both included. */
  int(lo: number, hi: number): number {
    return lo + Math.floor(this.next() * (hi - lo + 1));
  }

  /** One item of a list that is not empty. */
  pick<T>(items: readonly T[]): T {
    return items[this.int(0, items.length - 1)];
  }

  /** True with the chance `p` (0 to 1). */
  bool(p = 0.5): boolean {
    return this.next() < p;
  }
}

/** Makes one input from a random source; `size` grows from 1 to `maxSize`. */
type Gen<T> = (r: Random, size: number) => T;

/**
 * Checks that a property holds for `runs` seeded random inputs.
 *
 * @param gen - Makes one input.
 * @param prop - Throws (an `expect`) when the property does not hold; may be async.
 * @param options - `runs` and `maxSize`.
 * @throws An error with the seed, the run and the smallest failing input found.
 * @defaultValue `runs` is 200; `maxSize` is 30.
 */
export async function check<T>(
  gen: Gen<T>,
  prop: (input: T) => unknown,
  { runs = 200, maxSize = 30 } = {},
): Promise<void> {
  /** Runs the property on one input; gives the error, or undefined. */
  const fails = async (input: T) => {
    try {
      await prop(input);
    } catch (e) {
      return e;
    }
  };
  for (let run = 0; run < runs; run++) {
    // Step 1: Make the input of this run and check it.
    const size = 1 + Math.floor((run * maxSize) / runs);
    let input = gen(new Random(SEED + run), size);
    let error = await fails(input);
    if (error === undefined) continue;
    // Step 2: Look for a failing input of a smaller size.
    let found = `size ${size}`;
    search: for (let s = 1, tries = 0; s < size; s++)
      for (let j = 0; j < 10 && tries < SHRINK_TRIES; j++, tries++) {
        const small = gen(new Random(SEED * 31 + s * 1000 + j), s);
        const e = await fails(small);
        if (e === undefined) continue;
        [input, error, found] = [small, e, `size ${s}, shrunk`];
        break search;
      }
    const shown = Bun.inspect(input, { depth: 10 }).slice(0, 4000);
    const why = error instanceof Error ? error.message : String(error);
    throw new Error(
      `property failed: PROP_SEED=${SEED}, run ${run} (${found})\ninput: ${shown}\n${why}`,
    );
  }
}

/** Characters that stress a JSON scanner: quotes, backslash runs, brackets, a cut UTF-8 character. */
const CHARS = [
  ...'\\\\\\""{}[],: a/',
  "\n",
  "\r",
  "\t",
  "\u0000",
  String.fromCharCode(0x2028), // a line separator
  "é",
  "東",
  String.fromCodePoint(0x1f600),
];
/** Object keys, with the names of Object.prototype among them. */
const KEYS = [
  "a",
  "title",
  "name",
  "mapping",
  "toString",
  "valueOf",
  "constructor",
  "",
];

/**
 * Makes a random string from {@link CHARS}.
 *
 * @param r - The random source.
 * @param size - The longest length.
 * @returns The string.
 */
export function randomString(r: Random, size: number): string {
  let s = "";
  for (let n = r.int(0, size); n > 0; n--) s += r.pick(CHARS);
  return s;
}

/**
 * Makes a random JSON value of any type.
 *
 * @param r - The random source.
 * @param size - Limits the length of strings and lists.
 * @param depth - How many more levels of nesting are allowed.
 * @returns A value that `JSON.stringify` keeps as it is.
 * @defaultValue `depth` is 3.
 */
export function randomJson(r: Random, size: number, depth = 3): unknown {
  const kind = r.int(0, depth > 0 ? 7 : 5);
  if (kind === 0) return null;
  if (kind === 1) return r.bool();
  if (kind === 2) return r.int(-1e6, 1e6);
  if (kind === 3) return r.pick([0.5, -1e-7, 1e21, 2 ** 53, -0.25]);
  if (kind <= 5) return randomString(r, size);
  const n = r.int(0, Math.min(size, 6));
  const items = Array.from({ length: n }, () => randomJson(r, size, depth - 1));
  if (kind === 6) return items;
  // Object.fromEntries makes own keys, also for a key such as "toString".
  return Object.fromEntries(
    items.map((v) => [r.bool() ? r.pick(KEYS) : randomString(r, 4), v]),
  );
}
