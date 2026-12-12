import {
  applyConversationDeltas,
  type ConversationDelta,
  type ConversationRow,
  type ConversationSnapshot,
} from "@zcode/shared/zcode-protocol-v4";

/** A new visible input is activity on this subscription, not proof of a particular command's identity. */
export function hasNewProjectedInput(
  previous: ConversationSnapshot | null,
  next: ConversationSnapshot,
  deltas?: readonly ConversationDelta[],
): boolean {
  if (!previous || previous.logEpoch !== next.logEpoch) return true;
  if (previous.queue !== next.queue && next.queue.items.length) {
    const known = new Set(previous.queue.items.map((item) => item.queueItemId));
    if (next.queue.items.some((item) => !known.has(item.queueItemId))) return true;
  }
  const isUser = (row: ConversationRow) => row.kind === "userInput" && row.origin === "realUser";
  if (
    deltas &&
    !deltas.some(
      (delta) => (delta.op === "row.appended" || delta.op === "row.upserted") && isUser(delta.row),
    )
  )
    return false;
  const last = next.rows.window.findLast(isUser);
  return Boolean(
    last &&
    !previous.rows.window.some((row) => row.rowId === last.rowId && row.entityId === last.entityId),
  );
}

/** A local start indicator hands off to run control, not to an ACK or an echoed user row. */
export function hasProjectedRunControl(
  previous: ConversationSnapshot | null,
  next: ConversationSnapshot,
  deltas?: readonly ConversationDelta[],
): boolean {
  const { control } = next;
  // A first send can precede the subscription. Its initial idle snapshot (possibly already
  // containing the user row) is a baseline, not a transition to completedSuccess.
  if (!previous) {
    if (control.canStop || control.phase === "error" || control.phase === "completedInterrupted")
      return true;
    const user = next.rows.window.findLast(
      (row) => row.kind === "userInput" && row.origin === "realUser",
    );
    const header = next.rows.window.findLast((row) => row.kind === "turnHeader");
    return Boolean(
      header && header.state !== "running" && (!user || header.turnId === user.turnId),
    );
  }
  if (previous.logEpoch !== next.logEpoch) return true;
  if (control.canStop !== previous.control.canStop || control.phase !== previous.control.phase)
    return control.canStop || control.sessionEnded || control.phase === "error";
  if (!control.sessionEnded) return false;
  if (deltas) {
    // A short run can start and finish in one frame. Merely retransmitting the previous
    // idle control (e.g. clearing an old error) is not a lifecycle transition.
    let changedHeader = false;
    for (const d of deltas) {
      if (d.op === "state.updated" && d.patch.control?.canStop) return true;
      if (
        (d.op === "row.appended" || d.op === "row.upserted") &&
        d.row.kind === "turnHeader" &&
        d.row.state !== "running"
      )
        changedHeader = true;
    }
    if (!changedHeader) return false;
  }
  const last = next.rows.window.findLast((row) => row.kind === "turnHeader");
  const prior = previous.rows.window.findLast((row) => row.kind === "turnHeader");
  return Boolean(
    last &&
    last.state !== "running" &&
    (last.turnId !== prior?.turnId || last.state !== prior.state || last.endedAt !== prior.endedAt),
  );
}

/** Frame-local identity admission, not another accepted body store. */
function canonicalAppends(
  snapshot: ConversationSnapshot,
  deltas: readonly ConversationDelta[],
): ConversationDelta[] {
  const byId = new Map(snapshot.rows.window.map((row) => [row.rowId, row]));
  const byEntity = new Map(
    snapshot.rows.window.flatMap((row) =>
      row.entityId ? [[row.entityId, row.rowId] as const] : [],
    ),
  );
  const result: ConversationDelta[] = [];
  const remove = (id: number) => {
    const old = byId.get(id);
    if (old?.entityId && byEntity.get(old.entityId) === id) byEntity.delete(old.entityId);
    byId.delete(id);
  };
  const admit = (row: ConversationRow) => {
    const alias = row.entityId ? byEntity.get(row.entityId) : undefined;
    if (alias !== undefined && alias !== row.rowId) {
      result.push({ op: "rows.removed", rowIds: [alias] });
      remove(alias);
    }
    const present = byId.has(row.rowId);
    remove(row.rowId);
    byId.set(row.rowId, row);
    if (row.entityId) byEntity.set(row.entityId, row.rowId);
    return present;
  };
  for (const delta of deltas) {
    if (delta.op === "row.appended") {
      result.push({ op: admit(delta.row) ? "row.upserted" : "row.appended", row: delta.row });
      continue;
    }
    if (delta.op === "row.upserted" && byId.has(delta.row.rowId)) admit(delta.row);
    if (delta.op === "rows.removed") for (const id of delta.rowIds) remove(id);
    if (delta.op === "row.removed")
      for (const id of byId.keys()) if (id >= delta.fromRowId) remove(id);
    result.push(delta);
  }
  return result;
}

/** Preserve shared delta semantics, except boundary-only history is consumed by the window owner. */
export function applyConversationLiveDeltas(
  snapshot: ConversationSnapshot,
  deltas: readonly ConversationDelta[],
): ConversationSnapshot {
  const bodyDeltas = deltas.map((delta): ConversationDelta => {
    if (delta.op !== "state.updated" || !delta.patch.history) return delta;
    const { history: _boundary, ...patch } = delta.patch;
    return { op: "state.updated", patch };
  });
  // Streaming token frames keep the existing bounded batch reducer fast path (no full identity index).
  return applyConversationDeltas(
    snapshot,
    bodyDeltas.some((d) => d.op === "row.appended" || d.op === "row.upserted")
      ? canonicalAppends(snapshot, bodyDeltas)
      : bodyDeltas,
  );
}
