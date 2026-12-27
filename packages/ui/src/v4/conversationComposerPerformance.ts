import type { ConversationSnapshot } from "@zcode/shared/zcode-protocol-v4";

interface ConversationComposerRowProjection {
  hasRealUser: boolean;
  latestUserRowId: number | null;
  latestUserTurnId: string | null;
  latestUserGuided: boolean | null;
  latestUserHasTurnHeader: boolean;
  totalCount: number;
}

function getConversationComposerRowProjection(
  snapshot: ConversationSnapshot | null,
): ConversationComposerRowProjection {
  const rows = snapshot?.rows;
  if (!rows) {
    return {
      hasRealUser: false,
      latestUserRowId: null,
      latestUserTurnId: null,
      latestUserGuided: null,
      latestUserHasTurnHeader: false,
      totalCount: 0,
    };
  }
  const latestUser = rows.window.findLast(
    (row) => row.kind === "userInput" && row.origin === "realUser" && !row.guided,
  );
  return {
    hasRealUser: rows.window.some((row) => row.kind === "userInput" && row.origin === "realUser"),
    latestUserRowId: latestUser?.rowId ?? null,
    latestUserTurnId: latestUser?.turnId ?? null,
    latestUserGuided: latestUser?.kind === "userInput" ? (latestUser.guided ?? null) : null,
    latestUserHasTurnHeader: latestUser
      ? rows.window.some((row) => row.kind === "turnHeader" && row.turnId === latestUser.turnId)
      : false,
    totalCount: rows.totalCount,
  };
}

/**
 * Assistant token deltas replace the snapshot wrapper and row window, but do not change any
 * composer-visible state. Keeping this comparison narrow lets the memoized composer retain its
 * editor instance while the parent timeline continues consuming the live rows.
 */
export function areConversationComposerSnapshotsEquivalent(
  previous: ConversationSnapshot | null,
  next: ConversationSnapshot | null,
): boolean {
  if (previous === next) return true;
  if (!previous || !next) return false;
  const previousRows = getConversationComposerRowProjection(previous);
  const nextRows = getConversationComposerRowProjection(next);
  return (
    previous.sessionId === next.sessionId &&
    previous.logEpoch === next.logEpoch &&
    previous.control.phase === next.control.phase &&
    previous.control.canStop === next.control.canStop &&
    Object.is(previous.control.readOnly, next.control.readOnly) &&
    Object.is(previous.control.lastError, next.control.lastError) &&
    previous.inputRouting.mode === next.inputRouting.mode &&
    previous.inputRouting.reasonCode === next.inputRouting.reasonCode &&
    previous.config.followupMode === next.config.followupMode &&
    Object.is(previous.usage, next.usage) &&
    Object.is(previous.backgroundWorks, next.backgroundWorks) &&
    Object.is(previous.sharedContextImport, next.sharedContextImport) &&
    previousRows.hasRealUser === nextRows.hasRealUser &&
    previousRows.latestUserRowId === nextRows.latestUserRowId &&
    previousRows.latestUserTurnId === nextRows.latestUserTurnId &&
    previousRows.latestUserGuided === nextRows.latestUserGuided &&
    previousRows.latestUserHasTurnHeader === nextRows.latestUserHasTurnHeader &&
    previousRows.totalCount === nextRows.totalCount
  );
}
