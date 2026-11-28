import { describe, expect, test } from "bun:test";
import { readUpload, type UploadHandlers } from "./use-upload";
import { getToasts } from "@/lib/toast";

const FIXTURES = `${import.meta.dir}/../test/fixtures`;

/** Records every call to the handlers, in order. */
function recorder() {
  const calls: string[] = [];
  const h: UploadHandlers = {
    onProgress: () => {},
    onStream: (p) => calls.push(p ? "stream" : "stream null"),
    onLoad: () => calls.push("load"),
    showError: (msg) => calls.push(`error ${msg}`),
  };
  return { calls, h };
}

describe("readUpload", () => {
  test("a file that is not an export shows why, once", async () => {
    const { calls, h } = recorder();
    const file = {
      name: "notes.json",
      size: 2,
      stream: () =>
        new Blob([
          JSON.stringify({ a: 1 }),
        ]).stream() as ReadableStream<Uint8Array>,
    };
    expect(await readUpload([file], h)).toBe(false);
    expect(calls).toEqual([
      "stream null",
      expect.stringMatching(/^error notes\.json: no conversations found/),
    ]);
  });

  test("a loaded export toasts its chat count", async () => {
    const { h } = recorder();
    await readUpload([Bun.file(`${FIXTURES}/claude-export.json`)], h);
    expect(getToasts().at(-1)?.text).toStartWith(
      "Claude export loaded - 4 chats",
    );
  });
});
