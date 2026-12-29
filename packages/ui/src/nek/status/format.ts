import { formatCost, formatDuration, formatTokens } from "@/lib/displayFormat.js";
import type { NekSessionStats, NekSubagentRecord } from "@zcode/shared/nek-protocol";

export { formatCost, formatDuration, formatTokens };

export const CONTEXT_WARNING_PERCENT = 70;
export const CONTEXT_DANGER_PERCENT = 85;

export type ContextLevel = "neutral" | "warning" | "danger";

export function contextLevel(percent: number | null): ContextLevel {
  if (percent === null || !Number.isFinite(percent)) return "neutral";
  if (percent >= CONTEXT_DANGER_PERCENT) return "danger";
  if (percent >= CONTEXT_WARNING_PERCENT) return "warning";
  return "neutral";
}

export function contextPercent(tokens: number | null, contextWindow: number): number | null {
  if (
    tokens === null ||
    !Number.isFinite(tokens) ||
    !Number.isFinite(contextWindow) ||
    contextWindow <= 0
  ) {
    return null;
  }
  return Math.round((tokens / contextWindow) * 100);
}

export function formatContextPercent(percent: number | null): string | null {
  if (percent === null || !Number.isFinite(percent)) return null;
  return `${Math.round(percent)}%`;
}

export interface UsageDisplay {
  input: string;
  output: string;
  cacheRead: string;
  cacheWrite: string;
  total: string;
  cost: string;
}

export function formatUsage(stats: NekSessionStats): UsageDisplay {
  return {
    input: formatTokens(stats.tokens.input),
    output: formatTokens(stats.tokens.output),
    cacheRead: formatTokens(stats.tokens.cacheRead),
    cacheWrite: formatTokens(stats.tokens.cacheWrite),
    total: formatTokens(stats.tokens.total),
    cost: formatCost(stats.cost),
  };
}

export function subagentElapsedMs(
  record: Pick<NekSubagentRecord, "status" | "startedAt" | "endedAt">,
  now: number,
): number {
  const end = record.status === "running" ? now : (record.endedAt ?? now);
  return Math.max(0, end - record.startedAt);
}

export function subagentMetaParts(
  record: Pick<NekSubagentRecord, "model" | "type" | "usage">,
  elapsedMs: number,
): string[] {
  const parts: string[] = [];
  if (record.model) parts.push(record.model);
  parts.push(record.type);
  if (record.usage) {
    parts.push(`↑${formatTokens(record.usage.input)} ↓${formatTokens(record.usage.output)}`);
  }
  parts.push(formatDuration(elapsedMs));
  return parts;
}

const ERROR_SUMMARY_MAX_LENGTH = 200;
/** nek 与 RPC 层逐层加上的包装，如 `nek compact failed: Summarization failed: 400: `。 */
const ERROR_WRAPPER_PREFIX = /^(?:[A-Za-z][\w -]{0,48} failed|Error|\d{3}):\s*/u;

function stringField(value: unknown, key: string): string | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const field = (value as Record<string, unknown>)[key];
  return typeof field === "string" && field.trim() ? field.trim() : undefined;
}

/** 服务商错误体里的说明文字：`{message}`、`{error:{message}}`、`{error:"…"}`、`{detail}`。 */
function errorBodyMessage(text: string): string | undefined {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end <= start) return undefined;
  let body: unknown;
  try {
    body = JSON.parse(text.slice(start, end + 1));
  } catch {
    // 不是 JSON（例如堆栈里的花括号）：按普通文本取首行。
    return undefined;
  }
  const nested = (body as { error?: unknown }).error;
  return (
    stringField(nested, "message") ??
    stringField(body, "message") ??
    stringField(body, "error") ??
    stringField(body, "detail")
  );
}

/** 从原始报错取一句给人读的摘要；完整原文由调用方放进可展开的详情，不在这里丢弃。 */
export function summarizeStatusError(error: string): string {
  let text = errorBodyMessage(error) ?? error.trim();
  for (
    let match = ERROR_WRAPPER_PREFIX.exec(text);
    match;
    match = ERROR_WRAPPER_PREFIX.exec(text)
  ) {
    const rest = text.slice(match[0].length);
    if (!rest) break;
    text = rest;
  }
  const firstLine = text.split(/\r?\n/u, 1)[0] ?? "";
  return firstLine.length > ERROR_SUMMARY_MAX_LENGTH
    ? `${firstLine.slice(0, ERROR_SUMMARY_MAX_LENGTH - 1)}…`
    : firstLine;
}

export function retryRemainingMs(delayMs: number, startedAt: number, now: number): number {
  return Math.max(0, delayMs - Math.max(0, now - startedAt));
}

export function retryRemainingSeconds(delayMs: number, startedAt: number, now: number): number {
  return Math.ceil(retryRemainingMs(delayMs, startedAt, now) / 1000);
}

export function getRunningSubagents<T extends Pick<NekSubagentRecord, "status" | "startedAt">>(
  records: readonly T[],
): T[] {
  return records
    .filter((record) => record.status === "running")
    .toSorted((left, right) => left.startedAt - right.startedAt);
}
