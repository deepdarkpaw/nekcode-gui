/**
 * 压缩期间的 GUI 输入接纳：消息不能先发给 CLI 再显示 compaction error。
 *
 * CLI 的 `prompt` / `steer` / `follow_up` 在压缩中都会被拒绝或打乱压缩，因此 GUI 自己
 * 暂存待发送输入，压缩收口后才走正常发送入口；配置预提交（set_model 等）同样不能
 * 落在压缩期间。
 */
import assert from "node:assert/strict";
import test from "node:test";
import { command, harness, params, target } from "./nekSessionHarness.js";

const tick = () => new Promise((resolve) => setTimeout(resolve, 20));

const compactionEnd = {
  type: "compaction_end" as const,
  reason: "manual" as const,
  aborted: false,
  willRetry: false,
  result: { tokensBefore: 100 },
};

const sendTypes = new Set(["prompt", "steer", "follow_up"]);

function sentTypes(commands: readonly { type: string }[]): string[] {
  return commands.map((item) => item.type).filter((type) => sendTypes.has(type));
}

test("压缩期间 sendText 一条命令都不发，收口后按序提交一次", async () => {
  const h = harness();
  try {
    await h.adapter.subscribeConversationV4(params);
    const session = h.sessions[0]!;
    session.emit({ type: "compaction_start", reason: "manual" });

    let settled = false;
    const ack = h.adapter
      .sendNekConversationCommandV4({
        target,
        envelope: {
          ...command,
          commandId: "queued-while-compacting",
          payload: {
            text: "压缩之后再说",
            modelSelection: { providerId: "acme", modelId: "acme-1" },
            requestedDelivery: "queue",
          },
        },
      })
      .finally(() => {
        settled = true;
      });

    await tick();
    assert.equal(settled, false);
    // 压缩中不触达 CLI：既不发送，也不预提交模型选择。
    assert.deepEqual(sentTypes(session.commands), []);
    assert.equal(
      session.commands.some((item) => item.type === "set_model"),
      false,
    );

    session.emit(compactionEnd);
    const result = await ack;
    assert.equal(result.status, "accepted");
    assert.deepEqual(sentTypes(session.commands), ["prompt"]);
    assert.deepEqual(
      session.commands.map((item) => item.type).filter((type) => type === "set_model"),
      ["set_model"],
    );
    // 预提交必须早于真正的发送：模型写入属于这次提交，而不是压缩期间。
    const types = session.commands.map((item) => item.type);
    assert.ok(types.indexOf("set_model") < types.indexOf("prompt"));
    const prompt = session.commands.find((item) => item.type === "prompt");
    assert.equal(prompt?.type === "prompt" && prompt.message, "压缩之后再说");
  } finally {
    await h.adapter.dispose();
  }
});

for (const delivery of ["guide", "queue"] as const) {
  test(`CI-6: overflow compaction end releases ${delivery} before the resumed run settles`, async () => {
    const h = harness();
    try {
      await h.adapter.subscribeConversationV4(params);
      const session = h.sessions[0]!;
      session.emit({ type: "agent_start" });
      session.emit({ type: "compaction_start", reason: "overflow" });
      const send = (text: string) =>
        h.adapter.sendNekConversationCommandV4({
          target,
          envelope: {
            ...command,
            commandId: text,
            payload: {
              text,
              requestedDelivery: delivery,
              modelSelection: {
                providerId: "acme",
                modelId: "acme-1",
                options: { reasoningLevel: "high" },
              },
              planEnabled: false,
            },
          },
        });
      const deferred = send("during-compaction");
      void deferred.catch(() => undefined);
      await tick();
      assert.deepEqual(sentTypes(session.commands), []);
      assert.equal(
        session.commands.some((item) => item.type === "set_model"),
        false,
      );

      session.emit({ ...compactionEnd, reason: "overflow", willRetry: true });
      session.emit({ type: "agent_start" });
      await tick();
      const expected = delivery === "guide" ? "steer" : "follow_up";
      // No agent_settled: compaction has ended even though the original model request is still running.
      assert.deepEqual(sentTypes(session.commands), [expected]);
      assert.equal((await deferred).status, "accepted");
      assert.equal((await send("during-resumed-thinking")).status, "accepted");
      assert.deepEqual(sentTypes(session.commands), [expected, expected]);
      assert.deepEqual(
        session.commands.flatMap((item) => ("message" in item ? [item.message] : [])),
        ["during-compaction", "during-resumed-thinking"],
      );
      const snapshot = await h.adapter.readNekSession(params);
      assert.equal(snapshot.inputRouting.reasonCode, undefined);
      assert.equal(snapshot.control.phase, "running");
      assert.equal(
        snapshot.control.activeWorks.some((work) => work.kind === "compact"),
        false,
      );
    } finally {
      await h.adapter.dispose();
    }
  });
}

test("压缩中连发两条：顺序不变、各提交一次", async () => {
  const h = harness();
  try {
    await h.adapter.subscribeConversationV4(params);
    const session = h.sessions[0]!;
    session.emit({ type: "compaction_start", reason: "manual" });
    const first = h.adapter.sendNekConversationCommandV4({
      target,
      envelope: { ...command, commandId: "a", payload: { text: "第一条" } },
    });
    const second = h.adapter.sendNekConversationCommandV4({
      target,
      envelope: { ...command, commandId: "b", payload: { text: "第二条" } },
    });
    await tick();
    assert.deepEqual(sentTypes(session.commands), []);

    session.emit(compactionEnd);
    const [ackA, ackB] = await Promise.all([first, second]);
    assert.equal(ackA.status, "accepted");
    assert.equal(ackB.status, "accepted");
    const messages = session.commands
      .map((item) => ("message" in item ? item.message : undefined))
      .filter((message) => message === "第一条" || message === "第二条");
    assert.deepEqual(messages, ["第一条", "第二条"]);
    // 第一条收口后起新一轮；第二条按默认 Enter 语义（guide → steer）插入这一轮，与 CLI 一致。
    assert.deepEqual(sentTypes(session.commands), ["prompt", "steer"]);
  } finally {
    await h.adapter.dispose();
  }
});

test("a failed stream cancels waiting V4 drafts and blocks startNow before any model write or abort", async () => {
  const h = harness();
  try {
    const { ack } = await h.adapter.subscribeConversationV4(params);
    const session = h.sessions[0]!;
    const submit = (commandId: string) =>
      h.adapter.sendNekConversationCommandV4({
        target,
        envelope: {
          ...command,
          commandId,
          payload: {
            text: "unsent",
            requestedDelivery: "startNow",
            modelSelection: { providerId: "acme", modelId: "acme-1" },
          },
        },
      });
    session.emit({ type: "agent_start" });
    session.emit({ type: "compaction_start", reason: "manual" });
    const cancelled = assert.rejects(submit("draft"), { name: "NekPendingInputCancelledError" });
    await tick();
    const update = { type: "queue_update", steering: ["x".repeat(600000)], followUp: [] };
    for (let i = 0; i < 6; i++) session.emit(update);
    session.emit({ ...compactionEnd, aborted: true });
    await cancelled;
    await assert.rejects(submit("replace"), /history is unavailable/);
    session.emit({ type: "agent_settled", outcome: "aborted" });
    await h.adapter.resyncConversationV4({ ...params, subscriptionId: ack.subscriptionId });
    assert.deepEqual(sentTypes(session.commands), []);
    assert.ok(!session.commands.some((c) => c.type === "abort" || c.type === "set_model"));
    assert.equal((await submit("user-retry")).status, "accepted");
  } finally {
    await h.adapter.dispose();
  }
});

test("压缩被取消时 ACK 失败而不是假装接纳", async () => {
  const h = harness();
  try {
    await h.adapter.subscribeConversationV4(params);
    const session = h.sessions[0]!;
    session.emit({ type: "compaction_start", reason: "manual" });
    const ack = h.adapter.sendNekConversationCommandV4({
      target,
      envelope: { ...command, commandId: "cancel-me", payload: { text: "不会被发送" } },
    });
    await tick();
    session.emit({ ...compactionEnd, aborted: true });
    await assert.rejects(ack, (error: Error) => error.name === "NekPendingInputCancelledError");
    assert.deepEqual(sentTypes(session.commands), []);
  } finally {
    await h.adapter.dispose();
  }
});
