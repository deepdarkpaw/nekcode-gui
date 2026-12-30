import type { NekRpcSessionState } from "@zcode/shared/nek-protocol";
import { NekHistoryStreamError } from "../nekHistoryStreamDecoder.js";
import type { NekRpcProcess } from "../nekRpcProcess.js";
import type { NekHistoryStreamSession } from "./nekHistoryStreamSession.js";
import type { NekSessionRecord } from "./types.js";

export interface StreamRuntime {
  cancel(): void;
  reconcile(): void;
  logger?: { warn: (...args: unknown[]) => void };
}

/** Recovery is scoped to a single writer. Reading state can never grant permission to submit a draft. */
export class NekHistoryRecovery {
  private probe?: ReturnType<typeof setTimeout>;
  private flight?: Promise<void>;
  constructor(
    private readonly record: NekSessionRecord,
    private readonly process: NekRpcProcess,
    private readonly runtime?: StreamRuntime,
  ) {}

  get pending(): boolean {
    return !!this.flight;
  }

  reset(): void {
    clearTimeout(this.probe);
    this.probe = undefined;
  }

  /** A wire gap invalidates future envelopes. Poll only for liveness until the writer settles. */
  watch(): void {
    if (!this.runtime || this.probe) return;
    const timer = setTimeout(async () => {
      const epoch = this.record.stateEpoch;
      try {
        const state = await this.process.client.call({ type: "get_state" });
        if (timer !== this.probe || epoch !== this.record.stateEpoch) return;
        this.reconcile(state);
      } catch (error) {
        this.runtime?.logger?.warn("nek history liveness probe failed", error);
      } finally {
        if (timer === this.probe) {
          this.probe = undefined;
          if (
            !this.record.closing &&
            this.record.process === this.process &&
            (this.record.state?.isStreaming ||
              this.record.state?.isCompacting ||
              this.record.compactReserved)
          )
            this.watch();
        }
      }
    }, 2000);
    this.probe = timer;
    timer.unref();
  }

  private reconcile(state: NekRpcSessionState): void {
    if (
      this.record.closing ||
      this.record.process !== this.process ||
      state.sessionId !== this.record.sessionId
    )
      throw new NekHistoryStreamError("OWNER", "nek history session changed");
    this.record.state = state;
    this.record.compactReserved = false;
    this.runtime?.reconcile();
  }

  /** Lost semantics cannot be paired across an ongoing response without producer entry IDs. */
  async requireBoundary(stream: NekHistoryStreamSession, signal: AbortSignal): Promise<void> {
    const state = await this.process.client.call({ type: "get_state" }, { signal });
    stream.assertHealthy();
    this.reconcile(state);
    if (state.isStreaming || state.isCompacting)
      throw new NekHistoryStreamError(
        "RECOVERY_ACTIVE",
        "history transport lost semantic events; the model/compaction is still running unchanged; explicitly retry history after it settles (no input was replayed)",
      );
  }

  async run(
    stream: NekHistoryStreamSession,
    load: () => Promise<void>,
    projectionFailed: boolean,
  ): Promise<void> {
    if (this.flight) return this.flight;
    if (!stream.failed && !projectionFailed) return;
    this.runtime?.cancel();
    const projector = this.record.projector;
    projector?.holdHistoryPublication(true);
    this.flight = Promise.resolve()
      .then(load)
      .then(() => {
        stream.assertHealthy();
        if (
          !stream.active ||
          projector?.snapshot().control.lastError?.code === "fault.historyProjection"
        )
          throw new NekHistoryStreamError("RECOVERY", "live history was not restored; retry");
      })
      .catch((error) => {
        stream.fail(error);
        throw error;
      })
      .finally(() => {
        this.flight = undefined;
        projector?.holdHistoryPublication(false);
      });
    return this.flight;
  }
}
