# nek-agent: session admission and tool projection

## Complete-turn source history (HT1–HT6)

- nek owns storage, branch/cursor validation and complete display entries.
  `historyPages=2` is mandatory on local and Remote SSH targets; no fallback reads.
- `nekHistoryService.ts` holds the process lease, admits at most 16 reads, captures the
  projector watermark and rejects retired session/process/branch owners. Metadata,
  summary, directory and child metadata reads use 1 MB; every entries/target page uses
  12 MB for ordinary selection. `historyPageChunks=1` permits a single complete anchor
  (up to 40 MB, 4096 entries) as ordered 32 KB chunks, with at most two transfers per
  process and a final byte count and SHA-256 receipt. A source RESPONSE_LIMIT is visible.
- `nekHistoryProjection.ts` derives sparse identities from source position + block slot.
  Each entries page contains up to 20 complete turns. There are no deferred row bodies,
  raw content capabilities or turn continuation APIs. A projected response is bounded
  to 15 MB for multiple turns, with no folding/truncation to make it fit; a multi-turn page that projects
  beyond it is reread with proportionally fewer whole turns.
- The projector owns the current source window and live tail, bounded by row count and
  16 MB rendered bodies normally. A single oversized turn may use 44 MB of the 48 MB
  frame budget. Eviction removes whole oldest inactive turns and their indexes;
  a running row pins its entire turn. An active turn exceeding the budget fails visibly.
  Rebuilds retain the epoch on compatible append and rotate it for incompatible branches.
  Metadata, not the latest 20 bodies, supplies cumulative usage and accepted selection.
- historyStream=1 remains unchanged: ordered live events and persisted-body locators
  share the projector owner. Locators use `read_history_page` view `target` (complete
  owner header + target entry), never a truncated entries page. A bounded six-page /
  1 MB anchor cache retains tool inputs and child identities, never completed outputs.
- Child reads validate the parent persisted relation or current live registry first,
  then read a complete-turn child page without resuming it. Child directories and
  status remain metadata-only. Tool-result images omit bytes; user images retain them.
- Share/export uses complete source pages under one request-local budget and retains
  only selected turns. Turn IDs remain opaque; selections do not guess entry IDs.
  Public sanitizers remove history metadata and transient `liveResult` tool extras.
  Explicit legacy attachment APIs remain distinct from source-history pagination.

## Session binding owner (SR)

`renderer input → adapter binding admission → service lifecycle → v4 snapshot/live stream`

- **SR-1 — One binding owner:** `NekAgentServiceAdapter` owns the mapping from actual
  `workspacePath + sessionId` to the internal service key. `workspaceIdentity` is a
  presentation/transport identity, not a second session key. All active reads,
  conversation subscriptions, legacy resume/read, status actions and commands enter
  `ensureNekSessionBinding`, backed by the adapter's `NekSessionBindings` state machine;
  UI never lists disk paths or starts nek to open history.
- **SR-2 — One lifecycle owner:** `NekAgentService` owns records, processes, locks and
  projectors. Adapter admission shares an in-flight promise by binding key; service
  resume shares one by session path in `NekAgentSessionResumeBase` (the same service
  instance and inherited record/pool state, not a second runtime). These promises hold no accepted conversation
  facts and are removed on completion. Each table admits at most 128 flights; the
  accepted binding table retains its existing 5,000-entry limit.
- **SR-3 — State/order:** absent binding → shared restore flight → disk list lookup →
  `read_session_metadata` → project trust → process initialization + latest20 source-page projection
  → publish binding → subscribe/read/command. A binding in service `error` phase is
  re-admitted through that same restore path. Failure is thrown unchanged, no binding
  is published, and a partially initialized process is reclaimed before the flight
  rejects. Next user retry starts a new flight; no rejected promise is cached.
- **SR-4 — Lock lease:** a snapshot locked by another process remains readonly and
  retains the reported `lockedBy` holder. No process is spawned and write admission
  rejects with the existing read-only error. Explicit service restart reuses resume
  and rechecks the lock; it cannot force writable state. Unlocked sessions still use
  nek's own process lock at startup, including races after snapshot inspection.
  Explicit legacy resume may request a locked-binding refresh through the same
  admission, preserving the existing ability to retry after the external lock is
  released; ordinary reads do not implicitly upgrade readonly sessions.
- **SR-5 — Replay/delivery boundary:** desktop initial open and reconnect both invoke
  the same conversation subscribe admission. After resume, the loaded projector
  supplies a full snapshot followed by the existing continuous stream. The renderer
  owns only its projection/watermark and subscription generation. Existing
  `ConversationProjectionStore` error state and `retry()` display/clear failures;
  no new UI state owner, auto-fallback or second reconnect command is introduced.
- **Invalidation:** close/delete remove the binding, including identity aliases;
  dispose rejects new admissions and prevents late restore results from publishing
  bindings. Service disposal tears down the real processes/projectors. A closed pane
  only releases its subscription, not the session.

### Removed migration paths

The legacy `resumeSession` and `bindingSnapshot` disk lookup branches are deleted.
The synchronous adapter `requireBinding` entrypoint is deleted from active read and
command admission. Passive workspace-topic lookup may still inspect already-open
bindings; it must not restore an arbitrary session. The service's direct restart
spawn branch is deleted in favor of resume's authoritative lock decision.

## Tool row owner (TP)

- **TP-1:** `tool:<toolCallId>` is the stable row identity. Assistant call blocks own
  `input`/`inputText` and assistant response identity; execution start owns timing.
  Results own status/output/error/end time. `mergeToolResultRow` updates only those
  result fields on the existing row, rather than reconstructing a row with empty
  inputs. History entries, live result messages and live execution-end events use
  that same pure projection function.
- **TP-2:** a result without an earlier call still creates its completed result row;
  it must not be dropped or converted into an input-streaming placeholder.
- **TP-3:** an execution update without start must apply its provided args and partial
  output immediately. Its row carries both structured input and serialized text.
- Snapshot refresh replays the active branch with the same tool identity. The UI sees
  identical input/output before and after refresh: `ask_question` keeps its question
  count and `ls` keeps its path. Generic row upsert remains whole-row replacement;
  it is not changed to a broad merge that could preserve stale unrelated fields.

## Compaction input admission owner (CI)

`composer submit → service pending-input gate → (compaction ends) → normal send entry → CLI ACK`

- **CI-1 — One pre-submit owner:** while nek compacts, the GUI holds the future input in
  `NekPendingInputController` (one FIFO per `sessionKey + sessionId`, bounded by
  `nek.pendingInputsPerSession`). The CLI receives no `prompt` / `steer` / `follow_up`
  during compaction, and no CLI-side accepted queue is fabricated. Compaction state is
  read from `record.state.isCompacting`, `get_state`, compaction events and the
  `compact()` reservation taken before its first `await`.
- **CI-2 — Ordering without bypass:** the gate only submits from the queue head. A new
  input during a drain joins the tail; it never overtakes an older entry or an in-flight
  ACK. If a new compaction starts mid-drain, the remaining entries pause and are
  submitted exactly once at the next `compaction_end`. Adapters enter through
  `deferInput` and use `submitAdmittedInput` for the inner send, so there is exactly one
  gate instead of a public-entry re-queue.
- **CI-3 — Waiting vs submitting:** the queue timer only covers the pre-submit wait.
  `submit()` disarms it; afterwards only the real RPC result decides, so a slow ACK can
  never be reported as "not sent" (which would invite a duplicate retry).
- **CI-4 — Visible withdrawal:** cancel/abort, `compaction_end(aborted)`, process exit,
  pool `dispose|crashed`, session close, disposal and queue timeout all reject with
  `NekPendingInputCancelledError` (`name` preserved across IPC). The composer restores the
  draft, SessionPane shows an informational toast, clears the renderer command-recovery
  ledger and records no `SEND_FAILED` / transport error — the command never reached the
  CLI, so classifying it as "result unknown" would let a retry duplicate the message.
  A submitted-but-unknown RPC result keeps its existing handling.
- **CI-5 — Snapshot/live same source:** snapshots are taken with a record-local
  `stateEpoch`. `agent_start` / `agent_settled` / `compaction_start` / `compaction_end`,
  the manual compaction reservation and stop advance the epoch. A batch whose epoch moved
  while its four parallel reads were in flight is discarded and retried (bounded); a stale
  `get_state.isCompacting=false` can never overwrite live compaction state or release the
  queue early. When the retry budget is exhausted (or the record closed / the process was
  replaced while the batch was in flight) the loader throws `NekSnapshotStaleError`
  instead of reporting success: session open/resume/subscribe surface it as a retryable
  failure, and the background `agent_settled` refresh catches it, logs, and keeps the live
  projection. Late responses never call `bindPath`, overwrite `state` or settle the queue
  for a closed/replaced record.
- **CI-6 — Compaction end is terminal:** every `compaction_end` releases the compaction
  reservation/state, including `willRetry=true`. That flag means the original model
  request will resume after successful overflow compaction; it does not extend the
  compaction lease. Deferred inputs drain through the existing gate immediately, and
  inputs during resumed thinking go to CLI `steer` / `follow_up` without waiting for
  `agent_settled`. A subsequent `compaction_start` acquires a new lease and pauses the
  remaining FIFO as before. The renderer clears its compaction indicator and marks
  usage stale on the same end event; the primary run can remain running independently.
  Cancellation/error reporting, attachment ownership, bounded waiting, and snapshot
  epoch fencing are unchanged. No second queue, timer fallback, or CLI change is added.
- Attachments are untouched until the real ACK: `adoptSentAttachments` and SSH staging
  cleanup still run only after the send resolves, and model/thinking/mode pre-submits plus
  attachment resolution happen inside the gate, never during compaction.

## Stopped work and sidebar projection (GS/GU)

- `agent_settled.outcome` owns the turn terminal state; interrupted/error runs cannot
  become a successful header. Incomplete foreground tools become cancelled and live
  reasoning/text becomes interrupted through `settleNekWorkRow`. Backgrounded tools
  and independently running subagents remain untouched.
- Entry replay uses the same settlement rule for terminal turns; a persisted call
  with no result cannot reopen as an indefinitely running search. No result is invented.
- Sessions-index joins disk metadata with `NekAgentService.listOpenSessions` by session
  identity at the same workspace. The existing semantic lifecycle invalidation publishes
  running/idle/error changes, allowing the upstream task-row spinner and project running
  indicator to consume the canonical index instead of a second runtime store.

## Image and file input ownership (IM)

- **IM-1:** image inputs use the existing CLI `images` blocks on every supported nek
  version. Absolute execution-target paths and uploaded/pasted images are read through
  the existing bounded image adapter; they do not require `promptAttachments`.
- **IM-2:** non-image files use CLI `attachments` and still require
  `capabilities.promptAttachments=1`. A mixed send is all-or-error, never silently
  dropping the file or converting binary bytes to prompt text.
- **IM-3:** persisted `nek-image:` / `nek-file:` refs retain existing session
  authorization. Source resolution happens inside the same compaction input gate,
  and staging adoption/removal remains after authoritative CLI acknowledgement.

## Verification

- `packages/services/test/nekSessionResume.test.ts` exercises the real adapter,
  service, pool, RPC client and projector using deterministic in-memory JSONL IO.
- `packages/services/test/nekToolProjection.test.ts` validates actual v4 frames and
  replays them with the renderer's delta reducer, for historical and live paths.
- `packages/services/test/nekPendingInputQueue.test.ts` pins the gate itself: FIFO
  without bypass, pause on re-compaction, timer disarmed at submission, scope change,
  withdrawal only before submission, bounded queue.
- `packages/services/test/nekCompactionInput.test.ts` drives the real adapter/service
  with in-memory JSONL: no CLI command while compacting, one submission after release,
  and `set_model` still ordered before the prompt.
- `packages/services/test/nekAgentService.test.ts` covers the compaction reservation,
  snapshot recovery, stale-snapshot fencing, abort/stop/close/exit withdrawal and the
  `agent_settled`-during-compaction case.
- `packages/client/src/nekPendingInputErrorIpc.test.ts` proves the cancellation `name`
  survives a real MessageChannel RPC round trip, so the UI classifies by name and not by
  message text.
- `packages/services/test/nekAgentE2E.test.ts` uses real nek + a local HTTP mock,
  disposes the entire service, opens by disk ID in a new service, reads history and
  sends a continuation. It requires `NEK_E2E=1` and `NEK_RPC_WORKTREE` and never uses
  a real model API.

## Reverse verification performed

| Temporarily restored old behavior                                    | Deterministic failure                                                      |
| -------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| Subscribe only requires an in-memory binding                         | SR-1 reproduces `session ... is not open`                                  |
| Remove binding/path single-flight admission                          | SR-2 observes 4 binding lookups and 2 snapshot restores                    |
| Leave partially initialized records/processes after failure          | SR-3 observes one leaked open record                                       |
| Restart directly spawns instead of checking the snapshot lock        | SR-4 returns writable despite an external holder                           |
| Result rebuilding receives no existing historical tool row           | All six TP-1 history/live parity cases lose structured input               |
| Live upsert creates a placeholder without applying the result/update | TP-2/TP-3 remain `inputStreaming` instead of their actual execution status |
| Temporarily restored old behavior                                    | Deterministic failure                                                      |
| -------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| Submit `follow_up` while nek is compacting                           | `CI-1`/native e2e: one send command during compaction                      |
| Clear the queue timer only on ACK                                    | `CI-3`: slow ACK reported as "not sent" and the entry resolves twice       |
| Let any same-session request bypass the drain                        | `CI-2`: the 3rd input overtakes queued entries / rejected by CLI           |
| Drain past a newly started compaction                                | `CI-2`: the second entry is submitted during the new compaction            |
| Apply a snapshot without the epoch fence                             | `CI-5`: stale `isCompacting=false` releases the pending input early        |
| Let a snapshot past its retry budget return success                  | `CI-5`: `initialize`/`reload` "succeed" with no state applied              |
| Apply a snapshot captured for a closed/replaced record               | `CI-5`: the closed session is re-added to the path index                   |
| Treat pre-submit withdrawal as a generic send failure                | `CI-4`: recovery ledger keeps an unknown command / red send error shown    |

Each change was restored after observing the expected red test, then the full checks
were run against the final implementation. Gate baselines were not changed.
