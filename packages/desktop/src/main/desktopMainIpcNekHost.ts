/* eslint-disable max-lines -- Settings host owns target routing, install/update lifecycle and diagnostics. */
import { randomUUID } from "node:crypto";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { mkdir, readFile, rename, stat, writeFile } from "node:fs/promises";
import { app, clipboard, dialog, shell } from "electron";
import type {
  INekSettingsHostApi,
  NekAppInfo,
  NekConfigTarget,
  NekHostTestResult,
  NekInstallOptions,
  NekInstallResult,
  NekLocalDetection,
  NekOnboardingState,
  NekRemoteHost,
  NekRemoteHost as NekRemoteHostRecord,
  NekUpdateCheck,
} from "@zcode/shared/nek-protocol";
import {
  buildSshRemoteHostKey,
  sameRemoteHostDestination,
  stripRemoteTargetSecrets,
} from "@zcode/shared";
import { NEK_GUI_PROTOCOL_VERSION } from "@zcode/shared/nek-protocol";
import {
  NekLocator,
  NekLocatorError,
  toLocatorCommand,
} from "../../../services/src/nek-agent/nekLocator.js";
import {
  createRemoteBackend,
  detectRemoteNek,
  installRemoteNek,
  SSHHostKeyStore,
  type IRemoteBackend,
  type KnownHostEntry,
  type RemoteNekCheckResult,
} from "@zcode/server/remote";
import type { NekConfigHostExecutor } from "../../../services/src/nek-config-api/hostExecutor.js";
import type { NekLoginPortForward } from "../../../services/src/nek-config-api/runtime.js";
import { NekRemoteConfigConnectionRegistry } from "./desktopMainIpcNekConfig.js";
import type { RemoteCredentialSafeStorage } from "./remoteCredentialSafeStorage.js";
import { desktopRemoteCredentialStore } from "./desktopCredentialBridge.js";
import { exportLogs } from "./exportLogs.js";
import { parseNekUpdateCheckOutput } from "./desktopNekUpdate.js";
import { SavedRemoteHostCredentials, savedHostAuthMethod } from "./savedRemoteHostCredentials.js";
import {
  localInstallInvocation,
  mapInstallResult,
  runLocalCommand,
  type LogListener,
} from "./desktopLocalNekInstall.js";

interface StoredHost {
  connectionId: string;
  alias: string;
  target: NekRemoteHost["target"];
  authMethod?: NekRemoteHost["authMethod"];
}

type HostListener = () => void;

const GUI_DIR = join(homedir(), ".nek", "gui");
const HOSTS_PATH = join(GUI_DIR, "hosts.json");
const ONBOARDING_PATH = join(GUI_DIR, "onboarding.json");
function asErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function remoteNekView(detected: RemoteNekCheckResult): NekRemoteHost["nek"] {
  if (detected.status === "ready" && detected.info) {
    return {
      state: "ready",
      version: detected.info.nekVersion,
      agentDir: detected.info.agentDir,
    };
  }
  if (detected.status === "incompatible" && detected.info) {
    return {
      state: "incompatible",
      version: detected.info.nekVersion,
      message: detected.error ?? "nek 与当前 GUI 不兼容",
    };
  }
  if (detected.status === "not_installed") return { state: "not_installed" };
  return {
    state: "failed",
    message: detected.error ?? (detected.stderrSummary || "远端 nek 检测失败"),
  };
}

/**
 * 与 nek 登录对话框同一规则（`trustedHttpUrl`）：链接来自服务端，只打开 HTTP(S)，
 * 绝不启动本地文件或自定义协议处理器。
 */
export function trustedHttpUrl(value: string): string | undefined {
  if (!URL.canParse(value)) return undefined;
  const url = new URL(value);
  return url.protocol === "https:" || url.protocol === "http:" ? url.href : undefined;
}

async function readJson<T>(path: string, fallback: T): Promise<T> {
  try {
    return JSON.parse(await readFile(path, "utf8")) as T;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return fallback;
    throw error;
  }
}

async function writeJsonAtomic(path: string, value: unknown): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  const temporary = `${path}.tmp`;
  await writeFile(temporary, `${JSON.stringify(value, null, 2)}\n`, "utf8");
  await rename(temporary, path);
}

interface NekSettingsHostServiceOptions {
  locator?: NekLocator;
  credentialStore?: Pick<
    RemoteCredentialSafeStorage,
    "setCredential" | "getCredential" | "deleteCredential"
  >;
  remoteConfigs?: NekRemoteConfigConnectionRegistry;
  knownHosts?: SSHHostKeyStore;
  createRemoteBackend?: typeof createRemoteBackend;
  detectRemoteNek?: typeof detectRemoteNek;
  installRemoteNek?: typeof installRemoteNek;
  runLocalCommand?: typeof runLocalCommand;
  hostsPath?: string;
}

export class NekSettingsHostService implements INekSettingsHostApi {
  private readonly hostListeners = new Set<HostListener>();
  private readonly localInstallControllers = new Set<AbortController>();
  private readonly remoteInstallControllers = new Map<
    string,
    { controller: AbortController; backend: IRemoteBackend; ownsBackend: boolean }
  >();
  private readonly remoteConfigs: NekRemoteConfigConnectionRegistry;
  private readonly credentials: SavedRemoteHostCredentials;
  private readonly knownHosts: SSHHostKeyStore;
  private readonly createRemoteBackend: typeof createRemoteBackend;
  private readonly detectRemoteNek: typeof detectRemoteNek;
  private readonly installRemoteNek: typeof installRemoteNek;
  private readonly runLocalCommand: typeof runLocalCommand;
  private readonly hostsPath: string;
  private readonly hostErrors = new Map<string, string>();
  private readonly runtimeChecks = new Map<
    string,
    { nek: NekRemoteHost["nek"]; checkedAt: number }
  >();
  private hosts: StoredHost[] | undefined;

  constructor(options: NekSettingsHostServiceOptions = {}) {
    this.locator = options.locator ?? new NekLocator();
    this.credentials = new SavedRemoteHostCredentials(
      options.credentialStore ?? desktopRemoteCredentialStore,
    );
    this.remoteConfigs = options.remoteConfigs ?? new NekRemoteConfigConnectionRegistry();
    this.knownHosts = options.knownHosts ?? new SSHHostKeyStore();
    this.createRemoteBackend = options.createRemoteBackend ?? createRemoteBackend;
    this.detectRemoteNek = options.detectRemoteNek ?? detectRemoteNek;
    this.installRemoteNek = options.installRemoteNek ?? installRemoteNek;
    this.runLocalCommand = options.runLocalCommand ?? runLocalCommand;
    this.hostsPath = options.hostsPath ?? HOSTS_PATH;
  }

  private readonly locator: NekLocator;

  async listHosts(): Promise<NekRemoteHost[]> {
    const hosts = await this.readHosts();
    const entries = await this.knownHosts.listKnownHosts();
    return Promise.all(hosts.map((host) => this.toRemoteHost(host, entries)));
  }

  async saveHost(input: {
    connectionId?: string;
    alias: string;
    target: NekRemoteHost["target"];
  }): Promise<NekRemoteHost> {
    const hosts = await this.readHosts();
    const current = hosts.find((host) => host.connectionId === input.connectionId);
    // A profile id cannot be retargeted while a renderer holds it as a config destination.
    const previous =
      current && sameRemoteHostDestination(current.target, input.target) ? current : undefined;
    const connectionId = previous?.connectionId ?? randomUUID();
    const next: StoredHost = {
      connectionId,
      alias: input.alias.trim(),
      target: stripRemoteTargetSecrets(input.target),
      authMethod: savedHostAuthMethod(input.target),
    };
    if (
      previous &&
      input.target.kind === "ssh" &&
      !input.target.privateKeyPath &&
      input.target.password === undefined
    )
      next.authMethod = previous.authMethod;
    await this.credentials.save(connectionId, input.target, previous?.target);
    const nextHosts = current
      ? hosts.map((host) => (host === current ? next : host))
      : [...hosts, next];
    if (current && !previous) {
      await this.disconnectRemote(current.connectionId);
      await this.credentials.delete(current.connectionId);
      this.hostErrors.delete(current.connectionId);
      this.runtimeChecks.delete(current.connectionId);
    }
    await this.persistHosts(nextHosts);
    this.emitHostsChanged();
    return this.toRemoteHost(next, await this.knownHosts.listKnownHosts());
  }

  async deleteHost(connectionId: string): Promise<void> {
    const hosts = await this.readHosts();
    const next = hosts.filter((host) => host.connectionId !== connectionId);
    if (next.length === hosts.length) return;
    await this.disconnectRemote(connectionId);
    await this.credentials.delete(connectionId);
    this.hostErrors.delete(connectionId);
    this.runtimeChecks.delete(connectionId);
    await this.persistHosts(next);
    this.emitHostsChanged();
  }

  private async pinnedTarget(host: StoredHost): Promise<NekRemoteHost["target"]> {
    const target = await this.credentials.restore(host.connectionId, host.target);
    return target.kind === "ssh" ? { ...target, savedHostId: host.connectionId } : target;
  }

  /** 建立配置读写用的远端连接；主机密钥由 SSH backend 的 known-hosts 存储负责，不伪造指纹。 */
  async connectHost(connectionId: string): Promise<void> {
    const host = await this.requireHost(connectionId);
    const target = await this.pinnedTarget(host);
    if (!(await this.readHosts()).includes(host))
      throw new Error("Saved host changed; try connecting again");
    const connection = this.remoteConfigs.connect(connectionId, target);
    this.emitHostsChanged();
    try {
      await connection;
      this.hostErrors.delete(connectionId);
    } catch (error) {
      this.hostErrors.set(connectionId, asErrorMessage(error));
      throw error;
    } finally {
      this.emitHostsChanged();
    }
  }

  async disconnectHost(connectionId: string): Promise<void> {
    await this.requireHost(connectionId);
    await this.disconnectRemote(connectionId);
    this.hostErrors.delete(connectionId);
    this.emitHostsChanged();
  }

  configExecutor(connectionId: string): NekConfigHostExecutor | undefined {
    return this.remoteConfigs.executor(connectionId);
  }

  forwardLoginPorts(target: NekConfigTarget, ports: number[]): Promise<NekLoginPortForward> {
    return this.remoteConfigs.forwardLoginPorts(target, ports);
  }

  dispose(): void {
    void this.remoteConfigs.dispose();
    for (const item of this.remoteInstallControllers.values()) {
      item.controller.abort();
      if (item.ownsBackend) void item.backend.dispose();
    }
    this.remoteInstallControllers.clear();
    this.hostListeners.clear();
  }

  async testHost(connectionId: string): Promise<NekHostTestResult> {
    const host = await this.requireHost(connectionId);
    const startedAt = Date.now();
    let backend: IRemoteBackend | undefined;
    try {
      backend = await this.createRemoteBackend(await this.pinnedTarget(host));
      const detected = await this.detectRemoteNek(backend);
      const nekCore = remoteNekView(detected);
      this.runtimeChecks.set(connectionId, { nek: nekCore, checkedAt: Date.now() });
      const fingerprint = await this.fingerprintForHost(host);
      if (detected.status !== "ready") {
        return {
          ok: false,
          message: detected.error ?? detected.status,
          ...(fingerprint ? { fingerprint } : {}),
          nekCore,
        };
      }
      return {
        ok: true,
        latencyMs: Math.max(0, Date.now() - startedAt),
        ...(fingerprint ? { fingerprint } : {}),
        nekCore,
      };
    } catch (error) {
      return { ok: false, message: asErrorMessage(error) };
    } finally {
      await backend?.dispose();
    }
  }

  async installNek(
    connectionId: string,
    options: NekInstallOptions,
    onLog: LogListener,
  ): Promise<NekInstallResult> {
    const host = await this.requireHost(connectionId);
    const sharedBackend = this.remoteConfigs.backend(connectionId);
    const backend =
      sharedBackend ?? (await this.createRemoteBackend(await this.pinnedTarget(host)));
    if (this.remoteInstallControllers.has(connectionId)) {
      if (!sharedBackend) await backend.dispose();
      throw new Error(`远程 nek 操作已在进行中：${connectionId}`);
    }
    const controller = new AbortController();
    this.remoteInstallControllers.set(connectionId, {
      controller,
      backend,
      ownsBackend: !sharedBackend,
    });
    try {
      const result = await this.installRemoteNek(backend, {
        ...options,
        signal: controller.signal,
        onLog,
      });
      if (!result.ok) return mapInstallResult(result);

      const detected = sharedBackend
        ? await this.remoteConfigs.refresh(connectionId)
        : await this.detectRemoteNek(backend);
      if (detected.status !== "ready" || !detected.info) {
        return mapInstallResult({
          ok: false,
          cancelled: false,
          stderrSummary: detected.error ?? `安装后无法重检 nek（${detected.status}）`,
          exitCode: result.exitCode,
          manualCommand: result.manualCommand ?? "nek update",
        });
      }
      const nekCore = remoteNekView(detected);
      this.runtimeChecks.set(connectionId, { nek: nekCore, checkedAt: Date.now() });
      this.hostErrors.delete(connectionId);
      this.emitHostsChanged();
      return mapInstallResult(result, detected.info.nekVersion);
    } finally {
      if (this.remoteInstallControllers.get(connectionId)?.controller === controller)
        this.remoteInstallControllers.delete(connectionId);
      if (!sharedBackend) await backend.dispose();
    }
  }

  async cancelInstall(connectionId: string): Promise<void> {
    this.remoteInstallControllers.get(connectionId)?.controller.abort();
  }

  async removeFingerprint(connectionId: string, fingerprint: string): Promise<void> {
    const host = await this.requireHost(connectionId);
    if (host.target.kind !== "ssh") return;
    const target = await this.pinnedTarget(host);
    const hostKey = buildSshRemoteHostKey(target);
    const entry = (await this.knownHosts.listKnownHosts()).find(
      (item) => item.hostKey === hostKey && item.fingerprint === fingerprint,
    );
    if (entry && (await this.knownHosts.removeKnownHost(entry.hostKey))) this.emitHostsChanged();
  }

  onHostsChanged(listener: HostListener): () => void {
    this.hostListeners.add(listener);
    return () => this.hostListeners.delete(listener);
  }

  async openPath(_target: NekConfigTarget, path: string): Promise<void> {
    const error = await shell.openPath(path);
    if (error) throw new Error(error);
  }

  async openExternal(url: string): Promise<void> {
    const target = trustedHttpUrl(url);
    if (!target) throw new Error(`refusing to open a non-HTTP(S) link: ${url}`);
    await shell.openExternal(target);
  }

  async copyText(text: string): Promise<void> {
    clipboard.writeText(text);
  }

  async getAppInfo(): Promise<NekAppInfo> {
    return {
      guiVersion: app.getVersion(),
      platform: process.platform,
      logsDir: app.getPath("logs"),
    };
  }

  async detectLocalNek(): Promise<NekLocalDetection> {
    try {
      const located = await this.locator.locate();
      if (located.info.protocolVersion === NEK_GUI_PROTOCOL_VERSION) {
        return {
          status: "ready",
          version: located.info.nekVersion,
          path: located.launcherPath,
          protocolVersion: located.info.protocolVersion,
        };
      }
      return {
        status: "incompatible",
        version: located.info.nekVersion,
        path: located.launcherPath,
        protocolVersion: located.info.protocolVersion,
        requiredProtocolVersion: NEK_GUI_PROTOCOL_VERSION,
      };
    } catch (error) {
      if (error instanceof NekLocatorError && error.code === "not_found")
        return { status: "not_installed" };
      if (error instanceof NekLocatorError && error.code === "incompatible") {
        return {
          status: "incompatible",
          version: error.detail?.actualNekVersion ?? "unknown",
          requiredNekVersion: error.detail?.requiredNekVersion,
          path: error.detail?.launcherPath ?? "",
          protocolVersion: error.detail?.actualProtocolVersion ?? -1,
          requiredProtocolVersion:
            error.detail?.expectedProtocolVersion ?? NEK_GUI_PROTOCOL_VERSION,
        };
      }
      return { status: "failed", message: asErrorMessage(error) };
    }
  }

  async installLocalNek(options: NekInstallOptions, onLog: LogListener): Promise<NekInstallResult> {
    const controller = new AbortController();
    this.localInstallControllers.add(controller);
    try {
      const invocation = localInstallInvocation(options);
      const command = invocation.manualCommand;
      const result = await this.runLocalCommand(
        invocation.file,
        invocation.args,
        controller.signal,
        onLog,
      );
      if (result.code === 0 && !result.cancelled) {
        this.locator.invalidate();
        const detected = await this.detectLocalNek();
        if (detected.status === "ready") return { ok: true, version: detected.version };
      }
      return mapInstallResult({
        ok: false,
        cancelled: result.cancelled,
        stderrSummary: result.output,
        exitCode: result.code,
        manualCommand: command,
      });
    } finally {
      this.localInstallControllers.delete(controller);
    }
  }

  async cancelLocalInstall(): Promise<void> {
    for (const controller of this.localInstallControllers) controller.abort();
  }

  async pickDirectory(): Promise<string | null> {
    const result = await dialog.showOpenDialog({
      properties: ["openDirectory", "createDirectory"],
    });
    return result.canceled ? null : (result.filePaths[0] ?? null);
  }

  async getOnboardingState(): Promise<NekOnboardingState> {
    return await readJson(ONBOARDING_PATH, {});
  }

  async setOnboardingState(patch: Partial<NekOnboardingState>): Promise<void> {
    const current = await this.getOnboardingState();
    await writeJsonAtomic(ONBOARDING_PATH, { ...current, ...patch });
  }

  async checkNekUpdate(target: NekConfigTarget): Promise<NekUpdateCheck> {
    if (target.kind === "local") {
      const located = await this.locateLocalUpdateLauncher();
      const controller = new AbortController();
      this.localInstallControllers.add(controller);
      try {
        const command = toLocatorCommand(
          located.launcherPath,
          ["update", "--check"],
          process.platform,
        );
        const result = await this.runLocalCommand(
          command.file,
          command.args,
          controller.signal,
          () => undefined,
          {
            windowsVerbatimArguments: command.windowsVerbatimArguments,
          },
        );
        return parseNekUpdateCheckOutput(result.output, result.code, located.version);
      } finally {
        this.localInstallControllers.delete(controller);
      }
    }

    const detected = await this.remoteConfigs.refresh(target.connectionId);
    if (!detected.info) {
      throw new Error(detected.error ?? `远程 nek 不可用：${detected.status}`);
    }
    const result = await this.remoteConfigs.runNekCommand(
      target.connectionId,
      ["update", "--check"],
      new AbortController().signal,
      () => undefined,
    );
    return parseNekUpdateCheckOutput(result.output, result.code, detected.info.nekVersion);
  }

  async runNekUpdate(target: NekConfigTarget, onLog: LogListener): Promise<{ version: string }> {
    if (target.kind === "remote") {
      const detected = await this.remoteConfigs.refresh(target.connectionId);
      if (!detected.info) {
        throw new Error(detected.error ?? `远程 nek 不可用：${detected.status}`);
      }
      const controller = new AbortController();
      const backend = this.remoteConfigs.backend(target.connectionId);
      if (!backend) throw new Error(`远程主机未连接：${target.connectionId}`);
      if (this.remoteInstallControllers.has(target.connectionId))
        throw new Error(`远程 nek 操作已在进行中：${target.connectionId}`);
      this.remoteInstallControllers.set(target.connectionId, {
        controller,
        backend,
        ownsBackend: false,
      });
      try {
        const result = await this.remoteConfigs.runNekCommand(
          target.connectionId,
          ["update"],
          controller.signal,
          onLog,
        );
        if (result.cancelled) throw new Error("远程 nek 更新已取消");
        if (result.code !== 0)
          throw new Error(result.output || `远程 nek update 退出码 ${result.code ?? "无"}`);
        const after = await this.remoteConfigs.refresh(target.connectionId);
        if (after.status !== "ready" || !after.info)
          throw new Error(after.error ?? "远程 nek 更新完成，但版本重检失败");
        this.runtimeChecks.set(target.connectionId, {
          nek: remoteNekView(after),
          checkedAt: Date.now(),
        });
        this.emitHostsChanged();
        return { version: after.info.nekVersion };
      } finally {
        if (this.remoteInstallControllers.get(target.connectionId)?.controller === controller)
          this.remoteInstallControllers.delete(target.connectionId);
      }
    }

    const controller = new AbortController();
    this.localInstallControllers.add(controller);
    try {
      // 用定位器找到的启动器：Windows 上 nek.cmd 不能直接 spawn（Node 拒绝无 shell 执行 .cmd），
      // 也不能假设它在 PATH 里（安装器写的 PATH 对已运行的 GUI 不生效）。
      const located = await this.locateLocalUpdateLauncher();
      const command = toLocatorCommand(located.launcherPath, ["update"], process.platform);
      const result = await this.runLocalCommand(
        command.file,
        command.args,
        controller.signal,
        onLog,
        {
          windowsVerbatimArguments: command.windowsVerbatimArguments,
        },
      );
      if (result.cancelled) throw new Error("本机 nek 更新已取消");
      if (result.code !== 0)
        throw new Error(result.output || `nek update 退出码 ${result.code ?? "无"}`);
      // 更新通常不改启动器本身，按 mtime 的缓存会继续报旧版本，必须先失效。
      this.locator.invalidate();
      const detection = await this.detectLocalNek();
      if (detection.status !== "ready")
        throw new Error(`nek update 完成，但版本重检失败：${detection.status}`);
      return { version: detection.version };
    } finally {
      this.localInstallControllers.delete(controller);
    }
  }

  async exportDiagnostics(target: NekConfigTarget): Promise<{ path: string; sizeBytes: number }> {
    if (target.kind !== "local")
      throw new Error("暂不支持导出远程诊断；请在远程主机上收集日志后再提供给开发者。");
    const result = await exportLogs();
    if (!result.success || !result.path) throw new Error(result.error ?? "诊断归档创建失败");
    const info = await stat(result.path);
    return { path: result.path, sizeBytes: info.size };
  }

  async openLogsDirectory(target: NekConfigTarget): Promise<void> {
    if (target.kind !== "local") throw new Error("远程日志目录不能在本机打开");
    await this.openPath(target, app.getPath("logs"));
  }

  private async disconnectRemote(connectionId: string): Promise<void> {
    this.remoteInstallControllers.get(connectionId)?.controller.abort();
    await this.remoteConfigs.disconnect(connectionId);
  }

  private async readHosts(): Promise<StoredHost[]> {
    if (!this.hosts) {
      const raw = await readJson<Array<StoredHost & { fingerprints?: unknown }>>(
        this.hostsPath,
        [],
      );
      this.hosts = raw.map(({ fingerprints: _legacy, ...host }) => host);
    }
    return this.hosts;
  }

  private async persistHosts(hosts: StoredHost[]): Promise<void> {
    this.hosts = hosts;
    await writeJsonAtomic(this.hostsPath, hosts);
  }

  private async requireHost(connectionId: string): Promise<StoredHost> {
    const host = (await this.readHosts()).find((item) => item.connectionId === connectionId);
    if (!host) throw new Error(`unknown remote host: ${connectionId}`);
    return host;
  }

  private async fingerprintForHost(host: StoredHost): Promise<string | undefined> {
    if (host.target.kind !== "ssh") return undefined;
    const target = await this.pinnedTarget(host);
    const key = buildSshRemoteHostKey(target);
    return (await this.knownHosts.listKnownHosts()).find((entry) => entry.hostKey === key)
      ?.fingerprint;
  }

  private async fingerprintsForHost(
    host: StoredHost,
    entries: readonly KnownHostEntry[],
  ): Promise<NekRemoteHost["fingerprints"]> {
    if (host.target.kind !== "ssh") return [];
    const target = await this.pinnedTarget(host);
    const key = buildSshRemoteHostKey(target);
    return entries
      .filter((entry) => entry.hostKey === key)
      .map((entry) => ({
        fingerprint: entry.fingerprint,
        keyType: entry.keyType ?? "unknown",
        addedAt: Number.isFinite(Date.parse(entry.firstSeenAt)) ? Date.parse(entry.firstSeenAt) : 0,
      }));
  }

  private async locateLocalUpdateLauncher(): Promise<{ launcherPath: string; version: string }> {
    try {
      const located = await this.locator.locate();
      return { launcherPath: located.launcherPath, version: located.info.nekVersion };
    } catch (error) {
      if (error instanceof NekLocatorError && error.detail?.launcherPath) {
        return {
          launcherPath: error.detail.launcherPath,
          version: error.detail.actualNekVersion ?? "unknown",
        };
      }
      if (error instanceof NekLocatorError && error.code === "not_found")
        throw new Error("本机尚未安装 nek，请先安装后再检查更新");
      throw new Error(`无法定位本机 nek：${asErrorMessage(error)}`);
    }
  }

  private async toRemoteHost(
    host: StoredHost,
    knownHostEntries: readonly KnownHostEntry[],
  ): Promise<NekRemoteHostRecord> {
    const connected = this.remoteConfigs.has(host.connectionId);
    const connecting = this.remoteConfigs.isConnecting(host.connectionId);
    const error = this.hostErrors.get(host.connectionId);
    const state: NekRemoteHost["state"] = error
      ? "failed"
      : connected
        ? "connected"
        : connecting
          ? "connecting"
          : "disconnected";
    const runtimeCheck = this.runtimeChecks.get(host.connectionId);
    const nek = connected
      ? {
          state: "ready" as const,
          version: this.remoteConfigs.nekVersion(host.connectionId) ?? "unknown",
          agentDir: this.remoteConfigs.executor(host.connectionId)?.agentDir() ?? "",
        }
      : (runtimeCheck?.nek ?? { state: "unknown" as const });
    return {
      connectionId: host.connectionId,
      alias: host.alias,
      target: host.target,
      authMethod: host.authMethod ?? savedHostAuthMethod(host.target),
      fingerprints: await this.fingerprintsForHost(host, knownHostEntries),
      state,
      ...(error ? { error } : {}),
      runtime: {
        configConnection: { state, ...(error ? { error } : {}) },
        workspaceConnections: [],
        guiServer: { state: "disconnected" },
        nekCore: nek,
        ...(runtimeCheck ? { checkedAt: runtimeCheck.checkedAt } : {}),
      },
      nek,
    };
  }

  private emitHostsChanged(): void {
    for (const listener of this.hostListeners) listener();
  }
}
