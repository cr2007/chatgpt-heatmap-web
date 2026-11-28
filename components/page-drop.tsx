import { useState, useSyncExternalStore } from "react";
import {
  fileWord,
  getFileDrag,
  NOT_JSON,
  subscribeFileDrag,
} from "@/lib/file-drag";
import { DropZone } from "@/components/drop-zone";

/** How long (ms) the overlay stays after a drop, for the collapse into the drop point. */
const HOLD = 260;

/**
 * Shows one full-window drop target while files are dragged over the page.
 *
 * @remarks
 * It is for the loaded screen, so a second export needs no hunting for a
 * zone. Its live region stays on the page, so a screen reader reads the
 * text that a drag puts in it.
 *
 * @see {@link DropZone}
 * @see {@link getFileDrag}
 */
export function PageDrop({
  onFiles,
}: {
  /** Reads the dropped files. */
  onFiles: (files: FileList) => Promise<unknown>;
}) {
  const drag = useSyncExternalStore(subscribeFileDrag, getFileDrag);
  const [holding, setHolding] = useState(false);
  return (
    <>
      {(drag.active || holding) && (
        <div
          id="page-drop"
          className="fixed inset-0 z-40 animate-fade-in bg-zinc-50/75 p-4 backdrop-blur-sm sm:p-8 dark:bg-zinc-950/75"
        >
          <DropZone
            onFiles={(files) => {
              setHolding(true);
              setTimeout(() => setHolding(false), HOLD);
              return onFiles(files);
            }}
          />
        </div>
      )}
      <p id="page-drop-status" aria-live="polite" className="sr-only">
        {drag.active &&
          (drag.ok ? `Drop ${fileWord(drag.count)} here` : NOT_JSON)}
      </p>
    </>
  );
}
