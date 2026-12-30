import type { NekHistoryPageTransfer } from "./nekHistoryPageTransfer.js";
import type { NekRpcClientLogger } from "./nekRpcClient.js";
import { nekCommandFailure } from "./nekRpcErrors.js";

export interface PendingCall {
  command: string;
  page?: NekHistoryPageTransfer;
  timer: ReturnType<typeof setTimeout>;
  detach: () => void;
  resolve: (data: unknown) => void;
  reject: (error: Error) => void;
}

/** JSONL chunks are request data, not events. Retired IDs cannot enter the live event router. */
export function acceptNekResponse(
  calls: Map<string, PendingCall>,
  record: Record<string, unknown>,
  logger?: NekRpcClientLogger,
): void {
  const id = record.id;
  if (typeof id !== "string") {
    logger?.warn("nek response without id", record.command);
    return;
  }
  const pending = calls.get(id);
  if (!pending) {
    logger?.debug?.(`nek response for unknown request ${id}`, record.command);
    return;
  }
  const retire = () => {
    calls.delete(id);
    clearTimeout(pending.timer);
    pending.detach();
  };
  try {
    if (record.type === "history_page_chunk") {
      if (!pending.page) throw new Error("Unexpected history page chunk");
      pending.page.push(record);
      return;
    }
    if (pending.page && record.command !== pending.command)
      throw new Error("History response identity mismatch");
    if (record.success !== true) {
      const detail = typeof record.error === "string" ? record.error : "unknown error";
      throw nekCommandFailure(pending.command, detail, id);
    }
    const result = pending.page ? pending.page.finish(record.data) : record.data;
    retire();
    pending.resolve(result);
  } catch (error) {
    retire();
    pending.reject(error instanceof Error ? error : new Error(String(error)));
  }
}
