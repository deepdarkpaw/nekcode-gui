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
import {
  historyResult,
  HISTORY_RPC_MAX_BYTES,
  historyTargetQuery,
  requireHistoryPages,
} from "./nekHistoryRpc.js";

/** Input is admitted only with coherent writable history; explicit stop/abort has no such gate. */
export function assertNekHistoryInputReady(record: NekSessionRecord): void {
  if (!record.readonly && !record.historyStream?.inputReady)
    throw new Error(
      "nek live history is unavailable; retry history synchronization before sending new input",
    );
}

interface StreamRuntime {
  cancel(): void;
  reconcile(): void;
  logger?: { warn: (...args: unknown[]) => void };
}

/** Attach exactly one transport owner to the existing process record. */
export function attachNekHistoryStream(
  record: NekSessionRecord,
  process: NekRpcProcess,
  route: (event: NekRpcEvent, project?: () => void) => void,
  runtime: StreamRuntime,
): void {
  record.projector?.resetHistoryProcessSeeds();
  record.readonly = false;
  record.readonlyIssuer = undefined;
  const stream = new NekHistoryStreamSession(record, process, route, runtime);
  record.historyStream = stream;
  record.detachEvents = process.client.onAnyEvent((event) => stream.accept(event));
}

/** Bootstrap/recovery wraps the existing source loader, never a second snapshot implementation. */
export async function loadNekHistoryStream(
  record: NekSessionRecord,
  load: () => Promise<void>,
): Promise<void> {
  const stream = record.historyStream;
  const repairing = stream?.failed;
  try {
    if (repairing) {
      await stream.negotiate();
      await stream.requireRecoveryBoundary();
    } else await stream?.pause();
    stream?.assertHealthy();
    await load();
    stream?.resume();
    await stream?.drain();
    stream?.assertHealthy();
  } catch (error) {
    stream?.fail(error);
    throw error;
  }
}

type FreshSessionReset = Extract<NekHistoryStreamEvent, { type: "history_stream_reset" }>;

type ExpectedPlanSession = {
  replace: (frame: FreshSessionReset) => void;
  started: () => void;
};

/** Process lease owns transport order only; accepted rows and source watermarks live in the projector. */
export class NekHistoryStreamSession {
  private readonly decoder: NekHistoryStreamDecoder;
  private queue = new NekHistoryBacklog();
  private targetInFlight?: string;
  private lookahead?: { id: string; result: ReturnType<NekHistoryStreamSession["readTarget"]> };
  private generation = 0;
  private ready = false;
  private fault?: Error;
  private probe?: ReturnType<typeof setTimeout>;
  private disposed = false;
  private pumping?: Promise<void>;
  private negotiating?: Promise<void>;
  private recovery?: Promise<void>;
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
      !this.recovery &&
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
    if (this.runtime && this.decoder.isFailed && !this.probe) this.scheduleProbe();
  }
  private scheduleProbe(): void {
    const generation = this.generation;
    this.probe = setTimeout(async () => {
      const epoch = this.record.stateEpoch;
      try {
        const state = await this.process.client.call({ type: "get_state" });
        if (generation !== this.generation || epoch !== this.record.stateEpoch) return;
        this.assertOwner();
        this.reconcile(state);
      } catch (error) {
        this.runtime?.logger?.warn("nek history liveness probe failed", error);
      } finally {
        if (
          generation === this.generation &&
          this.failed &&
          !this.disposed &&
          (this.record.state?.isStreaming ||
            this.record.state?.isCompacting ||
            this.record.compactReserved)
        )
          this.scheduleProbe();
      }
    }, 2000);
    this.probe.unref();
  }
  private reconcile(state: NonNullable<NekSessionRecord["state"]>): void {
    if (state.sessionId !== this.record.sessionId)
      throw new NekHistoryStreamError("OWNER", "nek history session changed");
    this.record.state = state;
    this.record.compactReserved = false;
    this.runtime?.reconcile();
  }
  get active(): boolean {
    return this.ready && !this.failed && !this.disposed;
  }
  async recover(load: () => Promise<void>, projectionFailed = false): Promise<void> {
    if (this.recovery) return await this.recovery;
    if (!this.failed && !projectionFailed) return;
    this.runtime?.cancel();
    const projector = this.record.projector;
    projector?.holdHistoryPublication(true);
    const flight = Promise.resolve()
      .then(load)
      .then(() => {
        this.assertHealthy();
        if (
          !this.active ||
          projector?.snapshot().control.lastError?.code === "fault.historyProjection"
        )
          throw new NekHistoryStreamError("RECOVERY", "live history was not restored; retry");
      })
      .catch((error) => {
        this.fail(error);
        throw error;
      })
      .finally(() => {
        this.recovery = undefined;
        projector?.holdHistoryPublication(false);
      });
    this.recovery = flight;
    return await flight;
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
    clearTimeout(this.probe);
    this.probe = undefined;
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
    this.ready = false;
    await this.drain();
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
    clearTimeout(this.probe);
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
    const state = await this.process.client.call(
      { type: "get_state" },
      { signal: this.reads.signal },
    );
    this.assertHealthy();
    this.reconcile(state);
    if (state.isStreaming || state.isCompacting)
      throw new NekHistoryStreamError(
        "RECOVERY_ACTIVE",
        "history transport lost semantic events; the model/compaction is still running unchanged; explicitly retry history after it settles (no input was replayed)",
      );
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
        this.targetInFlight === event.entryId ||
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
    if (this.targetInFlight && event.type === "history_entry_appended") this.prefetch();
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
  private async readTarget(
    event: Extract<DecodedHistoryEvent, { type: "history_entry_appended" }>,
  ) {
    if (
      event.sessionId !== this.record.sessionId ||
      (this.record.path && event.sessionPath !== this.record.path) ||
      event.ref.command !== "read_history_page" ||
      event.ref.sessionPath !== event.sessionPath ||
      event.ref.aroundEntryId !== event.entryId
    )
      throw new NekHistoryStreamError("LOCATOR", "foreign or malformed persisted locator");
    return historyResult(
      await this.process.client.call(historyTargetQuery(event.entryId), {
        signal: this.reads.signal,
      }),
    );
  }
  /** One speculative read only. Validate ownership before I/O, consume results strictly in order. */
  private prefetch(): void {
    if (!this.active || this.lookahead) return;
    const next = this.queue.records.find(
      (item) => item.event.type === "history_entry_appended",
    )?.event;
    if (next?.type !== "history_entry_appended") return;
    const result = this.readTarget(next);
    // Keep the original rejection for the ordered consumer, even if the current read is slower.
    void result.catch(() => {});
    this.lookahead = { id: next.entryId, result };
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
        this.targetInFlight = event.entryId;
        const read =
          this.lookahead?.id === event.entryId ? this.lookahead.result : this.readTarget(event);
        this.lookahead = undefined;
        this.prefetch();
        const page = await read;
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
        this.targetInFlight = undefined;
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
    this.lookahead = undefined;
    this.targetInFlight = undefined;
    this.boundaryDirty = false;
  }
}
