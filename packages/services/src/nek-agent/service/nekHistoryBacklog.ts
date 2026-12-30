import type { DecodedHistoryEvent } from "../nekHistoryStreamDecoder.js";
import { HISTORY_RPC_MAX_BYTES } from "./nekHistoryRpc.js";

const MAX_BACKLOG = 2 * HISTORY_RPC_MAX_BYTES;
// Account for the decoded object graph and queue bookkeeping even for tiny control records.
const RECORD_COST = 1024;
const MAX_MERGED = 64 * 1024;

interface Item {
  event: DecodedHistoryEvent;
  bytes: number;
  admitted: number;
}

function deltaOf(event: DecodedHistoryEvent) {
  if (event.type !== "event" || event.omissions.length || event.event.type !== "message_update")
    return;
  const update = event.event.assistantMessageEvent as Record<string, unknown> | undefined;
  if (!update || typeof update.delta !== "string" || !Number.isSafeInteger(update.contentIndex))
    return;
  if (
    update.type !== "text_delta" &&
    update.type !== "thinking_delta" &&
    update.type !== "toolcall_delta"
  )
    return;
  // An argument path or a structured snapshot is not an append to the raw argument string.
  if (Object.keys(update).some((key) => !["type", "contentIndex", "delta"].includes(key))) return;
  return update as { type: string; contentIndex: number; delta: string };
}

/** Only consecutive, already sequence-checked appends to the same response block may merge. */
export class NekHistoryBacklog {
  private readonly items: Item[] = [];
  private bytes = 0;
  private peakBytes = 0;
  private peakDepth = 0;
  private waitMs = 0;

  get length(): number {
    return this.items.length;
  }
  get records(): readonly Item[] {
    return this.items;
  }

  admit(event: DecodedHistoryEvent): boolean {
    const tail = this.items.at(-1);
    const delta = deltaOf(event);
    const previous = delta && tail && deltaOf(tail.event);
    if (
      previous &&
      delta &&
      previous.type === delta.type &&
      previous.contentIndex === delta.contentIndex
    ) {
      const growth = Buffer.byteLength(JSON.stringify(delta.delta)) - 2;
      if (tail.bytes + growth <= MAX_MERGED) {
        if (this.bytes + growth > MAX_BACKLOG) return false;
        previous.delta += delta.delta;
        tail.bytes += growth;
        this.bytes += growth;
        this.peakBytes = Math.max(this.peakBytes, this.bytes);
        return true;
      }
    }
    const bytes = RECORD_COST + Buffer.byteLength(JSON.stringify(event));
    if (this.bytes + bytes > MAX_BACKLOG) return false;
    this.items.push({ event, bytes, admitted: Date.now() });
    this.bytes += bytes;
    this.peakBytes = Math.max(this.peakBytes, this.bytes);
    this.peakDepth = Math.max(this.peakDepth, this.length);
    return true;
  }

  shift(): DecodedHistoryEvent {
    const item = this.items.shift()!;
    this.bytes -= item.bytes;
    this.waitMs = Math.max(this.waitMs, Date.now() - item.admitted);
    return item.event;
  }

  diagnostics(event: DecodedHistoryEvent) {
    return {
      reason: "backlogBytes",
      type: event.type === "event" ? event.event.type : event.type,
      peakDepth: this.peakDepth,
      peakBytes: this.peakBytes,
      waitMs: Math.max(this.waitMs, Date.now() - (this.items[0]?.admitted ?? Date.now())),
    };
  }
}
