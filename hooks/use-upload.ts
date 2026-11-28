import { useCallback, useRef, useState } from "react";
import { toast } from "@/lib/toast";
import { PROVIDERS } from "@/lib/providers";
import type { LoadedExport, Provider } from "@/lib/types";
import { loadExports, type Exports, type UploadFile } from "@/lib/upload";
import { plural } from "@/lib/utils";

/** Shown when files come while a read runs. */
const BUSY = "Still reading the last files. Add the new ones when it is done.";

/** What {@link readUpload} reports to: the page and the upload state. */
export interface UploadHandlers {
  /** The share of bytes read (0 to 1). */
  onProgress: (fraction: number) => void;
  /** A partial result while files stream in, then null. */
  onStream: (partial: Exports | null) => void;
  /** Takes the final exports; returns what was loaded before, for Undo. */
  onLoad: (exports: Exports) => Partial<Record<Provider, LoadedExport | null>>;
  /** An error the user must see. */
  showError: (msg: string) => void;
  /** Shows a toast ({@link toast}); the hook can hold it for a while. */
  toast: typeof toast;
}

/**
 * Reads one upload and reports it: the partial results, the final exports
 * and a toast per provider, or the error.
 *
 * @remarks
 * Kept apart from the hook so a test can run it without React. The toast of
 * an export that replaced an older one has Undo, which loads the older one
 * again.
 *
 * @param files - The dropped or picked files.
 * @param h - Where the results go ({@link UploadHandlers}).
 * @returns True when the exports loaded; false on an error.
 * @see {@link loadExports}, which reads the files.
 */
export async function readUpload(
  files: UploadFile[],
  h: UploadHandlers,
): Promise<boolean> {
  try {
    // Step 1: Stream the files; each progress step shows the partial result.
    const result = await loadExports(files, {
      onProgress: (fraction, partial) => {
        h.onProgress(fraction);
        h.onStream(partial);
      },
    });
    // Step 2: On success, keep the exports and toast each provider. On an
    // error, drop the partial result and show why.
    h.onStream(null);
    if (!result.ok) {
      h.showError(result.error);
      return false;
    }
    const old = h.onLoad(result.exports);
    for (const p of PROVIDERS) {
      const chats = result.exports[p.key]?.chats;
      if (!chats?.length) continue;
      const was = old[p.key];
      const undo = was
        ? { label: "Undo", run: () => void h.onLoad({ [p.key]: was }) }
        : undefined;
      const outside = chats.reduce((n, c) => n + (c.outside ?? 0), 0);
      if (!chats.some((c) => c.times.length)) {
        h.toast(
          "error",
          `${p.label} export has no dated prompts, so there is nothing to draw.`,
          undo,
        );
        continue;
      }
      h.toast(
        "success",
        `${p.label} export ${was ? "replaced" : "loaded"} - ${plural(chats.length, "chat")}` +
          (outside
            ? `. ${plural(outside, "prompt")} with a date before November 2022 or in the future ${outside === 1 ? "does" : "do"} not count.`
            : ""),
        undo,
      );
    }
    return true;
  } catch (e) {
    h.onStream(null);
    h.showError(
      `Could not read the file: ${e instanceof Error ? e.message : String(e)}`,
    );
    return false;
  }
}

/**
 * Holds the upload state and streams dropped or picked files into the page.
 *
 * @param handlers - `onLoad` gets the final exports. `onStream` gets partial
 *   results, then null. `onPosting` gets true while cards go into the post
 *   box.
 * @returns The progress (0 to 1, or null when idle), the upload count, the
 *   error text with `clearError`, the shake state with `resetShake`,
 *   `processFiles`, and `onPosting` for the post box.
 * @see {@link readUpload}, which reads and reports one upload.
 */
export function useUpload({
  onLoad,
  onStream,
  onPosting: setPosting,
}: {
  onLoad: UploadHandlers["onLoad"];
  onStream: (partial: Exports | null) => void;
  onPosting: (posting: boolean) => void;
}) {
  const [error, setError] = useState("");
  const [isShaking, setIsShaking] = useState(false);
  /** Share of bytes read (0 to 1) while files stream in; null when idle. */
  const [progress, setProgress] = useState<number | null>(null);
  /** Counts uploads, so each one gets a fresh progress line. */
  const [uploads, setUploads] = useState(0);
  /** True while a read runs; new files wait for it to end. */
  const reading = useRef(false);
  /** Toasts held while cards go into the post box; null when none go in. */
  const held = useRef<Parameters<typeof toast>[] | null>(null);

  /**
   * Shows a toast, or holds it while cards go in: on a phone it would cover
   * the post box.
   *
   * @param t - The arguments of {@link toast}.
   */
  const notify = useCallback((...t: Parameters<typeof toast>) => {
    if (held.current) held.current.push(t);
    else toast(...t);
  }, []);

  /**
   * Tells the page that cards go into the post box, and shows the held
   * toasts once they are in.
   *
   * @param on - True while the cards go in.
   */
  const onPosting = useCallback(
    (on: boolean) => {
      const t = held.current;
      held.current = on ? [] : null;
      t?.forEach((a) => toast(...a));
      setPosting(on);
    },
    [setPosting],
  );

  /**
   * Shows an error by the drop zone (it stays) and as a toast (it is
   * announced, see {@link toast}).
   *
   * @param msg - The error text.
   */
  const showError = useCallback(
    (msg: string) => {
      setError(msg);
      setIsShaking(true);
      notify("error", msg);
    },
    [notify],
  );

  /** Ends the error shake. */
  const resetShake = useCallback(() => setIsShaking(false), []);
  /** Removes the error: dismissed, or its export was removed. */
  const clearError = useCallback(() => setError(""), []);

  /**
   * Streams every dropped or picked file and hands the result to the page.
   *
   * @remarks
   * While a read runs, new files are refused with a toast, and the read
   * goes on: it can be a large file, and the user drops the new files again.
   *
   * @param fileList - The dropped or picked files.
   * @returns True when the exports loaded (the mail slot pushes its card
   *   in), false on an error or while another read runs.
   */
  const processFiles = useCallback(
    async (fileList: ArrayLike<File>): Promise<boolean> => {
      // Step 1: Keep a read that runs.
      if (reading.current) {
        notify("error", BUSY);
        return false;
      }
      reading.current = true;
      setError("");
      setProgress(0);
      setUploads((n) => n + 1);
      // Step 2: Read and report it (`readUpload`).
      try {
        return await readUpload(Array.from(fileList), {
          onProgress: setProgress,
          onStream,
          onLoad,
          showError,
          toast: notify,
        });
      } finally {
        reading.current = false;
        setProgress(null);
      }
    },
    [onLoad, onStream, showError, notify],
  );

  return {
    progress,
    uploads,
    error,
    clearError,
    isShaking,
    resetShake,
    processFiles,
    onPosting,
  };
}
