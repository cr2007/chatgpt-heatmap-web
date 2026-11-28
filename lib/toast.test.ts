import { describe, expect, it } from "bun:test";
import { dismissToast, getToasts, subscribeToasts, toast } from "./toast";

describe("toast", () => {
  it("keeps every toast in order, tells listeners, and dismisses by id", () => {
    // Other test files share the store: start from an empty list.
    for (const t of getToasts()) dismissToast(t.id);
    let changes = 0;
    const unsubscribe = subscribeToasts(() => changes++);
    toast("error", "bad.json: could not parse JSON");
    for (const n of [1, 2, 3]) toast("success", `loaded ${n}`);
    // A 4th toast waits; it does not push out the unread error.
    expect(getToasts().map((t) => t.text)).toEqual([
      "bad.json: could not parse JSON",
      "loaded 1",
      "loaded 2",
      "loaded 3",
    ]);

    const error = getToasts()[0];
    expect(error.kind).toBe("error");
    dismissToast(error.id);
    expect(getToasts().map((t) => t.text)).toEqual([
      "loaded 1",
      "loaded 2",
      "loaded 3",
    ]);

    unsubscribe();
    toast("success", "after unsubscribe");
    expect(changes).toBe(5);
  });
});

describe("toast action", () => {
  it("keeps the action with the toast", () => {
    let undone = 0;
    toast("success", "Removed", { label: "Undo", run: () => undone++ });
    const t = getToasts().at(-1)!;
    expect(t.action?.label).toBe("Undo");
    t.action?.run();
    expect(undone).toBe(1);
  });
});
