import assert from "node:assert/strict";
import test from "node:test";
import { LOCAL, modelsPath, modelsText, runtimeHarness } from "./nekModelRuntimeHarness.js";
import { createNekModelFactsSource } from "../src/model-provider/nekModelFacts.js";

const selection = (sessionKey: string, modelId = "old") => ({
  sessionKey,
  provider: "CPA",
  modelId,
});

/** Main writes and each host's admission communicate through the target's actual config bytes. */
test("MR1: production composition wires writers without an injected registry; new model -> reload -> set_model -> prompt", async () => {
  const h = runtimeHarness();
  try {
    const opened = await h.open();
    await h.agentService.service.setModel(selection(opened.sessionKey));
    const before = h.sessions[0]!.commands.length;
    const config = await h.configApi.readModelsConfig(LOCAL);
    await h.configApi.addModels(LOCAL, "CPA", [{ id: "gemini-4-carbon", name: "Gemini" }], {
      revision: config.revision,
    });
    await h.agentService.sendNekConversationCommandV4({
      target: { workspacePath: "/project" },
      envelope: {
        commandId: "new-model",
        clientId: "test",
        sessionId: opened.sessionId,
        type: "sendText",
        issuedAt: 1,
        payload: {
          text: "hello",
          modelSelection: { providerId: "CPA", modelId: "gemini-4-carbon" },
        },
      },
    });
    const commands = h.sessions[0]!.commands.slice(before).map((c) => c.type);
    assert.equal(commands.filter((c) => c === "reload").length, 1);
    assert.ok(commands.indexOf("reload") < commands.indexOf("set_model"));
    assert.ok(commands.indexOf("set_model") < commands.indexOf("prompt"));
    assert.equal(h.sessions[0]!.selected()?.id, "gemini-4-carbon");
  } finally {
    await h.dispose();
  }
});

test("MR2: external same-ID api/baseUrl changes are content-fenced before watcher debounce; unchanged input never reloads", async () => {
  const h = runtimeHarness();
  try {
    const opened = await h.open();
    const { service } = h.agentService;
    await service.setModel(selection(opened.sessionKey));
    const before = h.sessions[0]!.commands.filter((c) => c.type === "reload").length;
    h.executor.setFile(modelsPath, modelsText("old", "http://new", "openai-responses"));
    // No selection in this input: refresh must rebind the currently accepted model object too.
    await service.sendPrompt({
      sessionKey: opened.sessionKey,
      message: "one",
      streamingBehavior: "steer",
    });
    assert.equal(h.sessions[0]!.selected()?.baseUrl, "http://new");
    assert.equal(h.sessions[0]!.selected()?.api, "openai-responses");
    for (let i = 0; i < 4; i++)
      await service.sendPrompt({
        sessionKey: opened.sessionKey,
        message: "unchanged",
        streamingBehavior: "steer",
      });
    assert.equal(h.sessions[0]!.commands.filter((c) => c.type === "reload").length, before + 1);
    // Rewriting identical content/mtime is not a new model generation.
    h.executor.setFile(modelsPath, modelsText("old", "http://new", "openai-responses"));
    await service.setModel(selection(opened.sessionKey));
    assert.equal(h.sessions[0]!.commands.filter((c) => c.type === "reload").length, before + 1);
  } finally {
    await h.dispose();
  }
});

test("warm composer inputs skip unchanged settings but rebind a reloaded same-ID model before sending", async () => {
  const h = runtimeHarness();
  try {
    const opened = await h.open();
    await h.agentService.service.setModel(selection(opened.sessionKey));
    const session = h.sessions[0]!;
    const send = (commandId: string) =>
      h.agentService.sendNekConversationCommandV4({
        target: { workspacePath: "/project" },
        envelope: {
          commandId,
          clientId: "test",
          issuedAt: 1,
          sessionId: opened.sessionId,
          type: "sendText",
          payload: {
            text: "repeat",
            modelSelection: {
              providerId: "CPA",
              modelId: "old",
              options: { reasoningLevel: "medium" },
            },
            planEnabled: false,
          },
        },
      });
    const before = session.commands.length;
    await send("one");
    const unchanged = session.commands.slice(before);
    assert.ok(unchanged.some((c) => c.type === "prompt"));
    assert.ok(
      !unchanged.some(
        (c) =>
          c.type === "set_model" ||
          c.type === "set_thinking_level" ||
          (c.type === "extension_call" && c.method === "nek.set_mode"),
      ),
    );
    h.executor.setFile(modelsPath, modelsText("old", "http://changed", "openai-responses"));
    const start = session.commands.length;
    await send("two");
    const writes = session.commands
      .slice(start)
      .map((c) => c.type)
      .filter((t) => ["reload", "set_model", "set_thinking_level", "steer"].includes(t));
    assert.deepEqual(writes, ["reload", "set_model", "set_thinking_level", "steer"]);
    assert.equal(session.selected()?.baseUrl, "http://changed");
  } finally {
    await h.dispose();
  }
});

test("MR3: no sessions means no spawning; missing/empty models do not trigger per-input reloads", async () => {
  const h = runtimeHarness();
  try {
    assert.deepEqual(await h.configApi.reloadRunningSessions(LOCAL), {
      trigger: "manual",
      announced: true,
      reloaded: 0,
      deferred: 0,
      diagnostics: [],
      failures: [],
    });
    assert.equal(h.sessions.length, 0);
    assert.equal(h.control.commands.length, 0);
    h.executor.files.delete(modelsPath);
    const opened = await h.open();
    for (let i = 0; i < 3; i++)
      await h.agentService.service.sendPrompt({
        sessionKey: opened.sessionKey,
        message: "empty",
        streamingBehavior: "steer",
      });
    assert.equal(h.sessions[0]!.commands.filter((c) => c.type === "reload").length, 1);
  } finally {
    await h.dispose();
  }
});

test("MR4: every active scope/window sees machine-local edits; another remote machine remains independent", async () => {
  const a = runtimeHarness();
  const b = runtimeHarness(a.executor);
  const remote = runtimeHarness();
  try {
    const opened = await Promise.all([
      a.open("/a"),
      a.open("/b"),
      b.open("/window"),
      remote.open("/remote"),
    ]);
    a.executor.setFile(modelsPath, modelsText("new", "http://machine-a"));
    await Promise.all(
      opened.map((session, index) =>
        [a, a, b, remote][index]!.agentService.service.setModel(
          selection(session.sessionKey, index === 3 ? "old" : "new"),
        ),
      ),
    );
    assert.deepEqual(
      a.sessions.map((s) => s.selected()?.id),
      ["new", "new"],
    );
    assert.equal(b.sessions[0]!.selected()?.id, "new");
    assert.equal(remote.sessions[0]!.selected()?.id, "old");
    const outcome = await a.configApi.reloadRunningSessions(LOCAL);
    assert.equal(outcome.reloaded, 2);
  } finally {
    await a.dispose();
    await b.dispose();
    await remote.dispose();
  }
});

for (const mode of ["failure", "diagnostics"] as const) {
  test(`MR5: ${mode} does not certify freshness or admit work; same content retries successfully`, async () => {
    const h = runtimeHarness();
    try {
      const opened = await h.open();
      await h.agentService.service.setModel(selection(opened.sessionKey));
      h.executor.setFile(modelsPath, modelsText("new"));
      if (mode === "failure") h.failReload("reload exploded");
      if (mode === "diagnostics")
        h.setDiagnostics([{ file: modelsPath, severity: "error", message: "bad model endpoint" }]);
      const before = h.sessions[0]!.commands.length;
      await assert.rejects(
        h.agentService.service.setModel(selection(opened.sessionKey, "new")),
        mode === "failure" ? /reload exploded/ : /bad model endpoint/,
      );
      assert.equal(
        h.sessions[0]!.commands.slice(before).some((c) =>
          ["set_model", "prompt", "steer", "follow_up"].includes(c.type),
        ),
        false,
      );
      h.failReload();
      h.setDiagnostics([]);
      await h.agentService.service.setModel(selection(opened.sessionKey, "new"));
      assert.equal(h.sessions[0]!.selected()?.id, "new");
    } finally {
      await h.dispose();
    }
  });
}

/**
 * nek defers a reload to the end of a running turn. That is "apply later", not a failure:
 * blocking here would also block the steer/follow-up aimed at that very turn. The config must
 * still be picked up after the turn settles, before the next command uses it.
 */
test("MR5d: a deferred reload lets this turn's input through and is applied before the next one", async () => {
  const h = runtimeHarness();
  try {
    const opened = await h.open();
    await h.agentService.service.setModel(selection(opened.sessionKey));
    // Same model id, changed endpoint: the case the freshness gate exists for.
    h.executor.setFile(modelsPath, modelsText("old", "http://new-endpoint"));
    h.sessions[0]!.busy = true;
    const before = h.sessions[0]!.commands.length;
    await h.agentService.service.sendPrompt({
      sessionKey: opened.sessionKey,
      message: "input during a running turn",
      streamingBehavior: "steer",
    });
    const duringTurn = h.sessions[0]!.commands.slice(before).map((c) => c.type);
    assert.equal(duringTurn.filter((c) => c === "reload").length, 1);
    assert.ok(
      duringTurn.some((c) => ["prompt", "steer", "follow_up"].includes(c)),
      "the input still reaches nek while the reload is deferred",
    );
    assert.equal(
      h.sessions[0]!.selected()?.baseUrl,
      "http://old",
      "a deferred reload must not pretend the new endpoint is live",
    );

    h.sessions[0]!.busy = false;
    const beforeSettled = h.sessions[0]!.commands.length;
    await h.agentService.service.sendPrompt({
      sessionKey: opened.sessionKey,
      message: "next turn",
      streamingBehavior: "steer",
    });
    const afterSettled = h.sessions[0]!.commands.slice(beforeSettled).map((c) => c.type);
    assert.ok(
      afterSettled.indexOf("reload") < afterSettled.indexOf("set_model"),
      "reload precedes rebinding",
    );
    assert.equal(
      h.sessions[0]!.selected()?.baseUrl,
      "http://new-endpoint",
      "the deferred config is live once the turn settled",
    );
  } finally {
    await h.dispose();
  }
});

test("MR6: concurrent admissions dedupe reload; edits during reload cannot be certified as applied", async () => {
  const h = runtimeHarness();
  try {
    const opened = await h.open();
    await h.agentService.service.setModel(selection(opened.sessionKey));
    h.executor.setFile(modelsPath, modelsText("first"));
    let entered!: () => void;
    const waiting = new Promise<void>((resolve) => {
      entered = resolve;
    });
    let release!: () => void;
    const barrier = new Promise<void>((resolve) => {
      release = resolve;
    });
    h.onReload(async () => {
      entered();
      await barrier;
    });
    const before = h.sessions[0]!.commands.length;
    const one = h.agentService.service.setModel(selection(opened.sessionKey, "last"));
    const two = h.agentService.service.setModel(selection(opened.sessionKey, "last"));
    await waiting;
    h.executor.setFile(modelsPath, modelsText("last"));
    release();
    await Promise.all([one, two]);
    assert.equal(
      h.sessions[0]!.commands.slice(before).filter((c) => c.type === "reload").length,
      2,
    );
    assert.equal(h.sessions[0]!.selected()?.id, "last");
  } finally {
    await h.dispose();
  }
});

test("MR7: dispose/close fences late reload ACK and never writes to the retired process", async () => {
  const h = runtimeHarness();
  try {
    const opened = await h.open();
    await h.agentService.service.setModel(selection(opened.sessionKey));
    h.executor.setFile(modelsPath, modelsText("new"));
    let entered!: () => void;
    const waiting = new Promise<void>((resolve) => {
      entered = resolve;
    });
    let release!: () => void;
    const barrier = new Promise<void>((resolve) => {
      release = resolve;
    });
    h.onReload(async () => {
      entered();
      await barrier;
    });
    const pending = h.agentService.service.setModel(selection(opened.sessionKey, "new"));
    const rejected = assert.rejects(pending, /changed|closed|disposed|exited/);
    await waiting;
    await h.agentService.service.closeSession(opened.sessionKey);
    const count = h.sessions[0]!.commands.length;
    release();
    await rejected;
    assert.equal(h.sessions[0]!.commands.length, count);
    assert.equal((await h.configApi.reloadRunningSessions(LOCAL)).reloaded, 0);
  } finally {
    await h.dispose();
  }
});

test("MR9: restored/recycled processes register fresh identities; read-only snapshots never receive writes", async () => {
  const h = runtimeHarness();
  try {
    const restored = await h.restore("/sessions/saved.jsonl");
    const locked = await h.restore("/sessions/locked.jsonl", "/locked", true);
    assert.equal(locked.readonly, true);
    assert.equal(h.sessions.length, 1);
    await assert.rejects(
      h.agentService.service.setModel(selection(locked.sessionKey)),
      /read-only/,
    );
    h.executor.setFile(modelsPath, modelsText("restored"));
    await h.agentService.service.setModel(selection(restored.sessionKey, "restored"));
    const old = h.sessions[0]!;
    await old.process.dispose();
    const retiredCommands = old.commands.length;
    assert.equal((await h.configApi.reloadRunningSessions(LOCAL)).reloaded, 0);
    h.executor.setFile(modelsPath, modelsText("recycled"));
    await h.agentService.service.setModel(selection(restored.sessionKey, "recycled"));
    assert.equal(h.sessions.length, 2);
    assert.equal(h.sessions[1]!.selected()?.id, "recycled");
    assert.equal(old.commands.length, retiredCommands);
    h.configApi.dispose();
    const before = h.sessions[1]!.commands.length;
    await assert.rejects(
      h.agentService.service.setModel(selection(restored.sessionKey, "recycled")),
      /disposed|closed/,
    );
    assert.equal(h.sessions[1]!.commands.length, before);
  } finally {
    await h.dispose();
  }
});

test("MR8: model facts use the same config owner's content admission without watch epoch/session reload", async () => {
  const h = runtimeHarness();
  const facts = createNekModelFactsSource(h.configApi);
  try {
    assert.equal((await facts.read()).models[0]?.modelId, "old");
    // The spawn-time content is proven, so the first read costs no reload; only the edit does.
    assert.equal(h.control.commands.filter((c) => c.type === "reload").length, 0);
    h.executor.setFile(modelsPath, modelsText("fresh"));
    assert.equal((await facts.read()).models[0]?.modelId, "fresh");
    const afterEdit = h.control.commands.filter((c) => c.type === "reload").length;
    assert.equal(afterEdit, 1, "a content change still needs exactly one reload");
    await facts.read();
    assert.equal(h.control.commands.filter((c) => c.type === "reload").length, afterEdit);
    h.executor.setFile(modelsPath, modelsText("retry"));
    h.failControl("control reload failed");
    await assert.rejects(facts.read(), /control reload failed/);
    h.failControl();
    assert.equal((await facts.read()).models[0]?.modelId, "retry");
    assert.equal(h.sessions.length, 0);
  } finally {
    facts.dispose();
    await h.dispose();
  }
});
