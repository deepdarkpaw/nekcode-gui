// @vitest-environment happy-dom
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type {
  ConversationProjectionStore,
  ConversationStoreState,
} from "./conversationProjectionStore.js";
import { liveSnapshot } from "./liveHistoryRenderer.testFixtures.js";
import { areConversationComposerSnapshotsEquivalent } from "./conversationComposerPerformance.js";
import {
  areConversationPaneProjectionsEqual,
  selectConversationPaneProjection,
  useConversationProjection,
  type PaneSessionBinding,
} from "./useConversationProjection.js";

interface TestStore {
  getState(): ConversationStoreState;
  subscribe(listener: () => void): () => void;
  setState(next: ConversationStoreState): void;
}

function createTestStore(initial: ConversationStoreState): TestStore {
  let state = initial;
  const listeners = new Set<() => void>();
  return {
    getState: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    setState(next) {
      state = next;
      for (const listener of listeners) listener();
    },
  };
}

function createState(): ConversationStoreState {
  return {
    status: "live",
    snapshot: liveSnapshot(),
    subscriptionId: "subscription",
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
}

function createLease(store: TestStore): PaneSessionBinding["lease"] {
  return {
    store: store as unknown as ConversationProjectionStore,
    sessionId: "parent",
    openKind: "warm",
    startedAt: 0,
    release: () => {},
  };
}

afterEach(() => cleanup());

describe("conversation projection selector performance contract", () => {
  it("keeps pane selector identity when an unrelated history diagnostic changes", () => {
    const state = createState();
    const first = selectConversationPaneProjection(state);
    const second = selectConversationPaneProjection({
      ...state,
      historyError: "history-only diagnostic",
    });

    expect(areConversationPaneProjectionsEqual(first, second)).toBe(true);
    expect(first.rows).toBe(second.rows);
    expect(first.control).toBe(second.control);
    expect(first.queue).toBe(second.queue);
  });

  it("does not resubscribe or rerender selected pane state for unrelated store updates", () => {
    const testStore = createTestStore(createState());
    const subscribeSpy = vi.spyOn(testStore, "subscribe");
    const lease = createLease(testStore);
    const { result, rerender, unmount } = renderHook(() =>
      useConversationProjection(
        lease,
        selectConversationPaneProjection,
        areConversationPaneProjectionsEqual,
      ),
    );
    const first = result.current;
    rerender();
    expect(result.current).toBe(first);
    expect(subscribeSpy).toHaveBeenCalledTimes(1);

    act(() => {
      testStore.setState({
        ...testStore.getState(),
        historyError: "history-only diagnostic",
      });
    });
    expect(result.current).toBe(first);
    expect(subscribeSpy).toHaveBeenCalledTimes(1);

    act(() => {
      testStore.setState({
        ...testStore.getState(),
        snapshot: {
          ...testStore.getState().snapshot!,
          usage: {
            ...testStore.getState().snapshot!.usage,
            cumulative: {
              ...testStore.getState().snapshot!.usage.cumulative,
              outputTokens: 1,
            },
          },
        },
      });
    });
    expect(result.current).not.toBe(first);
    unmount();
    expect(subscribeSpy.mock.results[0]?.value).toBeTypeOf("function");
  });

  it("treats assistant streaming row replacement as composer-stable and keeps input controls eligible", () => {
    const initial = liveSnapshot();
    const firstRow = initial.rows.window[0];
    expect(firstRow?.kind).toBe("assistantText");
    const streamed = {
      ...initial,
      seq: initial.seq + 1,
      revision: initial.revision + 1,
      rows: {
        ...initial.rows,
        window: initial.rows.window.map((row, index) =>
          index === 0 && row.kind === "assistantText" ? { ...row, text: `${row.text}…` } : row,
        ),
      },
    };

    expect(areConversationComposerSnapshotsEquivalent(initial, streamed)).toBe(true);
    expect(
      areConversationComposerSnapshotsEquivalent(initial, {
        ...streamed,
        usage: {
          ...streamed.usage,
          cumulative: { ...streamed.usage.cumulative, outputTokens: 1 },
        },
      }),
    ).toBe(false);
  });
});
