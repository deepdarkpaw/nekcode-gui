import type { ReasoningRow } from "@zcode/shared/zcode-protocol-v4";

/** Sum observed parts, not gaps between them. Finished parts without a measurement stay unknown. */
export function reasoningDurationMs(
  rows: readonly ReasoningRow[],
  now?: number,
): number | undefined {
  let total = 0;
  for (const row of rows) {
    if (row.durationMs !== undefined) total += row.durationMs;
    else if (row.state === "streaming" && now !== undefined)
      total += Math.max(0, now - row.createdAt);
    else return undefined;
  }
  return total;
}

/** Display-only merge; canonical rows and their individual timing remain unchanged. */
export function buildReasoningGroup(rows: ReasoningRow[]) {
  const first = rows[0]!;
  const durationMs = reasoningDurationMs(rows);
  const row: ReasoningRow = {
    ...first,
    text: rows.map((entry) => entry.text).join("\n\n"),
    state: rows.some((entry) => entry.state === "streaming") ? "streaming" : "complete",
    assistantResponseId: undefined,
    durationMs,
  };
  return { kind: "reasoningGroup" as const, key: `row:${first.rowId}`, row, rows };
}
