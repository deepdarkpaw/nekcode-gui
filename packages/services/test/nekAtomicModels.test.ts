import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import test, { type TestContext } from "node:test";
import { createLocalNekConfigHostExecutor, NekConfigApi } from "../src/nek-config-api/index.js";
import { FakeControlClient, LOCAL } from "./nekConfigApiHarness.js";

async function fixture(t: TestContext) {
  const base = resolve(".tmp", "model-writes");
  await mkdir(base, { recursive: true });
  const root = await mkdtemp(join(base, "agent-"));
  const path = join(root, "models.json");
  const original = JSON.stringify({
    providers: {
      test: {
        api: "google-generative-ai",
        baseUrl: "https://example.invalid/v1beta",
        models: [{ id: "old" }],
      },
    },
  });
  await writeFile(path, original);
  const executor = createLocalNekConfigHostExecutor({ home: root, agentDir: root });
  const api = new NekConfigApi({
    hosts: { executor: () => executor, listTargets: async () => [] },
    control: async () => new FakeControlClient(),
  });
  t.after(async () => {
    api.dispose();
    await rm(root, { recursive: true, force: true, maxRetries: 5 });
  });
  return { path, root, original, executor, api };
}

test("config writes never reuse or delete another writer's staging file", async (t) => {
  const { path, executor } = await fixture(t);
  await writeFile(`${path}.tmp`, "owned by another writer");
  await executor.writeFileAtomic(path, "{}");
  assert.equal(await readFile(`${path}.tmp`, "utf8"), "owned by another writer");
  assert.equal(await readFile(path, "utf8"), "{}");
});

/** Open without FILE_SHARE_DELETE. Node's own fs.open always shares deletes on Windows. */
async function blockReplace(path: string) {
  const child = spawn(
    "powershell.exe",
    [
      "-NoProfile",
      "-NonInteractive",
      "-Command",
      `
    $ErrorActionPreference = 'Stop'
    $file = [IO.File]::Open($env:MODEL_FILE, 'Open', 'Read', 'ReadWrite')
    try { [Console]::WriteLine('ready'); [void][Console]::ReadLine() } finally { $file.Dispose() }
  `,
    ],
    { env: { ...process.env, MODEL_FILE: path }, timeout: 15000 },
  );
  const exit = once(child, "exit");
  const [ready] = await Promise.race([once(child.stdout, "data"), exit]);
  assert.equal(String(ready).trim(), "ready");
  return async () => {
    if (!child.stdin.writableEnded) child.stdin.end("\n");
    await exit;
  };
}

for (const scenario of ["released", "busy", "changed"]) {
  test(
    `Windows model batch: destination ${scenario} during rename`,
    { skip: process.platform !== "win32" },
    async (t) => {
      const { api, path, executor, root, original } = await fixture(t);
      const initial = await api.readModelsConfig(LOCAL);
      const release = await blockReplace(path);
      let retries = 0;
      const write = executor.writeFileAtomic;
      executor.writeFileAtomic = (target, content, check) =>
        write(target, content, async () => {
          if (target === path) {
            retries++;
            if (scenario !== "busy") await release();
            if (scenario === "changed") await writeFile(path, "{}");
          }
          await check?.();
        });
      try {
        const save = api.addModels(
          LOCAL,
          "test",
          ["neon", "carbon", "argon"].map((id) => ({ id })),
          initial,
        );
        if (scenario === "released") {
          await save;
          const saved = await api.readModelsConfig(LOCAL);
          assert.deepEqual(
            saved.providers[0]?.models.map((m) => m.id),
            ["old", "neon", "carbon", "argon"],
          );
        } else {
          await assert.rejects(save, { code: scenario === "busy" ? "io" : "conflict" });
          assert.equal(await readFile(path, "utf8"), scenario === "busy" ? original : "{}");
        }
        assert.ok(retries > 0 && retries <= 5);
        assert.deepEqual(
          (await readdir(root)).filter((name) => name.endsWith(".tmp")),
          [],
        );
      } finally {
        await release();
      }
    },
  );
}
