import { useCallback, useEffect, useRef, useSyncExternalStore } from "react";
import type { ConversationSnapshot, SessionPhase } from "@zcode/shared/zcode-protocol-v4";
import type {
  ConversationProjectionStore,
  ConversationStoreState,
} from "@/v4/conversationProjectionStore.js";
import type { SessionDataLayer, SessionLease } from "@/v4/sessionDataLayer.js";

export interface PaneSessionBinding {
  layer: SessionDataLayer;
  /** null while the pane is displaying a draft backed by a prewarmed session. */
  paneSessionId: string | null;
  lease: SessionLease;
}

/** A pane can render a new target before the effect has acquired its lease. */
export function currentPaneLease(
  binding: PaneSessionBinding | null,
  layer: SessionDataLayer,
  sessionId: string | null,
): SessionLease | null {
  return binding?.layer === layer && binding.paneSessionId === sessionId ? binding.lease : null;
}

const CLOSED_STATE: ConversationStoreState = {
  status: "closed",
  snapshot: null,
  subscriptionId: null,
  lastError: null,
  optimisticCommands: [],
  inputActivityRevision: 0,
  runControlRevision: 0,
  loadingOlder: false,
  historyError: null,
  historyRequest: null,
  sessionPlans: [],
  planDirectoryRevision: 0,
  plansLoading: false,
  turnNavigatorDirectoryRevision: 0,
};

const EMPTY_UNSUBSCRIBE = () => undefined;
const EMPTY_PENDING_INTERACTIONS: ConversationSnapshot["pendingInteractions"] = [];
const EMPTY_BACKGROUND_WORKS: ConversationSnapshot["backgroundWorks"] = [];

export type ConversationProjectionSelector<T> = (state: ConversationStoreState) => T;
export type ConversationProjectionEquality<T> = (left: T, right: T) => boolean;

/**
 * The pane only needs these semantic slices to decide which children need a render.
 * The full snapshot remains available through the render-only state ref below; it is deliberately
 * not part of this selector, because every streamed row delta replaces the snapshot object.
 */
export interface ConversationPaneProjection {
  status: ConversationStoreState["status"];
  lastError: ConversationStoreState["lastError"];
  subscriptionId: ConversationStoreState["subscriptionId"];
  openTiming: ConversationStoreState["openTiming"];
  rendererTiming: ConversationStoreState["rendererTiming"];
  inputActivityRevision: ConversationStoreState["inputActivityRevision"];
  runControlRevision: ConversationStoreState["runControlRevision"];
  loadingOlder: ConversationStoreState["loadingOlder"];
  sessionPlans: ConversationStoreState["sessionPlans"];
  planDirectoryRevision: ConversationStoreState["planDirectoryRevision"];
  plansLoading: ConversationStoreState["plansLoading"];
  sessionId: string | null;
  logEpoch: string | null;
  rows: ConversationSnapshot["rows"] | null;
  phase: SessionPhase | null;
  control: ConversationSnapshot["control"] | null;
  usage: ConversationSnapshot["usage"] | null;
  queue: ConversationSnapshot["queue"] | null;
  meta: ConversationSnapshot["meta"] | null;
  config: ConversationSnapshot["config"] | null;
  inputRouting: ConversationSnapshot["inputRouting"] | null;
  pendingInteractions: ConversationSnapshot["pendingInteractions"];
  backgroundWorks: ConversationSnapshot["backgroundWorks"];
  subagents: NonNullable<ConversationSnapshot["subagents"]> | null;
  sharedContextImport: ConversationSnapshot["sharedContextImport"] | null;
}

/** Stable selectors for callers that only need one projection slice. */
export const selectConversationRows: ConversationProjectionSelector<
  ConversationSnapshot["rows"] | null
> = (state) => state.snapshot?.rows ?? null;
export const selectConversationPhase: ConversationProjectionSelector<SessionPhase | null> = (
  state,
) => state.snapshot?.control.phase ?? null;
export const selectConversationUsage: ConversationProjectionSelector<
  ConversationSnapshot["usage"] | null
> = (state) => state.snapshot?.usage ?? null;
export const selectConversationQueue: ConversationProjectionSelector<
  ConversationSnapshot["queue"] | null
> = (state) => state.snapshot?.queue ?? null;
export const selectConversationMeta: ConversationProjectionSelector<
  ConversationSnapshot["meta"] | null
> = (state) => state.snapshot?.meta ?? null;
export const selectConversationControl: ConversationProjectionSelector<
  ConversationSnapshot["control"] | null
> = (state) => state.snapshot?.control ?? null;

/**
 * Select all pane-level slices in one external-store subscription. The equality function below
 * keeps the returned object stable when a different semantic slice changes (for example renderer
 * timings must not rebuild the timeline).
 */
export const selectConversationPaneProjection: ConversationProjectionSelector<
  ConversationPaneProjection
> = (state) => {
  const snapshot = state.snapshot;
  return {
    status: state.status,
    lastError: state.lastError,
    subscriptionId: state.subscriptionId,
    openTiming: state.openTiming,
    rendererTiming: state.rendererTiming,
    inputActivityRevision: state.inputActivityRevision,
    runControlRevision: state.runControlRevision,
    loadingOlder: state.loadingOlder,
    sessionPlans: state.sessionPlans,
    planDirectoryRevision: state.planDirectoryRevision,
    plansLoading: state.plansLoading,
    sessionId: snapshot?.sessionId ?? null,
    logEpoch: snapshot?.logEpoch ?? null,
    rows: snapshot?.rows ?? null,
    phase: snapshot?.control.phase ?? null,
    control: snapshot?.control ?? null,
    usage: snapshot?.usage ?? null,
    queue: snapshot?.queue ?? null,
    meta: snapshot?.meta ?? null,
    config: snapshot?.config ?? null,
    inputRouting: snapshot?.inputRouting ?? null,
    pendingInteractions: snapshot?.pendingInteractions ?? EMPTY_PENDING_INTERACTIONS,
    backgroundWorks: snapshot?.backgroundWorks ?? EMPTY_BACKGROUND_WORKS,
    subagents: snapshot?.subagents ?? null,
    sharedContextImport: snapshot?.sharedContextImport ?? null,
  };
};

const CONVERSATION_PANE_PROJECTION_KEYS: readonly (keyof ConversationPaneProjection)[] = [
  "status",
  "lastError",
  "subscriptionId",
  "openTiming",
  "rendererTiming",
  "inputActivityRevision",
  "runControlRevision",
  "loadingOlder",
  "sessionPlans",
  "planDirectoryRevision",
  "plansLoading",
  "sessionId",
  "logEpoch",
  "rows",
  "phase",
  "control",
  "usage",
  "queue",
  "meta",
  "config",
  "inputRouting",
  "pendingInteractions",
  "backgroundWorks",
  "subagents",
  "sharedContextImport",
];

export function areConversationPaneProjectionsEqual(
  left: ConversationPaneProjection,
  right: ConversationPaneProjection,
): boolean {
  return CONVERSATION_PANE_PROJECTION_KEYS.every((key) => Object.is(left[key], right[key]));
}

const identitySelector: ConversationProjectionSelector<ConversationStoreState> = (state) => state;

interface SelectedSnapshotCache<T> {
  store: ConversationProjectionStore | null;
  state: ConversationStoreState;
  selector: ConversationProjectionSelector<T>;
  value: T;
}

function readSelectedSnapshot<T>(
  store: ConversationProjectionStore | null,
  sourceState: ConversationStoreState,
  selector: ConversationProjectionSelector<T>,
  equality: ConversationProjectionEquality<T>,
  cache: { current: SelectedSnapshotCache<T> | null },
): T {
  const previous = cache.current;
  if (
    previous &&
    previous.store === store &&
    previous.state === sourceState &&
    previous.selector === selector
  ) {
    return previous.value;
  }
  const next = selector(sourceState);
  if (previous && previous.store === store && equality(previous.value, next)) {
    cache.current = { ...previous, state: sourceState, selector };
    return previous.value;
  }
  cache.current = { store, state: sourceState, selector, value: next };
  return next;
}

/**
 * Subscribe to a projection store with a selector and equality function.
 *
 * The selector/equality live in refs so a caller can inline a selector without replacing the
 * store subscription. The selected snapshot is cached by source-state identity, which satisfies
 * useSyncExternalStore's stable getSnapshot contract while still allowing nested slices to retain
 * their references across unrelated stream updates.
 */
export function useConversationProjection<T = ConversationStoreState>(
  lease: SessionLease | null,
  selector: ConversationProjectionSelector<T> = identitySelector as ConversationProjectionSelector<T>,
  equality: ConversationProjectionEquality<T> = Object.is,
): T {
  const store = lease?.store ?? null;
  const selectorRef = useRef(selector);
  const equalityRef = useRef(equality);
  selectorRef.current = selector;
  equalityRef.current = equality;
  const selectedCache = useRef<SelectedSnapshotCache<T> | null>(null);
  const serverCache = useRef<SelectedSnapshotCache<T> | null>(null);
  const subscribe = useCallback(
    (listener: () => void) => store?.subscribe(listener) ?? EMPTY_UNSUBSCRIBE,
    [store],
  );
  const getSnapshot = useCallback(
    () =>
      readSelectedSnapshot(
        store,
        store?.getState() ?? CLOSED_STATE,
        selectorRef.current,
        equalityRef.current,
        selectedCache,
      ),
    [store],
  );
  const getServerSnapshot = useCallback(
    () =>
      readSelectedSnapshot(
        null,
        CLOSED_STATE,
        selectorRef.current,
        equalityRef.current,
        serverCache,
      ),
    [],
  );
  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
}

/**
 * Keep a non-rendering reference to the latest full state for command callbacks and refs.
 * Components should render from selected slices above; this subscription only advances the ref and
 * never schedules React work, so ignored fields cannot re-render the pane or its children.
 */
export function useConversationProjectionRef(
  lease: SessionLease | null,
): React.MutableRefObject<ConversationStoreState> {
  const store = lease?.store ?? null;
  const stateRef = useRef<ConversationStoreState>(CLOSED_STATE);
  stateRef.current = store?.getState() ?? CLOSED_STATE;
  useEffect(() => {
    if (!store) return;
    const update = () => {
      stateRef.current = store.getState();
    };
    update();
    return store.subscribe(update);
  }, [store]);
  return stateRef;
}
