/**
 * Whether files are being dragged over the page, how many, and whether they
 * can be exports. Browsers show only the kind and the MIME type of each item
 * before the drop (no names).
 */

import { plural } from "./utils";

/** The state of a file drag over the page. */
export interface FileDrag {
  /** True while files are over the page. */
  active: boolean;
  /** Files in the drag; 0 when the browser does not say. */
  count: number;
  /** False when a file cannot be an export (an image, a zip, a text file). */
  ok: boolean;
}

/**
 * Names the dragged files for a drop zone's text.
 *
 * @param count - {@link FileDrag.count}; 0 when the browser does not say.
 * @returns "2 files", or "the files" for 0.
 */
export const fileWord = (count: number) =>
  count ? plural(count, "file") : "the files";

/** What a drop zone says when {@link FileDrag.ok} is false. */
export const NOT_JSON = "Only .json files can be read";

/**
 * Tells if a dragged item can be an export.
 *
 * @param i - One item of the drag.
 * @returns True for a JSON type, or no type: a .json has none on some systems.
 */
const isJson = (i: DataTransferItem) => !i.type || i.type.includes("json");

/** Tells if a drag holds files (not only text or a link). */
const hasFiles = (dt: DataTransfer | null) => !!dt?.types.includes("Files");

/** The file items of a drag; a file manager can add string items too. */
const fileItems = (dt: DataTransfer | null) =>
  Array.from(dt?.items ?? []).filter((i) => i.kind === "file");

/**
 * Tells if a drop zone can take the drag: files only, each one JSON.
 *
 * @param dt - The drag data of a dragover.
 * @returns False for plain text, an image, a zip or a text file.
 */
export const canTake = (dt: DataTransfer | null) =>
  hasFiles(dt) && fileItems(dt).every(isJson);

/**
 * A backstop: the drag ends this long (ms) after the last dragover, when a
 * lost dragleave keeps {@link depth} above 0 (a target that leaves the page
 * sends none up to the window).
 *
 * @remarks
 * Real drags from a file manager (Chrome on Linux, logged 2026-11-11) send
 * no dragover while the pointer stands still: gaps of up to 809 ms, and
 * 550 ms just before a drop, so 400 ms dropped the zone back to idle before
 * the drop.
 */
const END_AFTER = 1000;

/** No file drag. */
const NONE: FileDrag = { active: false, count: 0, ok: true };
let state = NONE;
const listeners = new Set<() => void>();
let timer: ReturnType<typeof setTimeout> | undefined;
/**
 * Dragenters minus dragleaves of the file drag. Back at 0, the drag left the
 * window or Escape cancelled it (the browser sends a dragleave to the last
 * target). A count, not `relatedTarget`: Safari before WebKit 308850@main
 * sends a dragleave with no `relatedTarget` on every move between elements.
 */
let depth = 0;

/** Ends the drag at once. */
function end() {
  clearTimeout(timer);
  depth = 0;
  set(NONE);
}

function set(next: FileDrag) {
  if (
    next.active === state.active &&
    next.count === state.count &&
    next.ok === state.ok
  )
    return;
  state = next;
  listeners.forEach((l) => l());
}

// Step 1: dragenter and dragover with files mark the drag as active.
function onDrag(e: DragEvent) {
  if (!hasFiles(e.dataTransfer)) return;
  if (e.type === "dragenter") depth++;
  // Step 1.1: Each event restarts the backstop timer (END_AFTER).
  clearTimeout(timer);
  timer = setTimeout(end, END_AFTER);
  const files = fileItems(e.dataTransfer);
  set({ active: true, count: files.length, ok: files.every(isJson) });
  // Step 2: Outside a drop zone, refuse the drop (the cursor shows it), so the
  // browser never opens the file. A drop zone has accepted it on its way up.
  if (e.type === "dragover" && !e.defaultPrevented) {
    e.preventDefault();
    e.dataTransfer!.dropEffect = "none";
  }
}

/** Ends the drag when it leaves the last element it was over ({@link depth}). */
function onLeave() {
  if (--depth <= 0) end();
}

let started = false;
/** Adds the window listeners once; every drop zone shares them. */
function start() {
  if (started) return;
  started = true;
  window.addEventListener("dragenter", onDrag);
  window.addEventListener("dragover", onDrag);
  window.addEventListener("dragleave", onLeave);
  window.addEventListener("drop", (e) => {
    if (!e.defaultPrevented) e.preventDefault(); // Step 2: refuse the drop.
    end();
  });
}

/**
 * Subscribes to the drag state, for `useSyncExternalStore`.
 *
 * @param listener - Called when the drag starts, ends or changes its count.
 * @returns A function that removes the listener.
 * @see {@link getFileDrag}
 * @see {@link https://react.dev/reference/react/useSyncExternalStore | useSyncExternalStore}
 */
export function subscribeFileDrag(listener: () => void) {
  start();
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/**
 * Gives the current drag state, for `useSyncExternalStore`.
 *
 * @returns The same object until the state changes.
 * @see {@link subscribeFileDrag}
 */
export const getFileDrag = () => state;
