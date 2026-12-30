import { createHash } from "node:crypto";

const PAGE_BYTES = 40 * 1024 * 1024;

/** Match the CLI's two page writers. Queue only read intents, never decoded payloads or mutations. */
export class NekHistoryPageAdmission {
  private active = 0;
  private readonly waiting = new Set<() => void>();

  async run<T>(
    deadline: number,
    signal: AbortSignal | undefined,
    read: () => Promise<T>,
  ): Promise<T> {
    signal?.throwIfAborted();
    if (this.active < 2) this.active++;
    else {
      if (this.waiting.size >= 16) throw new Error("History transfer capacity exceeded; retry");
      await new Promise<void>((resolve, reject) => {
        const detach = () => {
          clearTimeout(timer);
          signal?.removeEventListener("abort", cancel);
          this.waiting.delete(resume);
        };
        const resume = () => {
          detach();
          resolve();
        };
        const cancel = () => {
          detach();
          reject(signal?.reason ?? new Error("History transfer admission timed out; retry"));
        };
        const timer = setTimeout(cancel, Math.max(0, deadline - Date.now()));
        signal?.addEventListener("abort", cancel, { once: true });
        this.waiting.add(resume);
      });
    }
    try {
      signal?.throwIfAborted();
      return await read();
    } finally {
      const next = this.waiting.values().next().value;
      if (next) next();
      else this.active--;
    }
  }
}

/** Staged bytes live only as long as their pending call. No partial page is ever returned. */
export class NekHistoryPageTransfer {
  private readonly parts: Buffer[] = [];
  private readonly digest = createHash("sha256");
  private offset = 0;

  push(record: Record<string, unknown>): void {
    const { data, offset } = record;
    if (
      offset !== this.offset ||
      typeof data !== "string" ||
      !data ||
      data.length > 43692 ||
      this.parts.length >= 2048
    )
      throw new Error("Invalid history page chunk offset or length");
    const part = Buffer.from(data, "base64");
    if (
      part.toString("base64") !== data ||
      part.length > 32768 ||
      this.offset + part.length > PAGE_BYTES
    )
      throw new Error("History page chunk exceeds encoding or 40 MB assembly limit");
    this.digest.update(part);
    this.parts.push(part);
    this.offset += part.length;
  }

  finish(receipt: unknown): unknown {
    if (!receipt || typeof receipt !== "object")
      throw new Error("Missing history transfer receipt");
    if ("ok" in receipt && receipt.ok === false && !this.offset) return receipt;
    if (
      !("kind" in receipt) ||
      receipt.kind !== "history_page_end" ||
      !("bytes" in receipt) ||
      !this.offset ||
      receipt.bytes !== this.offset ||
      !("sha256" in receipt) ||
      receipt.sha256 !== this.digest.digest("hex")
    )
      throw new Error("Incomplete or corrupt history page transfer; retry");
    const page = JSON.parse(
      new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(this.parts, this.offset)),
    );
    if (
      page?.ok !== true ||
      !Array.isArray(page.entries) ||
      !Array.isArray(page.turns) ||
      page.entries.length > 4096 ||
      page.turns.length > 20 ||
      !page.sessionId ||
      !page.observationCursor
    )
      throw new Error("Invalid history page transfer");
    return page;
  }
}
