import { useRef, useState, useSyncExternalStore } from "react";
import { Upload } from "lucide-react";
import { cn } from "@/lib/utils";
import {
  canTake,
  fileWord,
  getFileDrag,
  NOT_JSON,
  subscribeFileDrag,
} from "@/lib/file-drag";

/** How far (px) the content leans toward the dragged files. */
const LEAN = 6;
/** Length (ms) of the collapse into the drop point (app/globals.css). */
const ABSORB = 220;

/**
 * The drop target of the overlay that takes a drop anywhere on the loaded
 * page (components/page-drop.tsx).
 *
 * @remarks
 * It shows only during a drag, so it has no file input (a click after the
 * drag opens nothing) and no reading state (the bar's progress line shows
 * the read). The welcome screen has the post box (components/mail-slot.tsx)
 * instead.
 *
 * @see {@link getFileDrag} for the files dragged over the page.
 */
export function DropZone({
  onFiles,
}: {
  /** Reads the dropped files. */
  onFiles: (files: File[]) => unknown;
}) {
  const [isDragging, setIsDragging] = useState(false);
  const [absorbing, setAbsorbing] = useState(false);
  const drag = useSyncExternalStore(subscribeFileDrag, getFileDrag);
  const frame = useRef(0);
  // Step 1: Files over the page: the zone says it is ready and how many files
  // there are, or that it cannot take them (lib/file-drag.ts).
  const phase = !drag.ok
    ? "no"
    : absorbing
      ? "absorb"
      : isDragging
        ? "over"
        : "ready";
  const files = fileWord(drag.count);

  // Step 2: Files over the zone: a soft accent well follows the pointer and the
  // content leans toward it. CSS variables, once a frame, so no React render.
  /**
   * Moves the well and the lean (up to {@link LEAN} px) to the pointer,
   * once a frame.
   *
   * @param el - The zone, which gets the CSS variables.
   * @param x - Pointer x in client px.
   * @param y - Pointer y in client px.
   */
  function follow(el: HTMLElement, x: number, y: number) {
    cancelAnimationFrame(frame.current);
    frame.current = requestAnimationFrame(() => {
      const b = el.getBoundingClientRect();
      const lean = (d: number, size: number) =>
        Math.max(-LEAN, Math.min(LEAN, (d / size) * LEAN * 2)).toFixed(1);
      el.style.setProperty("--px", `${x - b.left}px`);
      el.style.setProperty("--py", `${y - b.top}px`);
      el.style.setProperty(
        "--lx",
        `${lean(x - b.left - b.width / 2, b.width)}px`,
      );
      el.style.setProperty(
        "--ly",
        `${lean(y - b.top - b.height / 2, b.height)}px`,
      );
    });
  }

  return (
    <div
      id="page-drop-file-zone"
      data-drag={phase}
      className={cn(
        "drop-zone relative flex h-full flex-col items-center justify-center overflow-hidden rounded-xl border-2 border-dashed px-6 transition-[border-color,background-color,scale] duration-200 dark:bg-zinc-900/70",
        phase === "no"
          ? "border-zinc-300 bg-white/70 dark:border-zinc-700"
          : phase === "ready"
            ? "border-accent/60 bg-accent/[0.03]"
            : "border-accent/70 bg-white/70 scale-[1.01]",
      )}
      onDragOver={(e) => {
        // Not taken: the window refuses it, so the cursor shows no copy.
        if (!canTake(e.dataTransfer)) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = "copy";
        setIsDragging(true);
        follow(e.currentTarget, e.clientX, e.clientY);
      }}
      onDragLeave={(e) => {
        // Moving onto a child (the icon, the text) also fires dragleave; ignore it.
        if (!e.currentTarget.contains(e.relatedTarget as Node | null))
          setIsDragging(false);
      }}
      onDrop={(e) => {
        e.preventDefault();
        setIsDragging(false);
        // Step 3: The well collapses into the drop point, then reading starts.
        setAbsorbing(true);
        setTimeout(() => setAbsorbing(false), ABSORB);
        onFiles(Array.from(e.dataTransfer.files));
      }}
    >
      <span aria-hidden="true" className="drop-well" />
      <span className="drop-content relative flex flex-col items-center gap-2 text-center">
        <Upload
          aria-hidden="true"
          className={cn(
            "h-5 w-5",
            phase === "no"
              ? "text-zinc-500 dark:text-zinc-400"
              : "-translate-y-0.5 text-accent",
          )}
          strokeWidth={1.5}
        />
        {/* Not a live region: it comes with its text (components/page-drop.tsx). */}
        <p className="text-lg font-semibold">
          {phase === "no"
            ? NOT_JSON
            : phase === "ready"
              ? `Drop ${files} here`
              : `Release to read ${files}`}
        </p>
        <p className="text-sm text-zinc-500 dark:text-zinc-400">
          A new export replaces the one from the same provider.
        </p>
      </span>
    </div>
  );
}
