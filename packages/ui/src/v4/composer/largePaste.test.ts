import { afterEach, describe, expect, it } from "vitest";
import {
  clearFoldedPastes,
  foldComposerPaste,
  readFoldedPaste,
  LARGE_PASTE_CHAR_THRESHOLD as chars,
  LARGE_PASTE_LINE_THRESHOLD as lines,
  MAX_LARGE_PASTE_BLOCKS,
  MAX_LARGE_PASTE_TOTAL_BYTES,
  MAX_LARGE_PASTE_SCOPES,
} from "./largePaste.js";

const label = (index: number, count: number) => `Paste #${index} · ${count} lines`;
const text = "x".repeat(chars + 1);
const fold = (body: string, active = new Set<string>(), scope = "draft") =>
  foldComposerPaste(scope, body, active, label);
afterEach(() => clearFoldedPastes("draft"));

describe("folded clipboard text", () => {
  it("folds over either threshold and counts CR/LF without changing the original", () => {
    expect(fold("x".repeat(chars))).toBeNull();
    expect(fold(Array(lines).fill("x").join("\n"))).toBeNull();
    expect(fold(text)?.label).toBe(label(1, 1));
    const original =
      Array(lines + 1)
        .fill("y")
        .join("\r\n") + "\rz";
    const paste = fold(original)!;
    expect(paste.lineCount).toBe(lines + 2);
    expect(readFoldedPaste(paste)).toBe(original);
    expect(JSON.stringify(paste)).not.toContain(original);
  });
  it("resolves identical labels by ID even after delete, further paste and undo", () => {
    const one = fold(text)!;
    const two = fold(text + "2", new Set([one.id]))!;
    const replacement = fold(text + "3", new Set([two.id]))!;
    expect(replacement.label).toBe(one.label);
    expect(new Set([one.id, two.id, replacement.id]).size).toBe(3);
    expect(readFoldedPaste(one)).toBe(text);
    expect(readFoldedPaste(two)).toBe(text + "2");
    expect(readFoldedPaste(replacement)).toBe(text + "3");
    clearFoldedPastes("draft");
    expect(readFoldedPaste(one)).toBeUndefined();
  });
  it("enforces count and UTF-8 byte budgets without displacing a visible source", () => {
    const ids = new Set<string>();
    for (let i = 0; i < MAX_LARGE_PASTE_BLOCKS; i++) ids.add(fold(text, ids)!.id);
    expect(fold(text, ids)).toBeNull();
    ids.delete([...ids][0]!);
    expect(fold(text, ids)).not.toBeNull();
    clearFoldedPastes("draft");
    expect(fold("界".repeat(Math.ceil(MAX_LARGE_PASTE_TOTAL_BYTES / 3)))).toBeNull();
    const full = fold("x".repeat(MAX_LARGE_PASTE_TOTAL_BYTES))!;
    expect(fold(text, new Set([full.id]))).toBeNull();
    expect(fold(text)).not.toBeNull();
    expect(readFoldedPaste(full)).toBeUndefined();
  });
  it("bounds the source store across draft scopes", () => {
    const old = fold(text)!;
    for (let i = 0; i < MAX_LARGE_PASTE_SCOPES; i++) fold(text, new Set(), String(i));
    expect(readFoldedPaste(old)).toBeUndefined();
    for (let i = 0; i < MAX_LARGE_PASTE_SCOPES; i++) clearFoldedPastes(String(i));
  });
});
