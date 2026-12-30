import type { NekRpcEvent } from "@zcode/shared/nek-protocol";
import type { NekProcessPool } from "../nekProcessPool.js";
import type { NekRpcProcess } from "../nekRpcProcess.js";
import { NekHistoryStreamSession } from "./nekHistoryStreamSession.js";
import {
  NekPendingInputCancelledError,
  type NekPendingInputController,
} from "./nekPendingInputQueue.js";
import type { NekSessionRecord } from "./types.js";
import type { NekSessionSnapshotContext } from "./nekSessionSnapshotLoader.js";

/** Input is admitted only with coherent writable history; explicit stop/abort has no such gate. */
export function assertNekHistoryInputReady(record: NekSessionRecord): void {
  if (!record.readonly && !record.historyStream?.inputReady)
    throw new Error(
      "nek live history is unavailable; retry history synchronization before sending new input",
    );
}

/** Capture cancellation before the first await, including the asynchronous process lease. */
export async function admitNekInput<T>(
  record: NekSessionRecord,
  ready: () => Promise<void>,
  pending: NekPendingInputController,
  run: (queued: boolean) => Promise<T>,
): Promise<T> {
  const cancellation = record.inputCancellation;
  const check = () => {
    if (record.inputCancellation !== cancellation)
      throw new NekPendingInputCancelledError("等待期间已取消，消息没有发送；草稿已保留");
    assertNekHistoryInputReady(record);
  };
  if (!record.process) await ready();
  check();
  await record.historyStream?.drain();
  check();
  return pending.defer(record, (queued) => {
    check();
    return run(queued);
  });
}

export function reconcileNekBusy(
  pool: NekProcessPool<NekRpcProcess>,
  record: NekSessionRecord,
): void {
  if (!record.process || record.process !== pool.getSession(record.key)) return;
  if (record.state?.isStreaming || record.state?.isCompacting) pool.beginTurn(record.key);
  else pool.endTurn(record.key);
}

/** Attach exactly one transport owner to the existing process record. */
export function attachHistory(
  context: NekSessionSnapshotContext,
  process: NekRpcProcess,
  pending: NekPendingInputController,
  route: (event: NekRpcEvent, project?: () => void) => void,
): void {
  const { record, logger } = context;
  record.projector?.resetHistoryProcessSeeds();
  record.readonly = false;
  record.readonlyIssuer = undefined;
  const stream = new NekHistoryStreamSession(record, process, route, {
    logger,
    cancel: () =>
      pending.cancel(
        record,
        new NekPendingInputCancelledError("历史同步中断，消息没有发送；草稿已保留，可重试"),
      ),
    reconcile: () => {
      context.reconcileBusy(record);
      context.setPhase(
        record,
        record.state?.isStreaming || record.state?.isCompacting ? "running" : "idle",
      );
    },
  });
  record.historyStream = stream;
  record.detachEvents = process.client.onAnyEvent((event) => stream.accept(event));
}

/** Bootstrap/recovery wraps the existing source loader, never a second snapshot implementation. */
export async function loadNekHistoryStream(
  record: NekSessionRecord,
  load: () => Promise<void>,
): Promise<void> {
  const stream = record.historyStream;
  try {
    if (stream?.failed) {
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
