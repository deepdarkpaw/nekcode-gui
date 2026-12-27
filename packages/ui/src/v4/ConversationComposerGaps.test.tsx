// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useCallback, useState, type ComponentProps, type PropsWithChildren } from "react";
import { afterEach, expect, it, vi } from "vitest";
import type { AttachmentRef, ConversationSnapshot } from "@zcode/shared/zcode-protocol-v4";
import { NEK_COMPACTING_INPUT_REASON } from "@zcode/shared/nek-protocol";
import {
  updateComposerAttachmentScope,
  useComposerAttachmentUploadStore,
} from "@/store/composerAttachmentUploadStore.js";
import { LocalUserInputSink, LocalUserInputView, type LocalUserInput } from "./LocalUserInput.js";
import type { V4ComposerDraft } from "./composer/composerDraftStore.js";
import type { ChatPromptEditor } from "@/prompt-editor/ChatPromptEditor.js";
import { ZCodeIntlProvider } from "@/i18n/IntlProvider.js";
import { TooltipProvider } from "@/components/ui/tooltip.js";
import {
  ConversationComposer,
  type ConversationComposerSendResult,
} from "./ConversationComposer.js";

// These controls need the settings/tab providers; keep the actual send/stop buttons under test.
vi.mock("@/v4/composer/V4ComposerToolbar.js", () => ({
  V4ComposerModeSwitch: () => null,
  V4ComposerModelControls: () => null,
}));
vi.mock("@/hooks/usePlatform.js", () => ({
  usePlatform: () => ({}),
  useOptionalPlatform: () => null,
}));
vi.mock("@/hooks/useServices.js", () => ({
  useServices: () => ({ promptAttachmentTransferService: {} }),
  useOptionalServices: () => null,
}));

/** Substitute only infrastructure and Lexical's shell; draft restoration and admission are real. */
vi.mock("@/prompt-editor/ChatPromptEditor.js", async () => {
  const { useLayoutEffect, useRef, useState } = await import("react");
  return {
    ChatPromptEditor: (props: ComponentProps<typeof ChatPromptEditor>) => {
      const [text, setText] = useState("");
      const ref = useRef(text);
      ref.current = text;
      const change = useRef(props.onChange);
      change.current = props.onChange;
      useLayoutEffect(() => {
        if (!props.inputApiRef) return;
        props.inputApiRef.current = {
          setText,
          getMarkdown: () => ref.current,
          getSubmissionMarkdown: () => ref.current,
          getEditorStateJson: () => undefined,
          focus: () => {},
          focusAtEnd: () => {},
          clear: () => {
            setText("");
            if (ref.current) queueMicrotask(() => change.current?.(""));
          },
        } as unknown as NonNullable<typeof props.inputApiRef.current>;
      }, [props.inputApiRef]);
      return (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            props.onSubmit(ref.current);
          }}
        >
          <textarea
            aria-label="Editor"
            placeholder={props.placeholder}
            disabled={props.disabled}
            value={text}
            onChange={(event) => {
              setText(event.target.value);
              props.onChange?.(event.target.value);
            }}
          />
          {props.submitControl}
          <button type="button" onClick={() => props.onSubmit(ref.current)}>
            Invoke editor submit
          </button>
        </form>
      );
    },
  };
});

const snapshot: ConversationSnapshot = {
  protocolVersion: 1,
  sessionId: "child",
  logEpoch: "nek-1",
  seq: 1,
  revision: 1,
  control: {
    phase: "completedSuccess",
    sessionEnded: true,
    canStop: false,
    stopState: "idle",
    stopTargetKind: "unknown",
    activeWorks: [],
    lastError: null,
    apiRetry: null,
  },
  availability: {
    fork: { allowed: true },
    compact: { allowed: true },
    switchModelConfig: { allowed: true },
    setFollowupMode: { allowed: true },
    queueEdit: { allowed: true },
    sendQueuedNow: { allowed: true },
    pauseGoal: { allowed: true },
    resumeGoal: { allowed: true },
  },
  inputRouting: { mode: "startNow" },
  meta: { title: "", titleSource: "default" },
  config: {
    provider: "test",
    model: "test",
    thought: "off",
    thoughtLevels: ["off"],
    followupMode: "queue",
    mode: "agent",
  },
  modelTransition: null,
  usage: {
    contextWindow: null,
    cumulative: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 },
  },
  queue: { items: [], autoDrain: true },
  pendingInteractions: [],
  pendingCommands: [],
  backgroundWorks: [],
  goal: null,
  plan: null,
  workspaceHookAdmission: null,
  rows: { window: [], totalCount: 0, firstRowId: null },
};
function wrapper({ children }: PropsWithChildren) {
  const [localInput, setLocalInput] = useState<LocalUserInput | null>(null);
  return (
    <ZCodeIntlProvider initialLocale="en-US">
      <TooltipProvider>
        {localInput &&
          (localInput.echoedTurnId ? (
            <span data-echoed-work-turn={localInput.echoedTurnId} />
          ) : (
            <LocalUserInputView input={localInput} />
          ))}
        <LocalUserInputSink.Provider value={setLocalInput}>{children}</LocalUserInputSink.Provider>
      </TooltipProvider>
    </ZCodeIntlProvider>
  );
}
afterEach(() => {
  cleanup();
  // 附件 store 是模块级单例；测试之间不能留下别的 scope 的附件。
  useComposerAttachmentUploadStore.setState({ scopes: {} });
});

it("SC-2 submits a local command without a model selection and preserves the rejected draft", async () => {
  const onSendText = vi.fn(async () => "blocked" as const);
  render(
    <ConversationComposer
      snapshot={null}
      draftMode
      workspacePath="/sc-2-fixture"
      composerDraft={{ text: "/tree", updatedAt: 1 }}
      submissionReady={false}
      createSubmissionFromComposer={() => null}
      updateComposerContent={vi.fn()}
      replaceComposerDraft={vi.fn()}
      attachmentPut={vi.fn()}
      onSendText={onSendText}
      onStop={vi.fn()}
      onSelectModel={vi.fn()}
      onSelectThought={vi.fn()}
      onSwitchMode={vi.fn()}
      autoFocusEnabled={false}
    />,
    { wrapper },
  );
  const editor = screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Editor" });
  await waitFor(() => expect(editor.value).toBe("/tree"));
  await act(async () =>
    fireEvent.click(screen.getByRole("button", { name: "Invoke editor submit" })),
  );
  expect(onSendText).toHaveBeenCalledExactlyOnceWith(
    "/tree",
    expect.objectContaining({ submission: null }),
  );
  expect(editor.value).toBe("/tree");
});

it("restores the fork's returned text into the composer without sending it", async () => {
  const onSendText = vi.fn(async () => "sent" as const);
  render(
    <ConversationComposer
      snapshot={snapshot}
      sessionId="child"
      workspacePath="/project"
      composerDraft={{ text: "returned fork text", updatedAt: 1 }}
      updateComposerContent={vi.fn()}
      replaceComposerDraft={vi.fn()}
      attachmentPut={vi.fn()}
      onSendText={onSendText}
      onStop={vi.fn()}
      onSelectModel={vi.fn()}
      onSelectThought={vi.fn()}
      onSwitchMode={vi.fn()}
      autoFocusEnabled={false}
    />,
    { wrapper },
  );
  await waitFor(() =>
    expect((screen.getByRole("textbox", { name: "Editor" }) as HTMLTextAreaElement).value).toBe(
      "returned fork text",
    ),
  );
  expect(onSendText).not.toHaveBeenCalled();
});

const pasted: AttachmentRef = {
  ref: "/staging/pasted-image.png",
  fileName: "pasted-image.png",
  mime: "image/png",
  bytes: 68,
};

/** 输入框里的附件 chip 来自附件上传 store（编辑器外壳是替身，不渲染附件行）。 */
function pastedChips(): number {
  return Object.values(useComposerAttachmentUploadStore.getState().scopes)
    .flat()
    .filter((item) => item.attachmentRef?.ref === pasted.ref).length;
}

/**
 * 有状态的 Draft owner：合并语义与 SessionPane 相同（useDraftConfigControl.updateComposerContent）。
 * 初始草稿模拟自动保存已经写入的图片引用（用户加图后又打了字）。
 */
function renderWithDraftOwner(
  workspacePath: string,
  onSendText: ComponentProps<typeof ConversationComposer>["onSendText"],
  snapshotOverride: ConversationSnapshot = snapshot,
) {
  const owner: { draft?: V4ComposerDraft } = {};
  // 生产中这些回调引用稳定；每次渲染新建会让 scope 恢复 effect 反复重放草稿。
  const replaceComposerDraft = vi.fn();
  const attachmentPut = vi.fn();
  const onStop = vi.fn();
  const onSelect = vi.fn();
  function DraftOwner() {
    const [draft, setDraft] = useState<V4ComposerDraft>({
      text: "describe it",
      attachments: [pasted],
      updatedAt: 1,
    });
    owner.draft = draft;
    const updateComposerContent = useCallback(
      (content: Pick<V4ComposerDraft, "text" | "editorStateJson" | "mention" | "attachments">) =>
        setDraft((current) => ({
          ...current,
          editorStateJson: undefined,
          mention: undefined,
          ...content,
        })),
      [],
    );
    return (
      <ConversationComposer
        snapshot={snapshotOverride}
        sessionId="child"
        workspacePath={workspacePath}
        composerDraft={draft}
        updateComposerContent={updateComposerContent}
        replaceComposerDraft={replaceComposerDraft}
        attachmentPut={attachmentPut}
        onSendText={onSendText}
        onStop={onStop}
        onSelectModel={onSelect}
        onSelectThought={onSelect}
        onSwitchMode={onSelect}
        autoFocusEnabled={false}
      />
    );
  }
  render(<DraftOwner />, { wrapper });
  return owner;
}

it("does not bring a sent image back from the autosaved draft after the send succeeds", async () => {
  const onSendText = vi.fn(
    async (_text: string, _options?: { attachments?: AttachmentRef[] }) => "sent" as const,
  );
  const owner = renderWithDraftOwner("/project-sent-attachment", onSendText);
  await waitFor(() => expect(pastedChips()).toBe(1));
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Invoke editor submit" }));
  });
  await waitFor(() => expect(onSendText).toHaveBeenCalledTimes(1));
  expect(onSendText.mock.calls[0]?.[1]).toMatchObject({ attachments: [pasted] });
  // 发送后清空附件不能触发草稿重放；草稿里也不能再留着已经发出的图片。
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 50));
  });
  expect(owner.draft?.attachments).toBeUndefined();
  expect(pastedChips()).toBe(0);
});

it.each([false, true])(
  "shows the direct input before host admission and rolls back only an untouched draft (edited=%s)",
  async (edited) => {
    const gate = Promise.withResolvers<ConversationComposerSendResult>();
    const send = vi.fn(() => gate.promise);
    renderWithDraftOwner("/slow-host", send);
    await waitFor(() => expect(pastedChips()).toBe(1));
    const submit = screen.getByRole("button", { name: "Invoke editor submit" });
    fireEvent.click(submit);
    await waitFor(() => expect(send).toHaveBeenCalledTimes(1));
    const feedback = screen.getByText("describe it").closest("[data-local-user-input]");
    expect(feedback?.textContent).toContain(pasted.fileName);
    expect(screen.getByText("Working").closest("[data-conversation-work-divider]")).not.toBeNull();
    expect(screen.queryByText("Sending…")).toBeNull();
    expect(screen.getByTestId("v4-stop").hasAttribute("disabled")).toBe(true);
    expect(editorValue()).toBe("");
    if (edited) fireEvent.change(screen.getByRole("textbox"), { target: { value: "next draft" } });
    fireEvent.click(submit);
    await act(async () => gate.reject(new Error("admission refused")));
    expect(screen.queryByText("Sending…")).toBeNull();
    expect(screen.queryByTestId("v4-stop")).toBeNull();
    expect(screen.getByTestId("v4-composer-send").hasAttribute("disabled")).toBe(false);
    expect(editorValue()).toBe(edited ? "next draft" : "describe it");
    expect(pastedChips()).toBe(1);
    expect(send).toHaveBeenCalledTimes(1);
  },
);

it.each([false, true])(
  "hands the local receipt to the live conversation without a gap (input frame first=%s)",
  async (frameFirst) => {
    const gate = Promise.withResolvers<ConversationComposerSendResult>();
    const props = {
      snapshot,
      sessionId: "child",
      workspacePath: "/receipt",
      composerDraft: { text: "repeat", updatedAt: 1 },
      updateComposerContent: vi.fn(),
      replaceComposerDraft: vi.fn(),
      onSendText: vi.fn(() => gate.promise),
      onStop: vi.fn(),
      onSelectModel: vi.fn(),
      onSelectThought: vi.fn(),
      onSwitchMode: vi.fn(),
      attachmentPut: vi.fn(),
      autoFocusEnabled: false,
    };
    const view = render(<ConversationComposer {...props} inputActivityRevision={10} />, {
      wrapper,
    });
    await waitFor(() => expect(editorValue()).toBe("repeat"));
    fireEvent.click(screen.getByTestId("v4-composer-send"));
    const starting = screen.getByTestId("v4-stop");
    expect(starting.getAttribute("aria-busy")).toBe("true");
    expect(starting.hasAttribute("disabled")).toBe(true);
    fireEvent.click(starting);
    expect(props.onStop).not.toHaveBeenCalled();
    await waitFor(() => expect(props.onSendText).toHaveBeenCalledTimes(1));
    const bubble = screen.getByText("repeat");
    expect(bubble.closest("[data-local-user-input]")).not.toBeNull();
    expect(screen.queryByText("Sending…")).toBeNull();
    const publish = () =>
      view.rerender(<ConversationComposer {...props} inputActivityRevision={11} />);
    if (frameFirst) publish();
    await act(async () => gate.resolve("started"));
    if (!frameFirst) {
      expect(screen.getByText("repeat")).toBe(bubble);
      publish();
    }
    expect(screen.queryByText("repeat")).toBeNull();
    expect(screen.queryByText("Sending…")).toBeNull();
    expect(screen.queryByText("Submitted. Syncing task history…")).toBeNull();
    expect(screen.getByTestId("v4-stop")).toBe(starting); // row and ACK are both in; control is still in transit
    const running: ConversationSnapshot = {
      ...snapshot,
      control: {
        ...snapshot.control,
        phase: "running",
        sessionEnded: false,
        canStop: true,
        stopState: "stoppable",
      },
    };
    view.rerender(
      <ConversationComposer
        {...props}
        snapshot={running}
        inputActivityRevision={11}
        runControlRevision={1}
      />,
    );
    const stop = screen.getByRole("button", { name: "Stop" });
    expect(stop.hasAttribute("disabled")).toBe(false);
    fireEvent.click(stop);
    expect(props.onStop).toHaveBeenCalledTimes(1);
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "next prompt" } });
    expect(screen.getByTestId("v4-composer-send").hasAttribute("disabled")).toBe(false);
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "" } });
    expect(screen.getByRole("button", { name: "Stop" })).toBeTruthy();
    view.rerender(
      <ConversationComposer {...props} inputActivityRevision={11} runControlRevision={2} />,
    );
    expect(screen.queryByTestId("v4-stop")).toBeNull();
    expect(screen.getByTestId("v4-composer-send")).toBeTruthy();
  },
);

it("keeps the edited input across an assistant streaming snapshot replacement", async () => {
  const assistantRow = {
    kind: "assistantText" as const,
    rowId: 1,
    entityId: "assistant:1",
    turnId: "turn:1",
    createdAt: 1,
    createdAtSeq: 1,
    text: "partial",
    state: "streaming" as const,
  };
  const initial: ConversationSnapshot = {
    ...snapshot,
    rows: { window: [assistantRow], totalCount: 1, firstRowId: 1 },
  };
  const streamed: ConversationSnapshot = {
    ...initial,
    seq: 2,
    revision: 2,
    rows: {
      ...initial.rows,
      window: [{ ...assistantRow, text: "partial response" }],
    },
  };
  const props = {
    snapshot: initial,
    sessionId: "child",
    workspacePath: "/streaming-input",
    composerDraft: { text: "", updatedAt: 1 },
    updateComposerContent: vi.fn(),
    replaceComposerDraft: vi.fn(),
    onSendText: vi.fn(async () => "sent" as const),
    onStop: vi.fn(),
    onSelectModel: vi.fn(),
    onSelectThought: vi.fn(),
    onSwitchMode: vi.fn(),
    attachmentPut: vi.fn(),
    autoFocusEnabled: false,
  };
  const view = render(<ConversationComposer {...props} />, { wrapper });
  const editor = await waitFor(() => screen.getByRole<HTMLTextAreaElement>("textbox"));
  fireEvent.change(editor, { target: { value: "keep this draft" } });
  view.rerender(<ConversationComposer {...props} snapshot={streamed} />);
  expect(screen.getByRole<HTMLTextAreaElement>("textbox").value).toBe("keep this draft");
});

it("shows the first draft message before the session has even been created", async () => {
  const gate = Promise.withResolvers<ConversationComposerSendResult>();
  const send = vi.fn(() => gate.promise);
  render(
    <ConversationComposer
      snapshot={null}
      draftMode
      contextHeader={<button>Draft workspace</button>}
      workspacePath="/first-send"
      composerDraft={{ text: "first input", updatedAt: 1 }}
      updateComposerContent={vi.fn()}
      replaceComposerDraft={vi.fn()}
      onSendText={send}
      onStop={vi.fn()}
      onSelectModel={vi.fn()}
      onSelectThought={vi.fn()}
      onSwitchMode={vi.fn()}
      attachmentPut={vi.fn()}
    />,
    { wrapper },
  );
  await waitFor(() => expect(editorValue()).toBe("first input"));
  const editor = screen.getByRole<HTMLTextAreaElement>("textbox");
  const draftHint = editor.placeholder;
  expect(screen.getByRole("button", { name: "Draft workspace" })).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Invoke editor submit" }));
  expect(screen.queryByRole("button", { name: "Draft workspace" })).toBeNull();
  expect(editor.placeholder).toBe("Keep typing to queue follow-up changes");
  expect(document.querySelector("[data-local-user-input]")?.textContent).toBe("first input");
  expect(screen.getByText("Working").closest("[data-conversation-work-divider]")).not.toBeNull();
  expect(screen.getByTestId("v4-stop").getAttribute("aria-busy")).toBe("true");
  await waitFor(() => expect(editorValue()).toBe(""));
  await act(async () => gate.reject(new Error("not admitted")));
  expect(document.querySelector("[data-local-user-input]")).toBeNull();
  expect(screen.queryByText("Working")).toBeNull();
  expect(screen.getByRole("button", { name: "Draft workspace" })).toBeTruthy();
  expect(editor.placeholder).toBe(draftHint);
  expect(editorValue()).toBe("first input");
});

it("keeps first input in place across its draft promotion until the user row is visible", async () => {
  const gate = Promise.withResolvers<ConversationComposerSendResult>();
  const text = "x".repeat(540);
  const props = {
    workspacePath: "/promote",
    composerDraft: { text, updatedAt: 1 },
    updateComposerContent: vi.fn(),
    replaceComposerDraft: vi.fn(),
    onSendText: () => gate.promise,
    onStop: vi.fn(),
    onSelectModel: vi.fn(),
    onSelectThought: vi.fn(),
    onSwitchMode: vi.fn(),
    attachmentPut: vi.fn(),
  };
  const view = render(<ConversationComposer {...props} snapshot={null} draftMode />, { wrapper });
  await waitFor(() => expect(editorValue()).toBe(text));
  fireEvent.click(screen.getByTestId("v4-composer-send"));
  const bubble = document.querySelector("[data-local-user-input] [data-v4-user-input-bubble]");
  expect(bubble?.textContent).toBe(text);
  await act(async () => gate.resolve("started"));
  view.rerender(
    <ConversationComposer {...props} sessionId="child" snapshot={null} promotedDraftSession />,
  );
  expect(document.querySelector("[data-v4-user-input-bubble]")).toBe(bubble);
  view.rerender(
    <ConversationComposer
      {...props}
      sessionId="child"
      promotedDraftSession
      snapshot={{
        ...snapshot,
        rows: {
          window: [
            {
              kind: "userInput",
              rowId: 1,
              turnId: "t",
              createdAt: 1,
              createdAtSeq: 1,
              origin: "realUser",
              text,
            },
          ],
          totalCount: 1,
          firstRowId: 1,
        },
      }}
    />,
  );
  expect(document.querySelector("[data-local-user-input]")).toBeNull();
  expect(document.querySelector('[data-echoed-work-turn="t"]')).not.toBeNull();
  expect(screen.getByTestId("v4-stop").hasAttribute("disabled")).toBe(true);
  expect(screen.getByRole<HTMLTextAreaElement>("textbox").placeholder).toBe(
    "Keep typing to queue follow-up changes",
  );
});

it("drops a removed image from the autosaved draft", async () => {
  const owner = renderWithDraftOwner(
    "/project-removed-attachment",
    vi.fn(async () => "sent" as const),
  );
  await waitFor(() => expect(pastedChips()).toBe(1));
  // 与 chip 的移除按钮相同的效果：附件从输入框的附件 store 里消失。
  act(() => {
    for (const scopeKey of Object.keys(useComposerAttachmentUploadStore.getState().scopes)) {
      updateComposerAttachmentScope(scopeKey, (items) =>
        items.filter((item) => item.attachmentRef?.ref !== pasted.ref),
      );
    }
  });
  // 不再打字：移除本身就要落盘，否则切走再切回会把删掉的图片恢复出来。
  await waitFor(() => expect(owner.draft?.attachments).toBeUndefined(), { timeout: 2_000 });
  expect(owner.draft?.text).toBe("describe it");
  expect(pastedChips()).toBe(0);
});

it("makes the locked composer visibly read-only and blocks even a stale editor submit", async () => {
  const onSendText = vi.fn(async () => "sent" as const);
  const locked: ConversationSnapshot = {
    ...snapshot,
    control: { ...snapshot.control, readOnly: { reason: "locked" } },
    inputRouting: { mode: "reject", reasonCode: "guard.sessionLocked" },
  };
  render(
    <ConversationComposer
      snapshot={locked}
      sessionId="child"
      workspacePath="/project"
      composerDraft={{ text: "unsent draft", updatedAt: 1 }}
      updateComposerContent={vi.fn()}
      replaceComposerDraft={vi.fn()}
      attachmentPut={vi.fn()}
      onSendText={onSendText}
      onStop={vi.fn()}
      onSelectModel={vi.fn()}
      onSelectThought={vi.fn()}
      onSwitchMode={vi.fn()}
      autoFocusEnabled={false}
    />,
    { wrapper },
  );
  await waitFor(() =>
    expect((screen.getByRole("textbox", { name: "Editor" }) as HTMLTextAreaElement).value).toBe(
      "unsent draft",
    ),
  );
  expect(screen.getByRole("textbox").hasAttribute("disabled")).toBe(true);
  expect(
    screen.getByPlaceholderText("Read-only: release this task's lock in nek, then retry."),
  ).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Invoke editor submit" }));
  await new Promise((resolve) => setTimeout(resolve, 10));
  expect(onSendText).not.toHaveBeenCalled();
});

/** 压缩中的投影：inputRouting=enqueue(compactingAcceptsFutureInput)，compress 正在跑。 */
const compactingSnapshot: ConversationSnapshot = {
  ...snapshot,
  control: {
    ...snapshot.control,
    phase: "running",
    canStop: true,
    stopState: "stoppable",
    stopTargetKind: "compact",
    activeWorks: [{ kind: "compact", startedAt: 1 }],
  },
  availability: {
    ...snapshot.availability,
    compact: { allowed: false, reasonCode: "compactOperationLock" },
    sendQueuedNow: { allowed: false, reasonCode: "compactOperationLock" },
  },
  inputRouting: { mode: "enqueue", reasonCode: NEK_COMPACTING_INPUT_REASON },
};

function editorValue(): string {
  return (screen.getByRole("textbox", { name: "Editor" }) as HTMLTextAreaElement).value;
}

it("压缩中提交：等待提示可见、不是错误，ACK 之前不 adopt 附件也不清输入", async () => {
  const gate = Promise.withResolvers<ConversationComposerSendResult>();
  const onSendText = vi.fn(
    async (_text: string, _options?: { attachments?: AttachmentRef[] }) => await gate.promise,
  );
  renderWithDraftOwner("/project-compaction-pending", onSendText, compactingSnapshot);
  await waitFor(() => expect(pastedChips()).toBe(1));
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Invoke editor submit" }));
  });
  await waitFor(() => expect(onSendText).toHaveBeenCalledTimes(1));
  expect(onSendText.mock.calls[0]?.[1]).toMatchObject({ attachments: [pasted] });

  // 等待压缩收口：提示可见、发送键说的是"压缩完成后发送"，不是错误态。
  expect(screen.getByTestId("v4-composer-compaction-send-pending")).toBeTruthy();
  expect(document.querySelector("[data-local-working]")).toBeNull();
  // 投影仍是"压缩中接受未来输入"：文案由 compactionSendState 单测覆盖，这里只认渲染出的等待态。
  expect(screen.queryByRole("alert")).toBeNull();
  // 正文还在输入框里，附件既没 adopt 也没清理（真实 ACK 才是移交边界）。
  expect(editorValue()).toBe("describe it");
  expect(pastedChips()).toBe(1);
  // 等待期间不能重复提交。
  fireEvent.click(screen.getByRole("button", { name: "Invoke editor submit" }));
  await new Promise((resolve) => setTimeout(resolve, 10));
  expect(onSendText).toHaveBeenCalledTimes(1);

  await act(async () => {
    gate.resolve("sent");
  });
  await waitFor(() => expect(pastedChips()).toBe(0));
  expect(editorValue()).toBe("");
  expect(screen.queryByTestId("v4-composer-compaction-send-pending")).toBeNull();
});

it("压缩中提交被撤回（按 name 的取消）：草稿与附件回原样，不出现发送失败", async () => {
  const gate = Promise.withResolvers<ConversationComposerSendResult>();
  const onSendText = vi.fn(
    async (_text: string, _options?: { attachments?: AttachmentRef[] }) => await gate.promise,
  );
  const owner = renderWithDraftOwner(
    "/project-compaction-cancelled",
    onSendText,
    compactingSnapshot,
  );
  await waitFor(() => expect(pastedChips()).toBe(1));
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Invoke editor submit" }));
  });
  await waitFor(() => expect(onSendText).toHaveBeenCalledTimes(1));
  await act(async () => {
    const error = new Error("压缩已取消，消息没有发送；草稿已保留，可重试");
    error.name = "NekPendingInputCancelledError";
    gate.reject(error);
  });
  // 草稿整体回到提交前的样子（正文 + 附件），没有 adopt、没有红色错误。
  await waitFor(() => expect(owner.draft?.text).toBe("describe it"));
  expect(owner.draft?.attachments).toEqual([pasted]);
  expect(editorValue()).toBe("describe it");
  expect(pastedChips()).toBe(1);
  expect(screen.queryByRole("alert")).toBeNull();
  expect(screen.queryByTestId("v4-composer-compaction-send-pending")).toBeNull();
  expect(onSendText).toHaveBeenCalledTimes(1);
});
