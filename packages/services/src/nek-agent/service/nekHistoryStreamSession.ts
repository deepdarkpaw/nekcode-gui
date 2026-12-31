import type { NekHistoryStreamEvent, NekRpcEvent } from "@zcode/shared/nek-protocol";
import {
  NekHistoryStreamDecoder,
  NekHistoryStreamError,
  type DecodedHistoryEvent,
} from "../nekHistoryStreamDecoder.js";
import type { NekRpcProcess } from "../nekRpcProcess.js";
import { prepareHistoryPage } from "./nekHistoryAnchors.js";
import { NEK_LIFECYCLE_EVENTS } from "./nekSessionEventRouting.js";
import { NekHistoryBacklog } from "./nekHistoryBacklog.js";
import type { NekSessionRecord } from "./types.js";
import { historyResult, HISTORY_RPC_MAX_BYTES, requireHistoryPages } from "./nekHistoryRpc.js";

import { NekHistoryRecovery, type StreamRuntime } from "./nekHistoryRecovery.js";

type FreshSessionReset = Extract<NekHistoryStreamEvent, { type: "history_stream_reset" }>;

type ExpectedPlanSession = {
  replace: (frame: FreshSessionReset) => void;
  started: () => void;
};

/** Process lease owns transport order only; accepted rows and source watermarks live in the projector. */
export class NekHistoryStreamSession {
  private readonly decoder: NekHistoryStreamDecoder;
  private queue = new NekHistoryBacklog();
  private generation = 0;
  private ready = false;
  private fault?: Error;
  private readonly recovery: NekHistoryRecovery;
  private disposed = false;
  private pumping?: Promise<void>;
  private negotiating?: Promise<void>;
  private boundaryDirty = false;
  private readonly seen = new Set<string>();
  private reads = new AbortController();
  private readonly detachDisconnect: () => void;
  private expectedPlanSession?: ExpectedPlanSession & {
    adopted: boolean;
    timer?: ReturnType<typeof setTimeout>;
  };
  constructor(
    private readonly record: NekSessionRecord,
    private readonly process: NekRpcProcess,
    private readonly route: (event: NekRpcEvent, project?: () => void) => void,
    private readonly runtime?: StreamRuntime,
  ) {
    this.recovery = new NekHistoryRecovery(record, process, runtime);
    this.decoder = new NekHistoryStreamDecoder({
      event: (event) => {
        if (this.fault) return this.routeLifecycle(event);
        this.enqueue(event);
      },
      preview: (preview) => {
        if (!this.fault) record.projector?.applyHistoryPreview(preview);
      },
      error: (error) => this.fail(error),
    });
    this.detachDisconnect = process.client.onExit(() => {
      if (!record.closing && process.client.state === "open")
        this.fail(
          new NekHistoryStreamError(
            "DISCONNECTED",
            "history transport disconnected; explicitly reconnect and refetch bounded history",
          ),
        );
    });
  }
  get failed(): boolean {
    return !!this.fault || this.decoder.isFailed;
  }
  assertHealthy(): void {
    this.assertOwner();
    if (this.fault) throw this.fault;
    if (this.decoder.isFailed) throw new NekHistoryStreamError("STREAM", "history stream failed");
  }
  get inputReady(): boolean {
    return (
      this.active &&
      !this.recovery.pending &&
      this.record.projector?.snapshot().control.lastError?.code !== "fault.historyProjection"
    );
  }
  /** A projection backlog does not invalidate transport order. Keep receiving verified controls. */
  private routeLifecycle(event: DecodedHistoryEvent): void {
    if (
      event.type !== "event" ||
      !NEK_LIFECYCLE_EVENTS.has(event.event.type as NekRpcEvent["type"])
    )
      return;
    this.route(event.event as unknown as NekRpcEvent, () => {});
  }
  fail(error: unknown): void {
    if (this.disposed || this.record.process !== this.process || this.record.closing) return;
    if (!this.fault) {
      this.fault = error instanceof Error ? error : new Error(String(error));
      this.runtime?.cancel();
      this.clearExpectedPlanSession();
      this.generation += 1;
      this.reads.abort(this.fault);
      for (const item of this.queue.records) this.routeLifecycle(item.event);
      this.clearQueue();
      this.record.historyGeneration = (this.record.historyGeneration ?? 0) + 1;
      this.record.projector?.reportHistoryFailure(this.fault);
    }
    // After a wire gap no further envelope is trustworthy. Poll only for liveness, never input.
    if (this.decoder.isFailed) this.recovery.watch();
  }
  get active(): boolean {
    return this.ready && !this.failed && !this.disposed;
  }
  async recover(load: () => Promise<void>, projectionFailed = false): Promise<void> {
    return this.recovery.run(this, load, projectionFailed);
  }
  async negotiate(): Promise<void> {
    if (this.negotiating) return await this.negotiating;
    const flight = this.negotiateOnce();
    this.negotiating = flight;
    try {
      await flight;
    } finally {
      if (this.negotiating === flight) this.negotiating = undefined;
    }
  }
  private async negotiateOnce(): Promise<void> {
    requireHistoryPages(this.process.guiInfo);
    if (this.process.guiInfo.capabilities?.historyStream !== 1)
      throw new NekHistoryStreamError(
        "UPDATE_REQUIRED",
        "nek historyStream=1 is required for writable sessions; update nek on the execution target (including Remote SSH)",
      );
    this.ready = false;
    this.fault = undefined;
    this.recovery.reset();
    this.generation += 1;
    this.clearQueue();
    this.reads.abort(new Error("history stream renegotiated"));
    this.reads = new AbortController();
    this.seen.clear();
    this.decoder.begin();
    try {
      const state = await this.process.client.call({ type: "set_history_stream", version: 1 });
      this.assertOwner();
      this.decoder.confirm(state);
    } catch (error) {
      this.decoder.fail(error);
      throw error;
    }
  }
  /**
   * A reload must read its page after every applied locator, or an older page would rewind the
   * observed source past entries already marked seen. Later frames stay queued until resume().
   */
  async pause(): Promise<void> {
    await this.drain();
    this.ready = false;
  }
  /**
   * Once the leaf moves, a read still in flight may describe either branch and would look like
   * history moving backwards. Its result is dropped; the reload that follows reads the new branch.
   */
  async suspendForBranch(): Promise<void> {
    await this.pause();
    this.generation += 1;
  }
  /** Bootstrap/resync is the only full bounded load; queued facts then resume in wire order. */
  resume(): void {
    this.assertHealthy();
    this.ready = true;
    this.record.projector?.applyHistoryPreview(null);
    this.pump();
  }
  expectPlanSession(expected: ExpectedPlanSession, deadlineMs?: number): () => void {
    if (!this.active || this.expectedPlanSession)
      throw new Error("nek history is not ready for a new plan session");
    const owner: ExpectedPlanSession & { adopted: boolean; timer?: ReturnType<typeof setTimeout> } =
      { ...expected, adopted: false };
    this.expectedPlanSession = owner;
    const release = () => {
      if (this.expectedPlanSession === owner) this.clearExpectedPlanSession();
    };
    if (deadlineMs !== undefined) {
      owner.timer = setTimeout(release, deadlineMs);
      owner.timer.unref();
    }
    return release;
  }
  private clearExpectedPlanSession(): void {
    clearTimeout(this.expectedPlanSession?.timer);
    this.expectedPlanSession = undefined;
  }
  accept(event: NekRpcEvent): void {
    if (event.type.startsWith("history_")) {
      const frame = event as NekHistoryStreamEvent;
      const replace =
        frame.type === "history_stream_reset" &&
        frame.sessionId !== this.record.sessionId &&
        this.expectedPlanSession?.adopted === false;
      this.decoder.accept(frame, replace);
      return;
    }
    if (["extension_ui_request", "extension_ui_cancel", "auth_event"].includes(event.type)) {
      this.route(event);
      return;
    }
    // Before negotiation legacy startup facts may exist, but no body is admitted into live history.
    if (this.ready)
      this.decoder.fail(
        new NekHistoryStreamError(
          "LEGACY_EVENT",
          "unnegotiated legacy event after historyStream ACK",
        ),
      );
  }
  dispose(): void {
    this.disposed = true;
    this.recovery.reset();
    this.clearExpectedPlanSession();
    this.generation += 1;
    this.reads.abort(new Error("history process retired"));
    this.decoder.dispose();
    this.detachDisconnect();
    this.clearQueue();
  }
  async drain(): Promise<void> {
    while (this.pumping) await this.pumping;
  }
  /** Lost semantics cannot be paired across an ongoing response without producer entry IDs. */
  async requireRecoveryBoundary(): Promise<void> {
    await this.recovery.requireBoundary(this, this.reads.signal);
  }
  async refreshState(): Promise<void> {
    const generation = this.generation;
    try {
      await this.readState();
    } catch (error) {
      if (generation === this.generation) this.fail(error);
    }
  }
  private async readState(): Promise<void> {
    const epoch = this.record.stateEpoch;
    const generation = this.generation;
    const [state, stats] = await Promise.all([
      this.process.client.call({ type: "get_state" }, { signal: this.reads.signal }),
      this.process.client.call({ type: "get_session_stats" }, { signal: this.reads.signal }),
    ]);
    if (!this.current(generation) || this.record.stateEpoch !== epoch) return;
    this.record.state = state;
    this.record.projector?.applySessionState(state, stats);
    await this.refreshBoundary();
  }
  async refreshBoundary(): Promise<void> {
    if (!this.active || !this.boundaryDirty) return;
    const generation = this.generation;
    const result = historyResult(
      await this.process.client.call(
        {
          type: "read_history_page",
          view: "summary",
          turnLimit: 20,
          maxBytes: HISTORY_RPC_MAX_BYTES,
        },
        { signal: this.reads.signal },
      ),
    );
    if (!this.current(generation)) return;
    if (
      result.view !== "summary" ||
      "entries" in result ||
      result.sessionId !== this.record.sessionId
    )
      throw new NekHistoryStreamError(
        "SUMMARY",
        "CLI must return metadata-only history summary; update nek",
      );
    this.boundaryDirty = !this.record.projector!.applyHistorySummary(result);
  }
  private enqueue(event: DecodedHistoryEvent): void {
    if (event.type === "history_stream_reset") {
      this.generation += 1;
      this.clearQueue();
      this.record.historyGeneration = (this.record.historyGeneration ?? 0) + 1;
      if (
        this.active &&
        this.expectedPlanSession?.adopted === false &&
        event.sessionId !== this.record.sessionId
      ) {
        this.reads.abort(new Error("nek rebound to the approved plan session"));
        this.reads = new AbortController();
        this.seen.clear();
        this.expectedPlanSession.replace(event);
        this.expectedPlanSession.adopted = true;
      } else this.record.projector?.resetHistoryStreamSeeds();
      return;
    }
    if (
      event.type === "history_entry_appended" &&
      (this.seen.has(event.entryId) ||
        this.queue.targetInFlight === event.entryId ||
        this.queue.records.some(
          (item) =>
            item.event.type === "history_entry_appended" && item.event.entryId === event.entryId,
        ))
    )
      return;
    if (!this.queue.admit(event)) {
      this.runtime?.logger?.warn("nek history admission failed", this.queue.diagnostics(event));
      this.fail(
        new NekHistoryStreamError(
          "QUEUE_LIMIT",
          "live projection backlog exceeds bounded admission; explicitly reload history",
        ),
      );
      this.routeLifecycle(event);
      return;
    }
    if (this.active && event.type === "history_entry_appended")
      this.queue.prefetch(this.record, this.reads.signal);
    this.pump();
  }
  private pump(): void {
    if (!this.active || this.pumping) return;
    const generation = this.generation;
    this.pumping = this.run(generation)
      .catch((error) => {
        if (generation === this.generation) this.fail(error);
      })
      .finally(() => {
        this.pumping = undefined;
        if (this.active && this.queue.length) this.pump();
      });
  }
  private async run(generation: number): Promise<void> {
    let boundary = false;
    while (this.current(generation) && this.queue.length) {
      const event = this.queue.shift();
      if (event.type === "event") {
        const semantic = event.event as unknown as NekRpcEvent;
        boundary ||=
          NEK_LIFECYCLE_EVENTS.has(semantic.type) ||
          semantic.type === "message_start" ||
          semantic.type === "message_end";
        this.route(semantic, () =>
          this.record.projector!.handleHistoryEvent(
            event.event,
            event.omissions,
            `live:${event.epoch}:${event.eventId}`,
          ),
        );
      } else if (event.type === "history_entry_appended") {
        const signal = this.reads.signal;
        const page = await this.queue.target(event, this.record, signal);
        if (!this.current(generation)) return;
        if (page.view !== "target" || page.sessionId !== this.record.sessionId)
          throw new NekHistoryStreamError(
            "LOCATOR",
            "CLI must return a target page for this session; update nek",
          );
        const prepared = await prepareHistoryPage(
          page,
          (command) => this.process.client.call(command, { signal }),
          () => this.record.projector!.historyAnchors(),
        );
        if (!this.current(generation)) return;
        this.record.projector!.applyHistoryTarget(prepared, event.entryId);
        const expected = this.expectedPlanSession;
        if (page.entries.some((entry) => entry.id === event.entryId && entry.role === "user")) {
          // The committed input and its owning turn are ready. Do not wait for more locators,
          // the boundary summary RPC or the next stream flush to show it.
          this.record.projector!.flushNow();
          if (expected?.adopted) {
            this.clearExpectedPlanSession();
            expected.started();
          }
        }
        this.queue.targetInFlight = undefined;
        boundary = true;
        this.seen.add(event.entryId);
        if (this.seen.size > 4096) this.seen.delete(this.seen.values().next().value!);
        this.boundaryDirty = true;
      }
    }
    if (boundary && this.current(generation)) {
      await this.refreshBoundary();
      if (this.current(generation)) this.record.projector!.flushNow();
    }
  }
  private current(generation: number): boolean {
    return (
      generation === this.generation &&
      this.active &&
      this.record.process === this.process &&
      !this.record.closing
    );
  }
  private assertOwner(): void {
    if (this.disposed || this.record.closing || this.record.process !== this.process)
      throw new NekHistoryStreamError("OWNER", "live history process retired; retry");
  }
  private clearQueue(): void {
    this.queue = new NekHistoryBacklog();
    this.boundaryDirty = false;
  }
}
