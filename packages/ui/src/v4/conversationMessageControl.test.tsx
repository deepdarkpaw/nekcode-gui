// @vitest-environment happy-dom
/** 停止单条命令、取回排队消息、编辑已发送消息的界面行为。 */
import { act, cleanup, fireEvent, render, renderHook, screen } from "@testing-library/react";
import type { PropsWithChildren } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type {
  CommandAck,
  ConversationRow,
  ConversationSnapshot,
  QueueItem,
  ToolCallRow,
  UserInputRow,
} from "@zcode/shared/zcode-protocol-v4";
import { TooltipProvider } from "@/components/ui/tooltip.js";
import { ZCodeIntlProvider } from "@/i18n/IntlProvider.js";
import { DEFAULT_CODE_PREVIEW_SETTINGS } from "@/lib/codePreviewSettings.js";
import { useFoldStore } from "@/lib/foldState.js";
import { StopToolCallProvider } from "@/ToolCallBlocks/StopCommandButton.js";
import { ConversationPendingGuideList } from "./ConversationPendingGuideList.js";
import { ConversationTurnGroup } from "./ConversationTurnGroup.js";
import { buildConversationTurnRenderUnits } from "./conversationTurnRenderUnits.js";
import { useConversationEdit } from "./useConversationEdit.js";

const context = {
  workspacePath: "/project",
  theme: "light" as const,
  codePreviewSettings: DEFAULT_CODE_PREVIEW_SETTINGS,
  toolGroupingTerminalEnabled: true,
};
const base = (rowId: number) => ({
  rowId,
  turnId: "turn",
  productTurnId: "turn",
  entityId: `row:${rowId}`,
  createdAt: rowId,
  createdAtSeq: rowId,
});
function command(rowId: number, status: ToolCallRow["status"]): ToolCallRow {
  return {
    ...base(rowId),
    kind: "toolCall",
    toolCallId: `call-${rowId}`,
    toolName: "bash",
    status,
    inputText: "",
    input: { command: `sleep ${rowId}` },
    startedAt: rowId,
  };
}
const user: UserInputRow = {
  ...base(1),
  kind: "userInput",
  text: "original",
  origin: "realUser",
  entityId: "entry:u1:user",
  actions: { canFork: true, canEdit: true },
};
function wrapper({ children }: PropsWithChildren) {
  return (
    <ZCodeIntlProvider initialLocale="en-US">
      <TooltipProvider>{children}</TooltipProvider>
    </ZCodeIntlProvider>
  );
}
function renderTurn(rows: ConversationRow[], stop?: (id: string) => Promise<void>) {
  const unit = buildConversationTurnRenderUnits(rows, { sessionPhase: "running" })[0]!;
  return render(
    <StopToolCallProvider value={stop}>
      <ConversationTurnGroup unit={unit} context={context} />
    </StopToolCallProvider>,
    { wrapper },
  );
}
const stopButtons = () => screen.queryAllByTestId(/^tool-call-stop-/u);

afterEach(() => {
  cleanup();
  useFoldStore.getState().reset();
});

describe("stopping one command", () => {
  it("offers one stop button on the collapsed row and in the open command box", async () => {
    const stop = vi.fn(async () => {});
    renderTurn([user, command(2, "running")], stop);
    expect(stopButtons()).toHaveLength(1);
    await act(async () => fireEvent.click(stopButtons()[0]!));
    expect(stop).toHaveBeenCalledWith("call-2");

    act(() => useFoldStore.getState().toggleGroup("toolOutput"));
    expect(stopButtons()).toHaveLength(1);
    expect(stopButtons()[0]!.textContent).toContain("Stop");
  });

  it("stops the running command of a collapsed group, not a finished one", async () => {
    const stop = vi.fn(async () => {});
    renderTurn([user, command(2, "success"), command(3, "running")], stop);
    expect(stopButtons()).toHaveLength(1);
    await act(async () => fireEvent.click(stopButtons()[0]!));
    expect(stop).toHaveBeenCalledWith("call-3");
  });

  it("shows nothing before the command starts, after it ends, or without support", () => {
    for (const status of ["inputStreaming", "success", "cancelled"] as const) {
      renderTurn([user, command(2, status)], async () => {});
      expect(stopButtons(), status).toHaveLength(0);
      cleanup();
    }
    renderTurn([user, command(2, "running")]);
    expect(stopButtons()).toHaveLength(0);
  });
});

it("takes one queued message back by its own identity, without waiting for hover", () => {
  const item = (id: string): QueueItem => ({
    sourceCommandId: id,
    queueItemId: id,
    clientId: "nek",
    kind: "sendText",
    text: "same",
    attachments: [],
    delivery: { requested: "guide", admitted: "guide" },
    order: { admissionSeq: id === "a" ? 0 : 1 },
    steer: { state: "steering" },
    dispatch: { state: "queued" },
    admittedAt: 1,
  });
  const items = [item("a"), item("b")];
  const onTakeBack = vi.fn();
  const view = render(
    <ConversationPendingGuideList
      context={context}
      items={items}
      turnId="turn"
      onTakeBack={onTakeBack}
    />,
    { wrapper },
  );
  const buttons = screen.getAllByRole("button", { name: "Take back to composer" });
  expect(buttons).toHaveLength(2);
  expect(buttons[1]!.closest(".opacity-0")).toBeNull();
  fireEvent.click(buttons[1]!);
  expect(onTakeBack).toHaveBeenCalledWith("b");
  view.rerender(<ConversationPendingGuideList context={context} items={items} turnId="turn" />);
  expect(screen.queryByRole("button", { name: "Take back to composer" })).toBeNull();
});

describe("editing a sent message", () => {
  const target = { rowId: 1, entityId: "entry:u1:user" };
  const submission = {
    modelSelection: { providerId: "p", modelId: "m", options: { reasoningLevel: "high" } },
    mode: "agent" as const,
    planEnabled: false,
  };
  function setup(reply: () => Promise<CommandAck>) {
    const snapshot = { sessionId: "s", revision: 4, logEpoch: "e1" } as ConversationSnapshot;
    const calls = {
      dispatch: vi.fn(reply),
      onResent: vi.fn(),
      onNotSent: vi.fn(),
      onError: vi.fn(),
    };
    const { result } = renderHook(
      () =>
        useConversationEdit({
          sessionId: "s",
          snapshotRef: { current: snapshot },
          readSubmission: () => submission,
          ...calls,
        }),
      { wrapper },
    );
    return { ...calls, edit: result };
  }
  const ack = (patch: Partial<CommandAck>): CommandAck => ({
    commandId: "c",
    status: "accepted",
    revisionAtDecision: 4,
    ...patch,
  });

  it("is offered on persisted user rows only", () => {
    const unit = buildConversationTurnRenderUnits([user], { sessionPhase: "completedSuccess" })[0]!;
    render(<ConversationTurnGroup unit={unit} context={context} onEdit={vi.fn()} />, { wrapper });
    expect(screen.getByRole("button", { name: "Edit" })).toBeTruthy();
    cleanup();
    const live = { ...user, entityId: "msg:1:user", actions: undefined };
    const pending = buildConversationTurnRenderUnits([live], { sessionPhase: "running" })[0]!;
    render(<ConversationTurnGroup unit={pending} context={context} onEdit={vi.fn()} />, {
      wrapper,
    });
    expect(screen.queryByRole("button", { name: "Edit" })).toBeNull();
  });

  it("resends with the composer's model and an explicit attachment list", async () => {
    const h = setup(async () =>
      ack({ result: { type: "editUserQuery", disposition: "rewind", sessionId: "s" } }),
    );
    await act(async () => void (await h.edit.current(target, "changed")));
    expect(h.dispatch).toHaveBeenCalledWith(
      "editUserQuery",
      { target, newText: "changed", workspaceMode: "preserve", attachments: [], ...submission },
      "s",
      4,
      "e1",
    );
    expect(h.onResent).toHaveBeenCalledOnce();
    expect(h.onNotSent).not.toHaveBeenCalled();
  });

  it("keeps the inline editor open and says why when nothing was changed", async () => {
    const h = setup(async () => ack({ status: "rejected", reasonCode: "guard.editWhileQueued" }));
    let result: unknown;
    await act(async () => void (result = await h.edit.current(target, "changed")));
    expect(result).toBe(false);
    expect(h.onError).toHaveBeenCalledWith(
      expect.objectContaining({ message: expect.stringContaining("still queued") }),
    );
    expect(h.onResent).not.toHaveBeenCalled();
    expect(h.onNotSent).not.toHaveBeenCalled();
  });

  it("returns the text to the composer when the conversation moved back but sending failed", async () => {
    const h = setup(async () =>
      ack({
        message: "no API key",
        result: {
          type: "editUserQuery",
          disposition: "rewind",
          sessionId: "s",
          reasonCode: "fault.editNotSent",
        },
      }),
    );
    const image = { ref: "/tmp/a.png", fileName: "a.png", mime: "image/png", bytes: 1 };
    await act(async () => void (await h.edit.current(target, "changed", [image])));
    expect(h.onNotSent).toHaveBeenCalledWith("changed", [image]);
    expect(h.onError).toHaveBeenCalledWith(expect.objectContaining({ detail: "no API key" }));
  });
});
