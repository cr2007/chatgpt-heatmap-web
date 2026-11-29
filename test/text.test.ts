import { expect, it } from "bun:test";

/** An em dash or an emoji. A char code, because the formatter writes an escape as the character. */
const BANNED = new RegExp(
  `${String.fromCharCode(0x2014)}|\\p{Extended_Pictographic}`,
  "u",
);
/** Folders with text files; the root's own files are added below. */
const DIRS = [
  "app",
  "components",
  "hooks",
  "lib",
  "scripts",
  "src",
  "test",
  "dev",
  "e2e",
  ".github",
];

it("has no em dash and no emoji", async () => {
  // Step 1: List the text files (the emoji titles in dev/test.html are worst-case test data).
  const paths = [...new Bun.Glob("*.{md,html,json}").scanSync()];
  for (const dir of DIRS)
    for (const p of new Bun.Glob("**/*.{ts,tsx,css,html,md,json,yml}").scanSync(
      { cwd: dir },
    ))
      paths.push(`${dir}/${p}`);
  expect(paths.length).toBeGreaterThan(50);

  // Step 2: Name each line that has one.
  const found: string[] = [];
  for (const path of paths) {
    if (path === "dev/test.html") continue;
    (await Bun.file(path).text()).split("\n").forEach((line, i) => {
      if (BANNED.test(line)) found.push(`${path}:${i + 1}`);
    });
  }
  expect(found).toEqual([]);
});
