import { createUuid } from "@zcode/shared";
import { countClipboardTextLines } from "@/lib/chatAttachmentMetadata.js";

export const LARGE_PASTE_CHAR_THRESHOLD = 2_000;
export const LARGE_PASTE_LINE_THRESHOLD = 40;
export const MAX_LARGE_PASTE_BLOCKS = 20;
export const MAX_LARGE_PASTE_TOTAL_BYTES = 1024 * 1024;
export const MAX_LARGE_PASTE_SCOPES = 10;

/** Only this small reference is kept in Lexical history and persisted editor JSON. */
export interface FoldedPasteRef {
  scope: string;
  id: string;
  index: number;
  lineCount: number;
  label: string;
}

interface PasteSource {
  id: string;
  index: number;
  text: string;
  bytes: number;
}
const sourcesByScope = new Map<string, readonly PasteSource[]>();

/** Resolve by identity, never by the visible label or by rewriting arbitrary user text. */
export function readFoldedPaste({ scope, id }: FoldedPasteRef): string | undefined {
  return sourcesByScope.get(scope)?.find((entry) => entry.id === id)?.text;
}

export function clearFoldedPastes(scope: string): void {
  sourcesByScope.delete(scope);
}

/** Preserve inactive sources for undo while space permits. Never evict a visible chip to fit a new paste. */
export function foldComposerPaste(
  scope: string,
  text: string,
  visible: ReadonlySet<string>,
  label: (index: number, lines: number) => string,
): FoldedPasteRef | null {
  if (text.length > MAX_LARGE_PASTE_TOTAL_BYTES || visible.size >= MAX_LARGE_PASTE_BLOCKS)
    return null;
  const lineCount = countClipboardTextLines(text);
  if (text.length <= LARGE_PASTE_CHAR_THRESHOLD && lineCount <= LARGE_PASTE_LINE_THRESHOLD)
    return null;
  const bytes = new TextEncoder().encode(text).byteLength;
  const saved = sourcesByScope.get(scope) ?? [];
  const active = saved.filter((entry) => visible.has(entry.id));
  let total = active.reduce((size, entry) => size + entry.bytes, bytes);
  if (total > MAX_LARGE_PASTE_TOTAL_BYTES) return null;
  const used = new Set(active.map((entry) => entry.index));
  let index = 1;
  while (used.has(index)) index++;
  const source = { id: createUuid(), index, text, bytes };
  const retained = new Set(active);
  for (let i = saved.length - 1; i >= 0 && retained.size < MAX_LARGE_PASTE_BLOCKS - 1; i--) {
    const entry = saved[i]!;
    if (!retained.has(entry) && total + entry.bytes <= MAX_LARGE_PASTE_TOTAL_BYTES) {
      retained.add(entry);
      total += entry.bytes;
    }
  }
  sourcesByScope.delete(scope);
  sourcesByScope.set(scope, [...saved.filter((entry) => retained.has(entry)), source]);
  if (sourcesByScope.size > MAX_LARGE_PASTE_SCOPES)
    sourcesByScope.delete(sourcesByScope.keys().next().value!);
  return { scope, id: source.id, index, lineCount, label: label(index, lineCount) };
}
