import { useSyncExternalStore } from "react";
import type { ConversationStoreState } from "@/v4/conversationProjectionStore.js";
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

/** 订阅 per-session projection store（useSyncExternalStore，row 级 selector 在组件内再做）。 */
export function useConversationProjection(lease: SessionLease | null): ConversationStoreState {
  const store = lease?.store ?? null;
  return useSyncExternalStore(
    (listener) => store?.subscribe(listener) ?? (() => {}),
    () => store?.getState() ?? CLOSED_STATE,
    () => CLOSED_STATE,
  );
}
