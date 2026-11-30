/**
 * Makes a release commit and a signed tag for the next version, which svu
 * reads from the Conventional Commits since the last tag.
 *
 * @remarks
 * `bun run release --dry-run` prints the next version and the commits it
 * covers. `bun run release <notes.txt>` checks that `main` is clean and up
 * to date, bumps `package.json`, commits, and tags with the notes file. It
 * does not push. Other flags go to `svu next` (`--prerelease rc.1`).
 * Needs svu 3 (`brew install svu`).
 * @see https://github.com/caarlos0/svu
 */
import { $ } from "bun";

const args = process.argv.slice(2);
const dry = args.includes("--dry-run");
const notes = args.find((a) => !a.startsWith("-") && a.endsWith(".txt"));
const svuFlags = args.filter((a) => a !== "--dry-run" && a !== notes);

/** Stops the script with a message and exit code 1. */
function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

// Step 1: ask svu for the current and the next version.
if (!Bun.which("svu")) fail("svu is not installed: brew install svu");
const current = (await $`svu current`.text()).trim();
const next = (await $`svu next ${svuFlags}`.text()).trim();
const range = current ? `${current}..HEAD` : "HEAD";
const log = await $`git log --format=%s ${range}`.text();
console.log(`${current || "no tag"} -> ${next}\n\n${log}`);
if (next === current)
  fail("No feat, fix or breaking commit since the last tag.");
if (dry) process.exit(0);

// Step 2: check the branch, the tree and the notes.
if (!notes) fail("Give the tag notes as a .txt file (plain text, no # lines).");
if (!(await Bun.file(notes).exists())) fail(`No file ${notes}.`);
const branch = (await $`git branch --show-current`.text()).trim();
if (branch !== "main") fail(`Release from main, not ${branch}.`);
if ((await $`git status --porcelain --untracked-files=no`.text()).trim())
  fail("Commit or remove the changes in tracked files first.");
await $`git fetch -q origin main`;
const [head, remote] = [
  (await $`git rev-parse HEAD`.text()).trim(),
  (await $`git rev-parse origin/main`.text()).trim(),
];
if (head !== remote) fail("main is not the same as origin/main.");

// Step 3: bump, commit and tag (both signed by the repo's git config).
const version = next.replace(/^v/, "");
await $`bun pm version ${version} --no-git-tag-version`.quiet();
await $`git commit -q -m ${`chore(release): bump version to ${version}`} -- package.json`;
await $`git tag -s ${next} -F ${notes}`;
console.log(`Tagged ${next}. Next:
  git push --follow-tags origin main
  gh run watch <Deploy run id> --exit-status
  gh release create ${next} --verify-tag --title ${next} --notes-file <notes.md> --latest`);
