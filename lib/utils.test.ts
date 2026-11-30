import { describe, expect, it } from "bun:test";
import { plural, splitName } from "./utils";

describe("plural", () => {
  it.each([
    [1, "1 message"],
    [0, "0 messages"],
    [3, "3 messages"],
  ])("writes %d", (n, expected) => {
    expect(plural(n, "message")).toBe(expected);
  });
});

describe("plural with large counts", () => {
  it("groups digits in the reader's locale", () => {
    expect(plural(1284, "chat")).toBe(`${(1284).toLocaleString()} chats`);
  });
});

describe("splitName", () => {
  it("keeps short names whole", () => {
    expect(splitName("conversations.json")).toEqual(["conversations.json", ""]);
  });
  it("keeps the end of a long name, with its extension", () => {
    expect(splitName("conversations (2) - Work laptop export.json")).toEqual([
      "conversations (2) - Work laptop ",
      "export.json",
    ]);
  });
});
