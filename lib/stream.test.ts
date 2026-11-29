import { describe, expect, it } from "bun:test";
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
