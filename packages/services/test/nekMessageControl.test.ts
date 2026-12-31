/** 停止单条命令、撤回单条排队消息、编辑重发的服务层约束；真实 nek 的链路见 nekMessageControlE2E。 */
import assert from "node:assert/strict";
import test from "node:test";
import type { NekGuiInfo, NekRpcCommand } from "@zcode/shared/nek-protocol";
import type { QueueItem } from "@zcode/shared/zcode-protocol-v4";
import { buildQueueItems } from "../src/nek-agent/projection/nekProjectionSnapshot.js";
import { NekQueueImages } from "../src/nek-agent/projection/nekQueueImages.js";
import { mergeToolResultRow } from "../src/nek-agent/projection/nekToolResultRow.js";
import { command, harness, params, target } from "./nekSessionHarness.js";

const image = { type: "image" as const, mimeType: "image/png", data: "YWJj" };

function queue(images: NekQueueImages, previous: QueueItem[], ...texts: string[]): QueueItem[] {
  return images.reconcile(previous, buildQueueItems(texts, [], 1));
}

test("withdrawing the middle of identical messages keeps the others' identity and images", () => {
  const images = new NekQueueImages();
  let items: QueueItem[] = [];
  for (const count of [1, 2, 3]) {
    images.stage("same", "guide", count === 2 ? [] : [image]);
    items = queue(images, items, ...Array.from({ length: count }, () => "same"));
  }
  const [first, second, third] = items;
  assert.equal(new Set(items.map((item) => item.queueItemId)).size, 3);

  images.expectWithdrawal(second!.queueItemId);
  // 登记之后、撤回生效之前的更新不能提前丢掉条目。
  items = queue(images, items, "same", "same", "same");
  assert.equal(items[1]!.queueItemId, second!.queueItemId);
  items = queue(images, items, "same", "same");
  assert.deepEqual(
    items.map((item) => item.queueItemId),
    [first!.queueItemId, third!.queueItemId],
  );
  assert.deepEqual(images.read(first!.attachments[0]!.ref), image);
  assert.deepEqual(images.read(third!.attachments[0]!.ref), image);

  // 没有登记时仍按队首消费。
  items = queue(images, items, "same");
  assert.equal(items[0]!.queueItemId, third!.queueItemId);
  assert.throws(() => images.read(first!.attachments[0]!.ref), /失效/u);
});

test("a call stopped by the user is shown as stopped, without the note written for the model", () => {
  const identity = { rowId: 1, turnId: "t", entityId: "tool:c", createdAt: 1 };
  const result = (details: unknown) => ({
    content: [
      { type: "text", text: "partial" },
      { type: "text", text: "The user stopped this tool call." },
    ],
    details,
  });
  const base = { toolCallId: "c", toolName: "bash", isError: true, endedAt: 2 };
  const stopped = mergeToolResultRow(identity, undefined, {
    ...base,
    result: result({ stopped: true }),
  });
  assert.equal(stopped.status, "cancelled");
  assert.equal(stopped.output?.text, "partial");
  assert.equal(stopped.error, undefined);
  const failed = mergeToolResultRow(identity, undefined, { ...base, result: result({}) });
  assert.equal(failed.status, "error");
});

function messageControl(
  capabilities: NekGuiInfo["capabilities"],
  reply: (command: NekRpcCommand) => unknown = () => undefined,
) {
  const h = harness({ historyOverride: reply });
  return {
    h,
    async open() {
      await h.adapter.subscribeConversationV4(params);
      await h.adapter.sendNekConversationCommandV4({ target, envelope: command });
      const session = h.sessions[0]!;
      session.process.guiInfo = {
        ...session.process.guiInfo,
        capabilities: { ...session.process.guiInfo.capabilities, ...capabilities },
      };
      return session;
    },
    async send(type: string, payload: Record<string, unknown>) {
      const snapshot = await h.adapter.readNekSession(params);
      return await h.adapter.sendNekConversationCommandV4({
        target,
        envelope: {
          ...command,
          commandId: type,
          type,
          baseRevision: snapshot.revision,
          baseLogEpoch: snapshot.logEpoch,
          payload,
        },
      });
    },
  };
}

test("an older nek hides both actions and refuses them with an update hint", async () => {
  const { h, open, send } = messageControl({});
  try {
    await open();
    const { availability } = await h.adapter.readNekSession(params);
    assert.equal(availability.queueEdit.allowed, false);
    assert.equal(availability.stopToolCall?.allowed, false);
    await assert.rejects(send("stopToolCall", { toolCallId: "c" }), /更新 nek/u);
  } finally {
    await h.adapter.dispose();
  }
});

test("a command that already ended is a no-op, not a failure", async () => {
  const { h, open, send } = messageControl({ abortToolCall: 1 }, (item) =>
    item.type === "abort_tool_call" ? { aborted: item.toolCallId === "running" } : undefined,
  );
  try {
    await open();
    assert.equal((await send("stopToolCall", { toolCallId: "running" })).status, "accepted");
    const late = await send("stopToolCall", { toolCallId: "ended" });
    assert.deepEqual([late.status, late.reasonCode], ["noop", "guard.toolCallNotRunning"]);
  } finally {
    await h.adapter.dispose();
  }
});

test("an edit whose resend fails reports it instead of losing the text", async () => {
  let prompts = 0;
  const { h, open, send } = messageControl({}, (item) => {
    if (item.type === "navigate_tree") return { cancelled: false };
    if (item.type === "prompt" && ++prompts === 2) throw new Error("no API key");
    return undefined;
  });
  try {
    const session = await open();
    const { rows } = await h.adapter.readNekSession(params);
    const row = rows.window.find((item) => item.kind === "userInput" && item.actions?.canEdit);
    assert.ok(row);
    const edit = { target: { rowId: row.rowId, entityId: row.entityId }, newText: "changed" };

    const rewind = await send("editUserQuery", { ...edit, workspaceMode: "rewind" });
    assert.deepEqual(
      [rewind.status, rewind.reasonCode],
      ["rejected", "guard.fileRewindUnavailable"],
    );
    assert.ok(!session.commands.some((item) => item.type === "navigate_tree"));

    const ack = await send("editUserQuery", edit);
    assert.equal(ack.status, "accepted");
    assert.match(ack.message ?? "", /no API key/u);
    assert.ok(ack.result?.type === "editUserQuery");
    assert.equal(ack.result.reasonCode, "fault.editNotSent");
    // 运行中编辑：先停下当前回合，再回退，最后才发新内容。
    const order = session.commands
      .map((item) => item.type)
      .filter((type) => ["prompt", "abort", "navigate_tree"].includes(type));
    assert.deepEqual(order, ["prompt", "abort", "navigate_tree", "prompt"]);
  } finally {
    await h.adapter.dispose();
  }
});
