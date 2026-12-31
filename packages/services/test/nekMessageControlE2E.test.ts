/** 真实 nek 源码 + 本地 SSE mock：停止单条命令、撤回单条排队消息、编辑已发送的消息。 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createServer, type Server } from "node:http";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import test from "node:test";
import type { NekGuiInfo } from "@zcode/shared/nek-protocol";
import type {
  CommandAck,
  ConversationRow,
  ConversationSnapshot,
} from "@zcode/shared/zcode-protocol-v4";
import { createNekAgentServiceAdapter } from "../src/nek-agent/adapter/index.js";

const worktree = process.env.NEK_RPC_WORKTREE;
const enabled = process.env.NEK_E2E === "1" && Boolean(worktree);
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==",
  "base64",
);

interface ModelMessage {
  role: string;
  content: unknown;
}
type ModelRequest = ModelMessage[];

function contentText(content: unknown): string {
  if (typeof content === "string") return content;
  return Array.isArray(content) ? content.map((block) => block?.text ?? "").join("\n") : "";
}

/** 只取对话部分；system 提示词与 nek 注入的项目说明与测试无关。 */
function conversation(request: ModelRequest): string[] {
  return request
    .filter((message) => message.role !== "system" && message.role !== "developer")
    .map((message) => `${message.role}:${contentText(message.content)}`)
    .filter((line) => !line.startsWith("user:<project_instructions>"));
}

/** 用户正文以 `run:` 开头时让模型执行该命令，否则回一句话；工具结果之后总是回一句话。 */
function createMockModel(requests: ModelRequest[]): Server {
  return createServer((request, response) => {
    let body = "";
    request.setEncoding("utf8");
    request.on("data", (chunk) => (body += chunk));
    request.on("end", () => {
      const messages = (JSON.parse(body) as { messages: ModelRequest }).messages;
      requests.push(messages);
      const last = messages.at(-1)!;
      const text = contentText(last.content);
      response.writeHead(200, { "content-type": "text/event-stream", connection: "close" });
      const send = (delta: unknown, finish_reason: string | null = null) =>
        response.write(`data: ${JSON.stringify({ choices: [{ delta, finish_reason }] })}\n\n`);
      if (last.role === "user" && text.startsWith("run:")) {
        const command = text.slice(4);
        const call = { name: "bash", arguments: JSON.stringify({ command }) };
        const id = `call_${requests.length}`;
        send({
          role: "assistant",
          tool_calls: [{ index: 0, id, type: "function", function: call }],
        });
        send({}, "tool_calls");
      } else {
        send({ role: "assistant", content: `reply ${requests.length}` });
        send({}, "stop");
      }
      response.end("data: [DONE]\n\n");
    });
  });
}

async function waitFor(check: () => boolean, label: string, ms = 60_000): Promise<void> {
  const deadline = Date.now() + ms;
  while (!check()) {
    if (Date.now() > deadline) throw new Error(`timed out: ${label}`);
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}

function userTexts(snapshot: ConversationSnapshot): string[] {
  return snapshot.rows.window.flatMap((row) => (row.kind === "userInput" ? [row.text] : []));
}

async function openSession(root: string, port: number) {
  const agentDir = join(root, "agent");
  const project = join(root, "project");
  await mkdir(agentDir);
  await mkdir(project);
  const model = {
    id: "mock-model",
    name: "Local mock",
    reasoning: false,
    input: ["text", "image"],
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    contextWindow: 32768,
    maxTokens: 4096,
  };
  const baseUrl = `http://127.0.0.1:${port}/v1`;
  const mock = { api: "openai-completions", baseUrl, apiKey: "test-key", models: [model] };
  await writeFile(join(agentDir, "models.json"), JSON.stringify({ providers: { mock } }));
  await writeFile(
    join(agentDir, "settings.json"),
    JSON.stringify({
      defaultProvider: "mock",
      defaultModel: "mock-model",
      defaultProjectTrust: "always",
    }),
  );
  process.env.NEK_CODING_AGENT_DIR = agentDir;
  const source = join(worktree!, "packages/coding-agent/src");
  const guiInfo: NekGuiInfo = {
    protocolVersion: 1,
    capabilities: { historyPages: 2, historyStream: 1, abortToolCall: 1, removeQueuedInput: 1 },
    nekVersion: "source",
    piVersion: "source",
    node: { path: process.execPath, version: process.version },
    launch: {
      args: [
        "--import",
        pathToFileURL(join(source, "experimental/source-resolver.ts")).href,
        join(source, "cli.ts"),
      ],
    },
    agentDir,
    sessionDir: join(agentDir, "sessions"),
    platform: process.platform,
    arch: process.arch,
  };
  const open = () =>
    createNekAgentServiceAdapter({
      guiInfo,
      cwd: project,
      attachmentStagingDir: join(root, "staging"),
      askProjectTrust: () => "trust",
    });
  let adapter = open();
  const { sessionId } = await adapter.createNekSession({ workspacePath: project });
  const target = { workspacePath: project, sessionId };
  await adapter.subscribeConversationV4(target);
  let commandId = 0;
  let current = await adapter.readNekSession(target);
  const refresh = async () => (current = await adapter.readNekSession(target));
  return {
    target,
    adapter: () => adapter,
    refresh,
    until: async (check: (snapshot: ConversationSnapshot) => boolean, label: string) => {
      const timer = setInterval(() => void refresh().catch(() => undefined), 25);
      try {
        await waitFor(() => check(current), label);
        return await refresh();
      } finally {
        clearInterval(timer);
      }
    },
    command: async (type: string, payload: Record<string, unknown>): Promise<CommandAck> => {
      const { revision, logEpoch } = await refresh();
      return await adapter.sendNekConversationCommandV4({
        target: { workspacePath: project },
        envelope: {
          commandId: `command-${++commandId}`,
          clientId: "test",
          sessionId,
          type,
          issuedAt: 1,
          baseRevision: revision,
          baseLogEpoch: logEpoch,
          payload,
        },
      });
    },
    reopen: async () => {
      await adapter.dispose();
      adapter = open();
      return await refresh();
    },
    dispose: async () => await adapter.dispose(),
  };
}

const running = (row: ConversationRow) => row.kind === "toolCall" && row.status === "running";
/** 第 n 次模型请求的回复已经落进对话，并且回合结束。 */
const answered = (snapshot: ConversationSnapshot, request: number) =>
  !snapshot.control.canStop &&
  snapshot.rows.window.some(
    (row) => row.kind === "assistantText" && row.text === `reply ${request}`,
  );
/** 输出一行后长时间不结束；停止必须真正结束进程，否则测试等不到回合结束。 */
const LONG_COMMAND = "run:echo started; sleep 120";

test(
  "real nek: stop one command, withdraw one queued message, edit a sent message",
  {
    skip: enabled ? false : "set NEK_E2E=1 and NEK_RPC_WORKTREE for local mock E2E",
    timeout: 240_000,
  },
  async () => {
    const tmp = fileURLToPath(new URL("../../../.tmp/", import.meta.url));
    await mkdir(tmp, { recursive: true });
    const root = await mkdtemp(join(tmp, "nek-message-control-e2e-"));
    const oldAgentDir = process.env.NEK_CODING_AGENT_DIR;
    const requests: ModelRequest[] = [];
    const server = createMockModel(requests);
    let session: Awaited<ReturnType<typeof openSession>> | undefined;
    try {
      await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
      const address = server.address();
      assert.ok(address && typeof address !== "string");
      session = await openSession(root, address.port);
      const { command, until } = session;

      // 1. 停止单条命令：回合继续，模型看到“用户停止”，界面显示为已停止。
      assert.equal((await command("sendText", { text: LONG_COMMAND })).status, "accepted");
      let snapshot = await until(
        ({ rows }) =>
          rows.window.some(
            (row) =>
              row.kind === "toolCall" && running(row) && row.output?.text.includes("started"),
          ),
        "command output",
      );
      assert.deepEqual(snapshot.availability.stopToolCall, { allowed: true });
      const tool = snapshot.rows.window.find(running);
      assert.ok(tool?.kind === "toolCall");

      // 2. 命令运行时排两条消息（第一条带图），只撤回第一条。
      const upload = {
        ...session.target,
        uploadId: "pasted",
        fileName: "pasted.png",
        mime: "image/png",
        totalBytes: PNG.length,
        totalChunks: 1,
        checksum: `sha256:${createHash("sha256").update(PNG).digest("hex")}`,
      };
      const identity = { ...session.target, uploadId: "pasted" };
      const dataBase64 = PNG.toString("base64");
      await session.adapter().attachmentBeginV4(upload);
      await session.adapter().attachmentChunkV4({ ...identity, chunkIndex: 0, dataBase64 });
      const { ref } = await session.adapter().attachmentCommitV4(identity);
      const image = { ref, fileName: "pasted.png", mime: "image/png", bytes: PNG.length };
      await command("sendText", { text: "same", attachments: [image] });
      await command("sendText", { text: "same" });
      snapshot = await until(({ queue }) => queue.items.length === 2, "two queued messages");
      assert.deepEqual(snapshot.availability.queueEdit, { allowed: true });
      const [first, second] = snapshot.queue.items;
      assert.equal(first!.attachments.length, 1);
      const withdrawn = await command("deleteQueueItem", { queueItemId: first!.queueItemId });
      assert.equal(withdrawn.status, "accepted");
      assert.ok(withdrawn.result?.type === "deleteQueueItem");
      const [restored] = withdrawn.result.attachments;
      assert.ok(restored);
      assert.deepEqual(await readFile(restored.ref), PNG);
      snapshot = await until(({ queue }) => queue.items.length === 1, "one queued message");
      assert.equal(snapshot.queue.items[0]!.queueItemId, second!.queueItemId);
      const again = await command("deleteQueueItem", { queueItemId: first!.queueItemId });
      assert.deepEqual([again.status, again.reasonCode], ["stale", "guard.queueItemGone"]);
      const blocked = await command("editUserQuery", {
        target: rowTarget(snapshot, LONG_COMMAND),
        newText: "not yet",
      });
      assert.deepEqual([blocked.status, blocked.reasonCode], ["rejected", "guard.editWhileQueued"]);

      const { toolCallId } = tool;
      assert.equal((await command("stopToolCall", { toolCallId })).status, "accepted");
      snapshot = await until((view) => answered(view, 2), "turn after the stopped command");
      const stopped = snapshot.rows.window.find((row) => row.entityId === tool.entityId);
      assert.ok(stopped?.kind === "toolCall");
      assert.equal(stopped.status, "cancelled");
      assert.match(stopped.output?.text ?? "", /started/u);
      assert.doesNotMatch(stopped.output?.text ?? "", /The user stopped/u);
      const late = await command("stopToolCall", { toolCallId });
      assert.deepEqual([late.status, late.reasonCode], ["noop", "guard.toolCallNotRunning"]);
      const afterStop = conversation(requests[1]!);
      assert.match(afterStop.find((line) => line.startsWith("tool:"))!, /The user stopped/u);
      assert.equal(afterStop.filter((line) => line === "user:same").length, 1);
      const sentImages = requests
        .flat()
        .filter((message) => JSON.stringify(message).includes("image_url"));
      assert.equal(sentImages.length, 0, "the withdrawn image never reaches the model");

      // 撤回的图片可以随编辑后的正文重新发出。
      await command("sendText", { text: "with image", attachments: [restored] });
      snapshot = await until((view) => answered(view, 3), "resent image");
      assert.match(JSON.stringify(requests[2]!.at(-1)), /image_url/u);

      // 3. 编辑最后一条：保留原图，旧消息与旧回复都不再进入上下文。
      const previousEpoch = snapshot.logEpoch;
      const original = snapshot.rows.window.findLast((row) => row.kind === "userInput");
      assert.ok(original?.kind === "userInput" && original.actions?.canEdit === true);
      const edited = await command("editUserQuery", {
        target: { rowId: original.rowId, entityId: original.entityId },
        newText: "edited with image",
        attachments: original.attachments,
      });
      assert.equal(edited.status, "accepted", edited.message ?? edited.reasonCode);
      assert.deepEqual(edited.result, {
        type: "editUserQuery",
        disposition: "rewind",
        sessionId: session.target.sessionId,
      });
      snapshot = await until((view) => answered(view, 4), "edited reply");
      assert.notEqual(snapshot.logEpoch, previousEpoch);
      assert.deepEqual(userTexts(snapshot), [LONG_COMMAND, "same", "edited with image"]);
      assert.match(JSON.stringify(requests[3]!.at(-1)), /image_url/u);
      assert.ok(!conversation(requests[3]!).some((line) => line.includes("reply 3")));

      // 4. 运行中编辑第一条：先停下当前回合，再从头开始。
      await command("sendText", { text: LONG_COMMAND });
      snapshot = await until(({ rows }) => rows.window.some(running), "second command");
      const stale = rowTarget(snapshot, "edited with image");
      const restarted = await command("editUserQuery", {
        target: rowTarget(snapshot, LONG_COMMAND),
        newText: "start over",
        attachments: [],
      });
      assert.equal(restarted.status, "accepted", restarted.message ?? restarted.reasonCode);
      assert.equal(
        restarted.result?.type === "editUserQuery" && restarted.result.reasonCode,
        undefined,
      );
      snapshot = await until((view) => answered(view, 6), "restarted reply");
      assert.deepEqual(userTexts(snapshot), ["start over"]);
      assert.deepEqual(conversation(requests[5]!), ["user:start over"]);
      await assert.rejects(
        command("editUserQuery", { target: stale, newText: "gone" }),
        /not on effective branch/u,
      );

      // 之后仍是同一个可用会话；重开后只剩编辑后的分支。
      await command("sendText", { text: "follow-up" });
      await until((view) => answered(view, 7), "follow-up reply");
      assert.deepEqual(conversation(requests[6]!), [
        "user:start over",
        "assistant:reply 6",
        "user:follow-up",
      ]);
      const reopened = await session.reopen();
      assert.deepEqual(userTexts(reopened), ["start over", "follow-up"]);
    } finally {
      await session?.dispose();
      await new Promise((resolve) => server.close(resolve));
      if (oldAgentDir === undefined) delete process.env.NEK_CODING_AGENT_DIR;
      else process.env.NEK_CODING_AGENT_DIR = oldAgentDir;
      await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    }
  },
);

function rowTarget(snapshot: ConversationSnapshot, text: string) {
  const row = snapshot.rows.window.find((item) => item.kind === "userInput" && item.text === text);
  assert.ok(row?.entityId, `user row: ${text}`);
  return { rowId: row.rowId, entityId: row.entityId };
}
