import { describe, expect, it } from "bun:test";
import { check, randomJson, type Random } from "../test/property";
import { arraySplitter, readArray, StreamError } from "./stream";

const FIXTURES = `${import.meta.dir}/../test/fixtures`;

/** A byte stream that delivers `bytes` in the given chunks. */
function streamOf(...chunks: Uint8Array[]): ReadableStream<Uint8Array> {
  return new ReadableStream({
    start(ctl) {
      for (const c of chunks) ctl.enqueue(c);
      ctl.close();
    },
  });
}

/** Reads a whole stream with readArray and returns every element. */
async function collect(stream: ReadableStream<Uint8Array>): Promise<unknown[]> {
  const all: unknown[] = [];
  for await (const { items } of readArray(stream)) all.push(...items);
  return all;
}

const encode = (s: string) => new TextEncoder().encode(s);

describe("readArray", () => {
  // Every byte position as a chunk boundary, including inside strings,
  // escapes and multi-byte characters.
  for (const name of [
    "chatgpt-export.json",
    "chatgpt-export-2.json",
    "claude-export.json",
  ]) {
    it(`matches JSON.parse for ${name} cut at every byte`, async () => {
      const bytes = await Bun.file(`${FIXTURES}/${name}`).bytes();
      const expected = JSON.parse(new TextDecoder().decode(bytes));
      for (let cut = 0; cut <= bytes.length; cut++) {
        const got = await collect(
          streamOf(bytes.subarray(0, cut), bytes.subarray(cut)),
        );
        if (!Bun.deepEquals(got, expected))
          throw new Error(`differs when cut at byte ${cut}`);
      }
      expect(await collect(streamOf(bytes))).toEqual(expected);
    });
  }

  it("keeps escapes, braces in strings and multi-byte characters", async () => {
    const text =
      '[{"title":"Caf\\u00e9 } ] \\" {","x":[1,{"y":"東京 Zürich"}],"path":"C:\\\\"},{"title":"a\\\\\\"b"}]';
    const bytes = encode(text);
    for (let cut = 0; cut <= bytes.length; cut++) {
      expect(
        await collect(streamOf(bytes.subarray(0, cut), bytes.subarray(cut))),
      ).toEqual(JSON.parse(text));
    }
  });

  it("splits one 20 MB element in linear time", () => {
    const text = `[${JSON.stringify({ parts: ["y".repeat(20e6)] })}]`;
    const split = arraySplitter();
    const t0 = performance.now();
    let n = 0;
    // 8 KB chunks: a scan that copies the open element on each chunk took 2.7 s, a linear one 4 ms.
    for (let i = 0; i < text.length; i += 8192)
      n += split.push(text.slice(i, i + 8192)).length;
    split.end();
    expect(n).toBe(1);
    expect(performance.now() - t0).toBeLessThan(500);
  });

  it("drops a UTF-8 byte order mark", async () => {
    expect(await collect(streamOf(encode('﻿[{"a":1}]')))).toEqual([{ a: 1 }]);
  });

  it("reports the bytes read with each batch", async () => {
    const seen: number[] = [];
    for await (const { bytes } of readArray(
      streamOf(encode("[{},"), encode("{}]")),
    ))
      seen.push(bytes);
    expect(seen).toEqual([4, 7]);
  });

  it.each([
    ["an object", "{}", "expected a JSON array"],
    ["an empty file", "", "the file is empty"],
    [
      "a cut-off file",
      '[{"a":1},{"b":',
      "the file ends before the array closes",
    ],
    ["a cut-off string", '[{"a":"x', "the file ends before the array closes"],
    ["text after the array", "[{}] x", "unexpected text after the array"],
    ["a bad element", "[{a:1}]", "could not parse JSON"],
  ])("rejects %s", async (_, text, message) => {
    const run = collect(streamOf(encode(text)));
    await expect(run).rejects.toThrow(StreamError);
    await expect(run).rejects.toThrow(message);
  });

  it("skips primitive elements, so an array of numbers yields nothing", async () => {
    expect(await collect(streamOf(encode("[1, 2, 3]")))).toEqual([]);
  });

  it("stops when the signal is already aborted", async () => {
    const ctl = new AbortController();
    ctl.abort(new Error("cancelled"));
    const gen = readArray(streamOf(encode("[{}]")), ctl.signal);
    await expect(gen.next()).rejects.toThrow("cancelled");
  });

  it("stops a read that waits for data when the signal aborts", async () => {
    const ctl = new AbortController();
    const waiting = new ReadableStream<Uint8Array>({
      start: (c) => c.enqueue(encode("[")),
    });
    const gen = readArray(waiting, ctl.signal);
    await gen.next();
    const second = gen.next();
    ctl.abort(new Error("cancelled"));
    await expect(second).rejects.toThrow("cancelled");
  });

  it("skips CRLF, tabs and spaces, also before the array", async () => {
    const text = '\r\n\t [\r\n\t{"a":1} ,\r\n\t{"b":[2]}\r\n]\r\n';
    expect(await collect(streamOf(encode(text)))).toEqual(JSON.parse(text));
  });
});

/** A UTF-8 byte order mark, which readArray drops. */
const BOM = String.fromCharCode(0xfeff);

/** Whitespace that JSON allows between tokens, CRLF among it. */
const SPACES = ["", "", " ", "\t", "\n", "\r\n", "  \r\n\t"];

/**
 * Writes a JSON string with random escapes: `\uXXXX` for any character, the
 * short forms, and the escapes that JSON needs.
 *
 * @remarks
 * It escapes both halves of a surrogate pair or neither: one literal half
 * is a lone surrogate, which UTF-8 cannot hold (TextEncoder writes U+FFFD).
 */
function writeString(s: string, r: Random): string {
  let out = '"';
  for (const ch of s) {
    const code = ch.charCodeAt(0);
    const must = ch === '"' || ch === "\\" || code < 0x20;
    if (must && r.bool()) out += JSON.stringify(ch).slice(1, -1);
    else if (must || r.bool(0.2))
      for (let i = 0; i < ch.length; i++)
        out += `\\u${ch.charCodeAt(i).toString(16).padStart(4, "0")}`;
    else out += ch === "/" && r.bool() ? "\\/" : ch;
  }
  return out + '"';
}

/** Writes a JSON value with random whitespace and escapes. */
function writeJson(v: unknown, r: Random): string {
  const w = () => r.pick(SPACES);
  if (typeof v === "string") return writeString(v, r);
  if (Array.isArray(v))
    return `[${w()}${v.map((x) => w() + writeJson(x, r) + w()).join(",")}]`;
  if (v && typeof v === "object")
    return `{${w()}${Object.entries(v)
      .map(
        ([k, x]) =>
          `${w()}${writeString(k, r)}${w()}:${w()}${writeJson(x, r)}${w()}`,
      )
      .join(",")}}`;
  return JSON.stringify(v);
}

describe("readArray, random arrays", () => {
  it("gives the object and array elements of JSON.parse for any text and chunks", async () => {
    await check(
      (r, size) => {
        // Step 1: A random array as text, maybe with a byte order mark.
        const array = Array.from({ length: r.int(0, size) }, () =>
          randomJson(r, size),
        );
        const text =
          (r.bool(0.1) ? BOM : "") +
          r.pick(SPACES) +
          writeJson(array, r) +
          r.pick(SPACES);
        // Step 2: Random chunk sizes, also 1 byte, so cuts fall inside characters.
        const bytes = encode(text).length;
        const chunks: number[] = [];
        for (let at = 0; at < bytes;) {
          const n = Math.min(bytes - at, r.int(1, r.pick([1, 4, 64, 1024])));
          chunks.push(n);
          at += n;
        }
        return { text, chunks };
      },
      async ({ text, chunks }) => {
        const bytes = encode(text);
        let at = 0;
        const parts = chunks.map((n) => bytes.subarray(at, (at += n)));
        const expected = (
          JSON.parse(text.startsWith(BOM) ? text.slice(1) : text) as unknown[]
        ).filter((e) => typeof e === "object" && e !== null);
        expect(await collect(streamOf(...parts))).toEqual(expected);
      },
    );
  });
});
