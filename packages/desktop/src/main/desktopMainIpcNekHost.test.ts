import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, vi } from "vitest";
import type { NekRemoteHost } from "@zcode/shared/nek-protocol";
import { SSHHostKeyStore } from "@zcode/server/remote";
import type { IRemoteBackend, RemoteNekCheckResult } from "@zcode/server/remote";
import type { NekLocator } from "../../../services/src/nek-agent/nekLocator.js";

const openedExternal = vi.hoisted(() => [] as string[]);

vi.mock("electron", () => ({
  app: { getPath: () => "/tmp/nek-app" },
  clipboard: { writeText: () => undefined },
  dialog: { showOpenDialog: async () => ({ canceled: true, filePaths: [] }) },
  safeStorage: {
    isEncryptionAvailable: () => true,
    encryptString: (value: string) => Buffer.from(value, "utf8"),
    decryptString: (value: Buffer) => value.toString("utf8"),
  },
  shell: {
    openPath: async () => "",
    openExternal: async (url: string) => {
      openedExternal.push(url);
    },
  },
}));
import { SavedRemoteHostCredentials } from "./savedRemoteHostCredentials.js";
import { NekRemoteConfigConnectionRegistry } from "./desktopMainIpcNekConfig.js";
import { NekSettingsHostService, trustedHttpUrl } from "./desktopMainIpcNekHost.js";
import {
  createRemoteCredentialSafeStorage,
  type SafeStorageLike,
} from "./remoteCredentialSafeStorage.js";

function fakeSafeStorage(): SafeStorageLike {
  return {
    isEncryptionAvailable: () => true,
    encryptString: (value) => Buffer.from(`cipher:${value}`, "utf8"),
    decryptString: (value) => value.toString("utf8").slice("cipher:".length),
  };
}

function readyNek(): RemoteNekCheckResult {
  return {
    status: "ready",
    stderrSummary: "",
    info: {
      protocolVersion: 1,
      nekVersion: "0.4.0",
      piVersion: "1.0.0",
      node: { path: "/usr/bin/node", version: "24" },
      launch: { args: ["/opt/nek/cli.js"] },
      agentDir: "/home/alice/.nek/agent",
      sessionDir: "/home/alice/.nek/sessions",
      platform: "linux",
      arch: "x64",
    },
  };
}

test("saved SSH credentials use safeStorage and are restored only at connection time", async () => {
  const directory = await fs.mkdtemp(join(tmpdir(), "nek-host-settings-"));
  const hostsPath = join(directory, "hosts.json");
  const credentialStore = createRemoteCredentialSafeStorage({
    directory,
    safeStorage: fakeSafeStorage(),
  });
  let connectedTarget: NekRemoteHost["target"] | undefined;
  const backend: IRemoteBackend = {
    dispose: () => undefined,
    detect: async () => ({ platform: "linux", arch: "x64" }),
    upload: async () => undefined,
    exec: async () => {
      throw new Error("exec is not expected in this test");
    },
    exists: async () => false,
    readFile: async () => "",
  };
  const remoteConfigs = new NekRemoteConfigConnectionRegistry({
    createBackend: async (target) => {
      connectedTarget = target;
      return backend;
    },
    detectNek: async () => readyNek(),
    detectConfigRuntime: async (_backend, nek) => ({
      home: "/home/alice",
      agentDir: "/home/alice/.nek/agent",
      node: nek.node.path,
      launchArgs: nek.launch.args,
      platform: nek.platform,
    }),
  });
  const service = new NekSettingsHostService({
    credentialStore,
    remoteConfigs,
    hostsPath,
  });

  try {
    await service.saveHost({
      alias: "dev-box",
      target: {
        kind: "ssh",
        host: "remote.test",
        username: "alice",
        password: "never-on-disk",
      },
    });
    const hostsRaw = await fs.readFile(hostsPath, "utf8");
    const credentialRaw = await fs.readFile(credentialStore.filePath, "utf8");
    assert.doesNotMatch(hostsRaw, /never-on-disk/u);
    assert.doesNotMatch(credentialRaw, /never-on-disk/u);

    const hosts = await service.listHosts();
    assert.equal(hosts[0]?.authMethod, "password");
    const credentials = new SavedRemoteHostCredentials(credentialStore);
    const request = {
      kind: "ssh",
      host: "remote.test",
      username: "alice",
      savedHostId: hosts[0]!.connectionId,
    } as const;
    assert.deepEqual(await credentials.workspaceTarget(request, hosts), {
      ...request,
      password: "never-on-disk",
    });
    await assert.rejects(
      credentials.workspaceTarget({ ...request, sshConfigAlias: "other" }, hosts),
      /destination changed/,
    );
    await assert.rejects(
      credentials.workspaceTarget({ ...request, host: "other.test" }, hosts),
      /destination changed/,
    );
    await assert.rejects(credentials.workspaceTarget(request, []), /no longer exists/);
    await service.connectHost(hosts[0]!.connectionId);
    assert.deepEqual(connectedTarget, { ...request, password: "never-on-disk" });
    const moved = await service.saveHost({
      connectionId: request.savedHostId,
      alias: "dev-box",
      target: { kind: "ssh", host: "other.test", username: "alice" },
    });
    assert.notEqual(moved.connectionId, request.savedHostId);
    assert.equal(service.configExecutor(request.savedHostId), undefined);
    await assert.rejects(
      credentials.workspaceTarget(request, await service.listHosts()),
      /no longer exists/,
    );
  } finally {
    service.dispose();
    await fs.rm(directory, { recursive: true, force: true });
  }
});

test("trustedHttpUrl accepts only HTTP(S) links", () => {
  assert.equal(
    trustedHttpUrl("https://github.com/login/device"),
    "https://github.com/login/device",
  );
  assert.equal(
    trustedHttpUrl("http://localhost:1455/auth/callback?code=x"),
    "http://localhost:1455/auth/callback?code=x",
  );
  for (const rejected of [
    "file:///C:/Windows/System32/calc.exe",
    "javascript:alert(1)",
    "ms-settings:privacy",
    "vscode://open",
    "not a url",
    "",
  ]) {
    assert.equal(trustedHttpUrl(rejected), undefined, rejected);
  }
});

test("login links open in the browser only when they are HTTP(S)", async () => {
  const directory = await fs.mkdtemp(join(tmpdir(), "nek-host-open-"));
  const service = new NekSettingsHostService({
    credentialStore: createRemoteCredentialSafeStorage({
      directory,
      safeStorage: fakeSafeStorage(),
    }),
    hostsPath: join(directory, "hosts.json"),
  });
  openedExternal.length = 0;
  try {
    await service.openExternal("https://auth.example.com/authorize?state=1");
    await assert.rejects(
      service.openExternal("file:///C:/Windows/System32/calc.exe"),
      /non-HTTP\(S\) link/u,
    );
    assert.deepEqual(openedExternal, ["https://auth.example.com/authorize?state=1"]);
  } finally {
    service.dispose();
    await fs.rm(directory, { recursive: true, force: true });
  }
});

test("host fingerprints come from SSHHostKeyStore for list, test and remove", async () => {
  const directory = await fs.mkdtemp(join(tmpdir(), "nek-host-fingerprint-"));
  const target = { kind: "ssh" as const, host: "fingerprint.test", username: "alice" };
  const knownHosts = new SSHHostKeyStore({ filePath: join(directory, "known-hosts.json") });
  const fingerprint = "SHA256:fixture-fingerprint";
  await knownHosts.verify(target, fingerprint, { keyType: "ssh-ed25519" });
  const backend: IRemoteBackend = {
    dispose: () => undefined,
    detect: async () => ({ platform: "linux", arch: "x64" }),
    upload: async () => undefined,
    exec: async () => {
      throw new Error("exec is not expected in this test");
    },
    exists: async () => false,
    readFile: async () => "",
  };
  const service = new NekSettingsHostService({
    credentialStore: createRemoteCredentialSafeStorage({
      directory,
      safeStorage: fakeSafeStorage(),
    }),
    knownHosts,
    hostsPath: join(directory, "hosts.json"),
    createRemoteBackend: async () => backend,
    detectRemoteNek: async () => readyNek(),
  });
  try {
    const saved = await service.saveHost({ alias: "fingerprint", target });
    const listed = await service.listHosts();
    assert.deepEqual(listed[0]?.fingerprints, [
      { fingerprint, keyType: "ssh-ed25519", addedAt: listed[0]!.fingerprints[0]!.addedAt },
    ]);
    const result = await service.testHost(saved.connectionId);
    assert.equal(result.ok, true);
    if (result.ok) assert.equal(result.fingerprint, fingerprint);
    await service.removeFingerprint(saved.connectionId, fingerprint);
    assert.deepEqual((await service.listHosts())[0]?.fingerprints, []);
  } finally {
    service.dispose();
    await fs.rm(directory, { recursive: true, force: true });
  }
});

test("remote install returns the version from post-install detection", async () => {
  const directory = await fs.mkdtemp(join(tmpdir(), "nek-host-install-version-"));
  const backend: IRemoteBackend = {
    dispose: () => undefined,
    detect: async () => ({ platform: "linux", arch: "x64" }),
    upload: async () => undefined,
    exec: async () => {
      throw new Error("exec is not expected in this test");
    },
    exists: async () => false,
    readFile: async () => "",
  };
  const service = new NekSettingsHostService({
    credentialStore: createRemoteCredentialSafeStorage({
      directory,
      safeStorage: fakeSafeStorage(),
    }),
    knownHosts: new SSHHostKeyStore({ filePath: join(directory, "known-hosts.json") }),
    hostsPath: join(directory, "hosts.json"),
    createRemoteBackend: async () => backend,
    installRemoteNek: async () => ({
      ok: true,
      cancelled: false,
      exitCode: 0,
      stderrSummary: "",
    }),
    detectRemoteNek: async () => ({
      ...readyNek(),
      info: { ...readyNek().info!, nekVersion: "0.6.2" },
    }),
  });
  try {
    const host = await service.saveHost({
      alias: "versioned",
      target: { kind: "ssh", host: "versioned.test", username: "alice" },
    });
    assert.deepEqual(await service.installNek(host.connectionId, {}, () => undefined), {
      ok: true,
      version: "0.6.2",
    });
  } finally {
    service.dispose();
    await fs.rm(directory, { recursive: true, force: true });
  }
});

test("cancelInstall aborts only the selected remote install", async () => {
  const directory = await fs.mkdtemp(join(tmpdir(), "nek-host-cancel-"));
  const signals = new Map<string, AbortSignal>();
  const backends = new Map<string, IRemoteBackend>();
  const createBackend = async (target: NekRemoteHost["target"]): Promise<IRemoteBackend> => {
    const backend = {
      dispose: () => undefined,
      detect: async () => ({ platform: "linux", arch: "x64" }),
      upload: async () => undefined,
      exec: async () => {
        throw new Error("exec is not expected in this test");
      },
      exists: async () => false,
      readFile: async () => "",
    } satisfies IRemoteBackend;
    backends.set(target.kind === "ssh" ? target.host : target.kind, backend);
    return backend;
  };
  const service = new NekSettingsHostService({
    credentialStore: createRemoteCredentialSafeStorage({
      directory,
      safeStorage: fakeSafeStorage(),
    }),
    knownHosts: new SSHHostKeyStore({ filePath: join(directory, "known-hosts.json") }),
    hostsPath: join(directory, "hosts.json"),
    createRemoteBackend: createBackend,
    installRemoteNek: async (backend, options) => {
      const key = [...backends.entries()].find(([, candidate]) => candidate === backend)?.[0] ?? "";
      signals.set(key, options.signal!);
      return await new Promise((resolve) => {
        options.signal?.addEventListener(
          "abort",
          () => resolve({ ok: false, cancelled: true, exitCode: null, stderrSummary: "cancelled" }),
          { once: true },
        );
      });
    },
  });
  try {
    const first = await service.saveHost({
      alias: "first",
      target: { kind: "ssh", host: "first.test", username: "alice" },
    });
    const second = await service.saveHost({
      alias: "second",
      target: { kind: "ssh", host: "second.test", username: "alice" },
    });
    const runningFirst = service.installNek(first.connectionId, {}, () => undefined);
    const runningSecond = service.installNek(second.connectionId, {}, () => undefined);
    await new Promise((resolve) => setTimeout(resolve, 10));
    await service.cancelInstall(first.connectionId);
    assert.equal(signals.get("first.test")?.aborted, true);
    assert.equal(signals.get("second.test")?.aborted, false);
    await service.cancelInstall(second.connectionId);
    const [firstResult, secondResult] = await Promise.all([runningFirst, runningSecond]);
    assert.equal(firstResult.ok, false);
    assert.equal(secondResult.ok, false);
    if (!firstResult.ok && !secondResult.ok) {
      assert.equal(firstResult.cancelled, true);
      assert.equal(secondResult.cancelled, true);
    }
  } finally {
    service.dispose();
    await fs.rm(directory, { recursive: true, force: true });
  }
});

test("local nek update check executes the located launcher and parses exit code 2", async () => {
  const directory = await fs.mkdtemp(join(tmpdir(), "nek-host-update-"));
  const locator = {
    locate: async () => ({
      launcherPath: "/opt/nek/nek",
      info: { ...readyNek().info!, nekVersion: "0.6.0" },
      cached: false,
    }),
    invalidate: vi.fn(),
  } as unknown as NekLocator;
  const calls: Array<{ file: string; args: string[] }> = [];
  const service = new NekSettingsHostService({
    locator,
    knownHosts: new SSHHostKeyStore({
      filePath: join(directory, "known-hosts.json"),
    }),
    hostsPath: join(directory, "hosts.json"),
    runLocalCommand: async (file, args) => {
      calls.push({ file, args });
      return {
        code: 2,
        cancelled: false,
        output: "Current: nek-v0.6.0\nTarget (stable): nek-v0.6.1\nUpdate available.\n",
      };
    },
  });
  try {
    assert.deepEqual(await service.checkNekUpdate({ kind: "local" }), {
      current: "nek-v0.6.0",
      latest: "nek-v0.6.1",
      updateAvailable: true,
    });
    assert.deepEqual(calls, [{ file: "/opt/nek/nek", args: ["update", "--check"] }]);
  } finally {
    service.dispose();
    await fs.rm(directory, { recursive: true, force: true });
  }
});
