import type { ConversationRow, StreamablePath } from "@zcode/shared/zcode-protocol-v4";
import { HISTORY_TURN_MAX_BYTES } from "../service/nekHistoryRpc.js";

/** Reuse exact byte measurements only for retained, immutable rows; validate before installing the window. */
export function replaceRowByteLedger(
  rows: readonly ConversationRow[],
  maxRows: number,
  maxBytes: number,
  ledger: Map<number, number>,
  previous?: ReadonlyMap<number, ConversationRow>,
): number {
  if (rows.length > maxRows)
    throw new Error("nek projected row limit exceeded; request fewer complete turns");
  const sizes = rows.map((row) => {
    const measured = previous?.get(row.rowId) === row ? ledger.get(row.rowId) : undefined;
    return measured ?? Buffer.byteLength(JSON.stringify(row), "utf8");
  });
  const total = sizes.reduce((sum, size) => sum + size, 0);
  if (rows.every((row) => row.turnId === rows[0]?.turnId)) maxBytes = HISTORY_TURN_MAX_BYTES;
  if (total > maxBytes)
    throw new Error(
      `nek rendered history exceeds ${maxBytes / 1048576} MB; request fewer complete turns`,
    );
  ledger.clear();
  rows.forEach((row, index) => ledger.set(row.rowId, sizes[index]!));
  return total;
}

/** Exact encoded-row growth without serializing the already-rendered stream prefix on each token. */
export function streamAppendJsonBytes(
  row: ConversationRow,
  path: StreamablePath,
  append: string,
): number {
  const previous = streamText(row, path);
  if (previous === undefined)
    throw new Error("nek stream byte accounting has no matching text field");
  let bytes = Buffer.byteLength(JSON.stringify(append), "utf8") - 2;
  const last = previous.charCodeAt(previous.length - 1);
  const first = append.charCodeAt(0);
  // JSON escapes lone UTF16 surrogates (6+6 bytes), but the joined scalar is four UTF8 bytes.
  if (last >= 0xd800 && last <= 0xdbff && first >= 0xdc00 && first <= 0xdfff) bytes -= 8;
  return bytes;
}
function streamText(row: ConversationRow, path: StreamablePath): string | undefined {
  switch (path) {
    case "text":
      return row.kind === "assistantText" || row.kind === "reasoning" ? row.text : undefined;
    case "inputText":
      return row.kind === "toolCall" ? row.inputText : undefined;
    case "output.text":
      return row.kind === "toolCall" ? row.output?.text : undefined;
    case "summaryText":
      return row.kind === "subagent" ? row.summaryText : undefined;
  }
}
