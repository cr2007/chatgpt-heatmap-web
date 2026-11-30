import { describe, it, expect } from "bun:test";
import { check, type Random } from "../test/property";
import { loadExports } from "./upload";

const FIXTURES = `${import.meta.dir}/../test/fixtures`;
const fixture = (name: string) => Bun.file(`${FIXTURES}/${name}`);

describe("loadExports", () => {
  it("merges two ChatGPT files and keeps the Claude file apart", async () => {
    const r = await loadExports([
      fixture("chatgpt-export.json"),
      fixture("chatgpt-export-2.json"),
      fixture("claude-export.json"),
    ]);
    if (!r.ok) throw new Error(r.error);
    expect(r.exports.chatgpt?.files).toEqual([
      "chatgpt-export.json",
      "chatgpt-export-2.json",
    ]);
    expect(r.exports.chatgpt?.chats).toHaveLength(8);
    expect(r.exports.claude?.files).toEqual(["claude-export.json"]);
    expect(r.exports.claude?.chats).toHaveLength(4);
  });

  it("counts a ChatGPT chat once when the same file comes twice", async () => {
    const r = await loadExports([
      fixture("chatgpt-export.json"),
      fixture("chatgpt-export.json"),
    ]);
    expect(r.ok && r.exports.chatgpt?.chats).toHaveLength(7);
  });

  it("leaves out a provider the batch does not include", async () => {
    const r = await loadExports([fixture("claude-export.json")]);
    expect(r.ok && Object.keys(r.exports)).toEqual(["claude"]);
  });

  it("reports progress up to 1, with the chats read so far", async () => {
    const seen: number[] = [];
    await loadExports([fixture("chatgpt-export.json")], {
      onProgress: (fraction) => seen.push(fraction),
    });
    expect(seen.at(-1)).toBe(1);
  });

  it.each([
    [
      "broken.json",
      "{not json",
      "broken.json: no conversations found. Upload conversations.json from a ChatGPT or Claude export.",
    ],
    ["bad.json", "[{not json}]", "bad.json: could not parse JSON"],
    ["cut.json", '[{"a":1', "cut.json: the file ends before the array closes"],
    [
      "empty.json",
      "[]",
      "empty.json: no conversations found. Upload conversations.json from a ChatGPT or Claude export.",
    ],
    [
      "numbers.json",
      "[1,2]",
      "numbers.json: no conversations found. Upload conversations.json from a ChatGPT or Claude export.",
    ],
    [
      "manifest.json",
      '{"data_files":[{"category":"conversations"}]}',
      "manifest.json: no conversations found. Upload conversations.json from a ChatGPT or Claude export.",
    ],
    [
      "projects.json",
      '[{"uuid":"p1","name":"Thesis","docs":[]}]',
      "projects.json: no conversations found. Upload conversations.json from a ChatGPT or Claude export.",
    ],
    [
      "conversations-000.zip",
      "PK",
      "conversations-000.zip: this is a zip file. Unzip it, then upload the conversations.json inside.",
    ],
    [
      "other.json",
      '[{"foo":1}]',
      "other.json: no conversations found. Upload conversations.json from a ChatGPT or Claude export.",
    ],
  ])("rejects %s", async (name, text, error) => {
    expect(await loadExports([new File([text], name)])).toEqual({
      ok: false,
      error,
    });
  });

  it("streams files at the same time, and a failure stops the others", async () => {
    let cancelled = false;
    // A file that sends "[" and then never ends.
    const endless = {
      name: "endless.json",
      size: 1,
      stream: () =>
        new ReadableStream<Uint8Array>({
          start: (ctl) => ctl.enqueue(new TextEncoder().encode("[")),
          cancel: () => {
            cancelled = true;
          },
        }),
    };
    const result = await loadExports([endless, new File(["{}"], "bad.json")]);
    expect(result).toEqual({
      ok: false,
      error:
        "bad.json: no conversations found. Upload conversations.json from a ChatGPT or Claude export.",
    });
    expect(cancelled).toBe(true);
  });

  it("stops the other files when a read throws", async () => {
    let cancelled = false;
    const endless = {
      name: "endless.json",
      size: 1,
      stream: () =>
        new ReadableStream<Uint8Array>({
          start: (ctl) => ctl.enqueue(new TextEncoder().encode("[")),
          cancel: () => {
            cancelled = true;
          },
        }),
    };
    const broken = {
      name: "broken.json",
      size: 1,
      stream: () =>
        new ReadableStream<Uint8Array>({
          start: (ctl) => ctl.error(new Error("disk gone")),
        }),
    };
    await expect(loadExports([endless, broken])).rejects.toThrow("disk gone");
    await Bun.sleep(50); // the cancel of the other file is async
    expect(cancelled).toBe(true);
  });

  it("rejects two Claude exports", async () => {
    expect(
      await loadExports([
        fixture("claude-export.json"),
        fixture("claude-export.json"),
      ]),
    ).toEqual({
      ok: false,
      error: "Upload at most one Claude export",
    });
  });
});

/** A random ChatGPT export: chats with ids and random prompt times in seconds. */
function randomChatGPT(r: Random, size: number) {
  return Array.from({ length: r.int(1, size) }, (_, i) => ({
    conversation_id: `c${i}`,
    title: r.pick(["", "New chat", "Plan"]),
    create_time: 1.7e9,
    mapping: Object.fromEntries(
      Array.from({ length: r.int(0, 5) }, (_, j) => [
        `m${j}`,
        {
          message: {
            author: { role: "user" },
            create_time: r.int(1.67e9, 1.75e9),
          },
        },
      ]),
    ),
  }));
}

/** The prompt times of each chat, sorted, as text. */
const timesOf = (chats: { times: number[] }[]) =>
  chats.map((c) => c.times.toSorted().join()).toSorted();

describe("loadExports, random batches", () => {
  it("counts each ChatGPT chat once when files of one export repeat", async () => {
    await check(
      (r, size) => {
        const chats = randomChatGPT(r, size);
        // The whole export twice or more, and maybe a part of it again.
        const files = Array.from({ length: r.int(2, 3) }, () => chats);
        // An empty file fails on its own, so the part keeps chat c0.
        if (r.bool()) files.push(chats.filter((_, i) => !i || r.bool()));
        return { chats, files };
      },
      async ({ chats, files }) => {
        const r = await loadExports(
          files.map((f, i) => new File([JSON.stringify(f)], `${i}.json`)),
        );
        if (!r.ok) throw new Error(r.error);
        const once = await loadExports([
          new File([JSON.stringify(chats)], "once.json"),
        ]);
        expect(once.ok).toBe(true);
        expect(timesOf(r.exports.chatgpt!.chats)).toEqual(
          timesOf(once.ok ? once.exports.chatgpt!.chats : []),
        );
      },
      { runs: 100 },
    );
  });

  it("rejects with a thrown read error and cancels every other file", async () => {
    const text = (r: Random, size: number) =>
      JSON.stringify(randomChatGPT(r, size));
    await check(
      (r, size) => ({
        // Each other file sends a part of an export and then waits.
        others: Array.from({ length: r.int(1, 4) }, () => {
          const t = text(r, size);
          return t.slice(0, r.int(1, t.length - 1));
        }),
        broken: text(r, size).slice(0, r.int(0, 40)),
        at: r.int(0, 4),
      }),
      async ({ others, broken, at }) => {
        const cancels: Promise<void>[] = [];
        const files = others.map((t, i) => {
          let cancelled!: () => void;
          cancels.push(new Promise((done) => (cancelled = done)));
          return {
            name: `${i}.json`,
            size: t.length,
            stream: () =>
              new ReadableStream<Uint8Array>({
                start: (ctl) => ctl.enqueue(new TextEncoder().encode(t)),
                cancel: () => cancelled(),
              }),
          };
        });
        // The broken file sends its part, then fails on the next read.
        let sent = false;
        files.splice(Math.min(at, files.length), 0, {
          name: "broken.json",
          size: broken.length,
          stream: () =>
            new ReadableStream<Uint8Array>({
              pull: (ctl) => {
                if (sent) return ctl.error(new Error("disk gone"));
                sent = true;
                ctl.enqueue(new TextEncoder().encode(broken));
              },
            }),
        });
        await expect(loadExports(files)).rejects.toThrow("disk gone");
        const late = Bun.sleep(300).then(() => {
          throw new Error("a file was not cancelled");
        });
        await Promise.race([Promise.all(cancels), late]);
      },
      { runs: 100 },
    );
  });
});
