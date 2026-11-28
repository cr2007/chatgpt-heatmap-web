/**
 * The year change as one motion. Between two single years it is the column
 * wave of `calendar-wave.ts`. To or from "All years" it is a morph: every
 * day cell moves from where its date was drawn to where it is drawn now,
 * and its shade turns into the new one, in a wave in date order; the month
 * labels move with their weeks. Through every view change the calendar
 * stays where it is on screen ({@link keepInPlace}, then {@link restore}).
 *
 * Use, in order: {@link keepInPlace} and {@link prepareMorph} just before the
 * view changes, then {@link playMorph} after the new view is drawn.
 * Reduced motion: no snapshot, so the change is instant.
 */

import {
  anyYear,
  playWave,
  snapshotWave,
  stopWave,
  type WaveSnapshot,
} from "@/components/calendar-wave";

/** How a cell or a label looked: its centre and width in screen px, and its fill. */
interface Look {
  x: number;
  y: number;
  w: number;
  fill: string;
}
/** Where a drawing is: its top left in screen px, and SVG units per screen px. */
interface Box {
  x: number;
  y: number;
  unit: number;
}
interface Snapshot {
  /** Several years only: the old cells and labels as one group, for the years that leave. */
  layer: SVGGElement | null;
  /** Where the old drawing was on screen. */
  box: Box;
  cells: Map<string, Look>;
  labels: Map<string, Look>;
  /** The snapshot showed one year (so a month and day names one cell). */
  oneYear: boolean;
}

/** The start of the wave is spread over this many ms in date order. */
const SPREAD = 180;
/**
 * More new cells than this (the other years of "All years") appear at once.
 *
 * @remarks
 * One animation per cell would cost more than the moving year gains
 * (measured: 133 to 250 ms for the first frame at 1x CPU).
 */
const MAX_ENTER = 400;
/** Animation id, so a new morph stops only this kind of animation. */
const ID = "year-morph";

let pending: Snapshot | null = null;
/** A prepared wave: its snapshot and direction. */
let wave: { was: WaveSnapshot; dir: number } | null = null;

/** The calendar's top on screen in px before a view change ({@link keepInPlace}). */
let anchor: number | null = null;
/** Ends the running page hold, if any. */
let unhold = () => {};

/**
 * Holds the page at least `height` px tall, so the browser cannot pull a
 * scrolled page down when the view gets shorter.
 *
 * @remarks
 * The hold ends once the page's own content is tall enough again (the user
 * scrolled up, or the window grew), or when a new hold replaces it (in the
 * same task, so the page never clamps in between).
 *
 * @param height - The smallest page height, in px.
 */
function hold(height: number) {
  unhold();
  const root = document.documentElement;
  root.style.minHeight = `${height}px`;
  const release = () => {
    if (scrollY + innerHeight <= document.body.scrollHeight + 1) unhold();
  };
  unhold = () => {
    root.style.minHeight = "";
    removeEventListener("scroll", release);
    removeEventListener("resize", release);
    unhold = () => {};
  };
  addEventListener("scroll", release, { passive: true });
  addEventListener("resize", release);
  // A view that needs no hold drops it after it is drawn.
  requestAnimationFrame(release);
}

/**
 * Records where the calendar is on screen, before any view change (a
 * keyboard one too), so it stays there.
 *
 * @remarks
 * Two things would move it: a shorter view (one year after "All years" is
 * about 400 px shorter, and the browser pulls a scrolled page down) and the
 * figures above it, whose text can wrap onto a different number of lines
 * for one year than for all of them.
 *
 * @param svg - The calendar's SVG element, or null when none is drawn.
 * @see {@link playMorph}, which puts the calendar back.
 */
export function keepInPlace(svg: SVGSVGElement | null) {
  // Step 1.1: Record the calendar's top and hold the page as tall as it is scrolled.
  anchor = svg ? svg.getBoundingClientRect().top : null;
  hold(scrollY + innerHeight);
}

/**
 * Puts the calendar back where {@link keepInPlace} recorded it, after the
 * new view is drawn.
 *
 * @param svg - The calendar's SVG element.
 */
function restore(svg: SVGSVGElement) {
  if (anchor === null) return;
  // Step 1: Drop the padding a previous change added; measure how far the calendar moved.
  const box = svg.parentElement!;
  box.style.paddingTop = "";
  const moved = svg.getBoundingClientRect().top - anchor;
  anchor = null;
  if (Math.abs(moved) < 0.5) return;
  const { scroll, pad } = placeBack(moved, scrollY);
  // Step 2: Scroll by that much. The hold keeps the page tall enough for
  // where it is and where it goes: a hold short of where it is clamped the
  // scroll first, and the calendar moved twice (a change to a short year).
  hold(scrollY + Math.max(0, scroll) + innerHeight);
  scrollBy({ top: scroll, behavior: "instant" });
  // Step 3: What scrolling cannot make up (the page is at its top) becomes
  // padding above the calendar, until the next view change.
  if (pad > 0.5) box.style.paddingTop = `${pad}px`;
}

/**
 * How to put back a calendar that moved: scroll by as much as the page
 * allows (not above its top), and pad above the calendar for the rest.
 *
 * @param moved - How far the calendar moved down, in px (negative: up).
 * @param scrolled - How far the page is scrolled, in px (0 or more).
 * @returns `scroll`, the px to scroll by (negative: up), and `pad`, the px
 *   to pad above (0 or more).
 * @see {@link restore}, which applies it.
 */
export function placeBack(moved: number, scrolled: number) {
  // Not above the top of the page (and 0, not -0, when it is not scrolled).
  const scroll = Math.max(moved, scrolled > 0 ? -scrolled : 0);
  return { scroll, pad: scroll - moved };
}

/** The centre and width of an element on screen. */
function look(el: Element, fill = ""): Look {
  const b = el.getBoundingClientRect();
  return { x: b.x + b.width / 2, y: b.y + b.height / 2, w: b.width, fill };
}

/** Where `svg` is drawn. A CSS transform on an SVG element is in SVG units. */
function boxOf(svg: SVGSVGElement): Box {
  const b = svg.getBoundingClientRect();
  return { x: b.x, y: b.y, unit: svg.viewBox.baseVal.width / b.width };
}

/** Reads a duration token in ms: the built CSS may write "520ms" as ".52s". */
function ms(root: CSSStyleDeclaration, name: string, fallback: number) {
  const v = root.getPropertyValue(name).trim();
  return (parseFloat(v) || fallback / 1000) * (v.endsWith("ms") ? 1 : 1000);
}

/**
 * Records the calendar before a view change, so {@link playMorph} can move it.
 *
 * @remarks
 * With no `svg` (a keyboard change) or reduced motion, nothing plays.
 * With `dir`, it takes the wave's snapshot ({@link snapshotWave}) in place
 * of the morph's.
 *
 * @param svg - The calendar's SVG element, or null for a keyboard change.
 * @param dir - Only between two single years: 1 to a later year, -1 to an
 *   earlier one. Leave it out to or from "All years".
 * @see {@link playMorph}, which plays what this records.
 * @see https://developer.mozilla.org/en-US/docs/Web/CSS/@media/prefers-reduced-motion
 */
export function prepareMorph(svg: SVGSVGElement | null, dir?: number) {
  // Step 1.2: With a direction (two single years), take the wave's snapshot.
  pending = null;
  wave = null;
  const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (svg && !reduced && dir) wave = { was: snapshotWave(svg), dir };
  // After the snapshot (it reads the looks on screen): the cells of a running wave are about to go.
  stopWave();
  if (!svg || reduced || dir) return;
  // Step 1.3: Else record each cell and label as it looks now, a running morph
  // included, so a fast second click goes on from where the cells are.
  const cells = new Map<string, Look>();
  const years = new Set<string>();
  for (const r of svg.querySelectorAll<SVGRectElement>("rect[data-day]")) {
    cells.set(r.dataset.day!, look(r, getComputedStyle(r).fill));
    years.add(r.dataset.day!.slice(0, 4));
  }
  const labels = new Map<string, Look>();
  for (const t of svg.querySelectorAll<SVGTextElement>("text[data-key]"))
    labels.set(t.dataset.key!, look(t));
  // Only "All years" has years that can leave; a clone is cheap, a ghost per cell is not.
  let layer: SVGGElement | null = null;
  if (years.size > 1) {
    layer = document.createElementNS("http://www.w3.org/2000/svg", "g");
    for (const el of svg.querySelectorAll<SVGElement>(
      "rect[data-day], text[data-key]",
    )) {
      const c = el.cloneNode(el.tagName === "text") as SVGElement;
      // The clone keeps its shade when the gradients of its year are gone.
      if (el.dataset.day) c.style.fill = cells.get(el.dataset.day)!.fill;
      layer.append(c);
    }
  }
  pending = {
    cells,
    labels,
    oneYear: years.size === 1,
    layer,
    box: boxOf(svg),
  };
}

/**
 * Plays the year change motion after the new view is drawn; with nothing
 * prepared, it only puts the calendar back.
 *
 * @remarks
 * It first puts the calendar back where {@link keepInPlace} recorded it. Then
 * it plays the wave ({@link playWave}) or the morph from the look that
 * {@link prepareMorph} recorded. The morph is a FLIP animation of transform
 * and fill only.
 *
 * @param svg - The calendar's SVG element, with the new view drawn.
 * @see {@link prepareMorph}, which records the look to start from.
 * @see {@link keepInPlace}, which records where the calendar was.
 * @see https://aerotwist.com/blog/flip-your-animations/ for FLIP.
 * @see https://developer.mozilla.org/en-US/docs/Web/API/Web_Animations_API
 */
export function playMorph(svg: SVGSVGElement) {
  // Step 2.1: Put the calendar back first (`restore`), so the motion starts
  // from where the cells are on screen now.
  restore(svg);
  // Step 2.2: Stop a running morph on every change, a keyboard one too.
  // `prepareMorph` already stopped any wave, so a ghost left is the morph's.
  for (const a of svg.getAnimations({ subtree: true }))
    if (a.id === ID) a.cancel();
  svg.querySelector("[data-ghost]")?.remove();
  // A cancelled morph never resets its overflow (Step 2.6); a new one sets it again.
  svg.style.overflow = "";
  // Step 2.3: Play the wave if one was prepared, or the morph.
  if (wave) {
    playWave(svg, wave.was, wave.dir);
    wave = null;
    return;
  }
  const was = pending;
  pending = null;
  if (!was) return;

  // Step 2.4: Give each cell a FLIP animation (transform and fill only) from its
  // recorded look, by date (two single years: by month and day); no match grows in.
  const root = getComputedStyle(document.documentElement);
  const easing = root.getPropertyValue("--ease-spring").trim() || "ease-out";
  const duration = ms(root, "--dur-spring", 520);
  const box = boxOf(svg);
  const { unit } = box;
  const cells = [...svg.querySelectorAll<SVGRectElement>("rect[data-day]")];
  const oneYear =
    new Set(cells.map((r) => r.dataset.day!.slice(0, 4))).size === 1;
  // Between two single years, a month and day names one cell.
  const byDate = new Map<string, Look>();
  let entering = 0;
  if (was.oneYear && oneYear)
    for (const [day, l] of was.cells) byDate.set(day.slice(5), l);

  // One keyframe at offset 0 is the start; the end is the element as drawn
  // now. (A lone keyframe without an offset would be the end.)
  const run = (el: Element, from: Keyframe, delay: number) =>
    (el.animate([{ offset: 0, ...from }], {
      duration,
      delay,
      easing,
      fill: "backwards",
    }).id = ID);

  for (const r of cells) {
    const day = r.dataset.day!;
    const delay = Number(r.style.getPropertyValue("--t") || 0) * SPREAD;
    const from = was.cells.get(day) ?? byDate.get(day.slice(5));
    if (!from) {
      entering++;
      continue;
    }
    const now = look(r);
    const move = `translate(${(from.x - now.x) * unit}px, ${(from.y - now.y) * unit}px) scale(${from.w / now.w})`;
    // A split day's fill is a gradient, which cannot blend: it only moves.
    const fill =
      r.getAttribute("fill") || from.fill.startsWith("url")
        ? {}
        : { fill: from.fill };
    run(r, { transform: move, ...fill }, delay);
  }

  if (entering && entering <= MAX_ENTER)
    for (const r of cells) {
      const day = r.dataset.day!;
      if (was.cells.has(day) || byDate.has(day.slice(5))) continue;
      const delay = Number(r.style.getPropertyValue("--t") || 0) * SPREAD;
      run(r, { transform: "scale(0.6)", opacity: 0 }, delay);
    }

  // Step 2.5: From "All years" to one year, the years that leave stay where
  // they were, as one group, and fade out.
  if (was.layer && oneYear) fadeLeaving(svg, was.layer, was.box, box, root);

  // Labels: the same key, or between two single years the same month or
  // weekday; a label with no match (a new year) rolls in.
  const kinds = new Map<string, Look>();
  if (was.oneYear && oneYear)
    for (const [k, l] of was.labels)
      if (!k.startsWith("y")) kinds.set(anyYear(k), l);
  for (const t of svg.querySelectorAll<SVGTextElement>("text[data-key]")) {
    const key = t.dataset.key!;
    const from = was.labels.get(key) ?? kinds.get(anyYear(key));
    const now = look(t);
    if (!from) run(t, { transform: "translateY(4px)", opacity: 0 }, 0);
    else if (Math.abs(from.x - now.x) + Math.abs(from.y - now.y) >= 0.5)
      run(
        t,
        {
          transform: `translate(${(from.x - now.x) * unit}px, ${(from.y - now.y) * unit}px)`,
        },
        0,
      );
  }

  // Step 2.6: Do not clip while the morph runs: the new view can be shorter, and
  // the year that stays moves up from below its new edge. A newer morph sets it again.
  const all = svg.getAnimations({ subtree: true }).filter((a) => a.id === ID);
  svg.style.overflow = "visible";
  Promise.all(all.map((a) => a.finished)).then(
    () => (svg.style.overflow = ""),
    () => {},
  );
}

/**
 * Shows the old cells and labels that the new view does not have, where
 * they were, and fades them out as one group over `--dur-ui`.
 *
 * @param svg - The calendar's SVG element, with the new view drawn.
 * @param layer - The old "All years" drawing.
 * @param was - Where the old drawing was.
 * @param now - Where the new drawing is.
 * @param root - The computed style of the page root, for the motion tokens.
 */
function fadeLeaving(
  svg: SVGSVGElement,
  layer: SVGGElement,
  was: Box,
  now: Box,
  root: CSSStyleDeclaration,
) {
  // One lookup set: a query per old cell took 27 ms for 1,826 cells.
  const stay = new Set<string | undefined>();
  for (const el of svg.querySelectorAll<SVGElement>(
    "rect[data-day], text[data-key]",
  ))
    stay.add(el.dataset.day ?? el.dataset.key);
  for (const el of [...layer.children] as SVGElement[]) {
    if (stay.has(el.dataset.day ?? el.dataset.key)) el.remove();
    else
      for (const a of ["data-day", "data-key", "tabindex"])
        el.removeAttribute(a);
  }
  layer.setAttribute("data-ghost", "");
  layer.setAttribute("aria-hidden", "true");
  // The old SVG units in the new ones: the same place on screen.
  layer.setAttribute(
    "transform",
    `translate(${(was.x - now.x) * now.unit} ${(was.y - now.y) * now.unit}) scale(${now.unit / was.unit})`,
  );
  svg.prepend(layer);
  const a = layer.animate([{ opacity: 1 }, { opacity: 0 }], {
    duration: ms(root, "--dur-ui", 200),
    easing: root.getPropertyValue("--ease-out").trim() || "ease-out",
    fill: "forwards",
  });
  a.id = ID;
  a.finished.then(() => layer.remove()).catch(() => {});
}
