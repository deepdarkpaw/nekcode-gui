import {
  createRemoteBackend,
  detectRemoteNek,
  type IRemoteBackend,
  type LocalPortForwardHandle,
} from "@zcode/server/remote";
import type { NekGuiInfo, NekRemoteHost, NekConfigTarget } from "@zcode/shared/nek-protocol";
import type { NekConfigHostExecutor } from "../../../services/src/nek-config-api/hostExecutor.js";
import {
  createRemoteNekConfigHostExecutor,
  detectRemoteConfigRuntime,
} from "../../../services/src/nek-config-api/remoteHostExecutor.js";
import type { NekLoginPortForward } from "../../../services/src/nek-config-api/runtime.js";

const MAX_REMOTE_COMMAND_OUTPUT_BYTES = 64 * 1024;

type RemoteCommandLog = (line: string) => void;

export interface RemoteCommandResult {
  code: number | null;
  cancelled: boolean;
  output: string;
}

interface ConnectedRemote {
  backend: IRemoteBackend;
  executor: NekConfigHostExecutor;
  guiInfo: NekGuiInfo;
  /** `nek gui-info` 报出的版本，用于主机列表展示。 */
  nekVersion: string;
}

interface RemoteConfigConnectionRegistryOptions {
  createBackend?: typeof createRemoteBackend;
  detectNek?: typeof detectRemoteNek;
  detectConfigRuntime?: typeof detectRemoteConfigRuntime;
}

/** POSIX 单引号转义，与远端配置执行器保持一致。 */
function quotePosixShellArg(value: string): string {
  return "'" + value.split("'").join("'\"'\"'") + "'";
}

function appendRemoteOutput(
  output: { value: string },
  lineBuffer: { value: string },
  chunk: Buffer | string,
  onLog: RemoteCommandLog,
): void {
  const text = chunk.toString();
  output.value = `${output.value}${text}`.slice(-MAX_REMOTE_COMMAND_OUTPUT_BYTES);
  lineBuffer.value = `${lineBuffer.value}${text}`.slice(-MAX_REMOTE_COMMAND_OUTPUT_BYTES);
  const lines = lineBuffer.value.split(/\r?\n/u);
  lineBuffer.value = lines.pop() ?? "";
  for (const line of lines) if (line.trim()) onLog(line);
}

/**
 * Owns the connections the settings/config IPC uses for remote hosts.
 *
 * The window-level remote registry lives in the host process and serves workspaces, not the
 * main-process settings service, so main keeps its own connection per saved host: connect on
 * demand (`connectHost`), drop on disconnect/delete, and answer `not_connected` otherwise.
 */
export class NekRemoteConfigConnectionRegistry {
  private readonly connections = new Map<string, ConnectedRemote>();
  private readonly connecting = new Map<string, Promise<void>>();
  private readonly createBackend: typeof createRemoteBackend;
  private readonly detectNek: typeof detectRemoteNek;
  private readonly detectConfigRuntime: typeof detectRemoteConfigRuntime;

  constructor(options: RemoteConfigConnectionRegistryOptions = {}) {
    this.createBackend = options.createBackend ?? createRemoteBackend;
    this.detectNek = options.detectNek ?? detectRemoteNek;
    this.detectConfigRuntime = options.detectConfigRuntime ?? detectRemoteConfigRuntime;
  }

  connect(connectionId: string, target: NekRemoteHost["target"]): Promise<void> {
    if (this.connections.has(connectionId)) return Promise.resolve();
    const current = this.connecting.get(connectionId);
    if (current) return current;
    const attempt: Promise<void> = Promise.resolve()
      .then(() => this.establish(connectionId, target, attempt))
      .finally(() => {
        if (this.connecting.get(connectionId) === attempt) this.connecting.delete(connectionId);
      });
    this.connecting.set(connectionId, attempt);
    return attempt;
  }

  isConnecting(connectionId: string): boolean {
    return this.connecting.has(connectionId);
  }

  private async establish(
    connectionId: string,
    target: NekRemoteHost["target"],
    attempt: Promise<void>,
  ): Promise<void> {
    const backend = await this.createBackend(target);
    try {
      const detected = await this.detectNek(backend);
      if (detected.status !== "ready" || !detected.info) {
        throw new Error(detected.error ?? detected.status);
      }
      // 配置脚本与控制进程都用 gui-info 报出的那份 Node，不再在远端 PATH 上另找。
      const runtime = await this.detectConfigRuntime(backend, detected.info);
      const executor = createRemoteNekConfigHostExecutor({
        id: `remote:${connectionId}`,
        runtime,
        connection: backend,
      });
      if (this.connecting.get(connectionId) !== attempt)
        throw new Error("Remote settings connection was cancelled");
      this.connections.set(connectionId, {
        backend,
        executor,
        guiInfo: detected.info,
        nekVersion: detected.info.nekVersion,
      });
    } catch (error) {
      // 连接失败必须回到“未连接”状态，否则界面会以为远端配置可读。
      await backend.dispose();
      throw error;
    }
  }

  async disconnect(connectionId: string): Promise<void> {
    this.connecting.delete(connectionId);
    const connected = this.connections.get(connectionId);
    if (!connected) return;
    this.connections.delete(connectionId);
    await connected.backend.dispose();
  }

  has(connectionId: string): boolean {
    return this.connections.has(connectionId);
  }

  executor(connectionId: string): NekConfigHostExecutor | undefined {
    return this.connections.get(connectionId)?.executor;
  }

  backend(connectionId: string): IRemoteBackend | undefined {
    return this.connections.get(connectionId)?.backend;
  }

  /** 重检同一条设置 SSH 连接上的 nek，不新建第二条连接。 */
  async refresh(connectionId: string) {
    const connection = this.connections.get(connectionId);
    if (!connection) throw new Error(`remote host is not connected: ${connectionId}`);
    const detected = await this.detectNek(connection.backend);
    if (detected.info) {
      connection.guiInfo = detected.info;
      connection.nekVersion = detected.info.nekVersion;
    }
    return detected;
  }

  /**
   * 在与配置执行器相同的远端 Node / agentDir 环境中执行 nek CLI 子命令。
   * 这不是新的 SSH 连接，也不经过远端 PATH 猜测。
   */
  async runNekCommand(
    connectionId: string,
    args: readonly string[],
    signal: AbortSignal,
    onLog: RemoteCommandLog,
  ): Promise<RemoteCommandResult> {
    const connection = this.connections.get(connectionId);
    if (!connection) throw new Error(`remote host is not connected: ${connectionId}`);
    if (signal.aborted) return { code: null, cancelled: true, output: "" };

    const command = [
      quotePosixShellArg(`NEK_CODING_AGENT_DIR=${connection.executor.agentDir()}`),
      quotePosixShellArg(connection.guiInfo.node.path),
      ...connection.guiInfo.launch.args.map(quotePosixShellArg),
      ...args.map(quotePosixShellArg),
    ].join(" ");
    const stream = await connection.backend.exec(
      `sh -lc ${quotePosixShellArg(`exec env ${command}`)}`,
    );
    const output = { value: "" };
    const lineBuffer = { value: "" };
    let cancelled = signal.aborted;
    const abort = () => {
      cancelled = true;
      stream.signal?.("INT");
      stream.stdin.end();
    };
    stream.stdout.on("data", (chunk: Buffer | string) =>
      appendRemoteOutput(output, lineBuffer, chunk, onLog),
    );
    stream.stderr.on("data", (chunk: Buffer | string) =>
      appendRemoteOutput(output, lineBuffer, chunk, onLog),
    );
    signal.addEventListener("abort", abort, { once: true });
    if (cancelled) abort();
    const code = await new Promise<number | null>((resolve) => stream.onClose(resolve));
    signal.removeEventListener("abort", abort);
    if (lineBuffer.value.trim()) onLog(lineBuffer.value);
    return { code, cancelled: cancelled || signal.aborted, output: output.value };
  }

  async forwardLoginPorts(target: NekConfigTarget, ports: number[]): Promise<NekLoginPortForward> {
    if (target.kind !== "remote") {
      return { ports: [], close: async () => undefined };
    }
    const connection = this.connections.get(target.connectionId);
    if (!connection) throw new Error(`remote host is not connected: ${target.connectionId}`);
    if (!connection.backend.forwardLocalPortToRemote) {
      throw new Error(`remote host does not support OAuth port forwarding: ${target.connectionId}`);
    }

    const forwards: LocalPortForwardHandle[] = [];
    try {
      for (const port of ports) {
        forwards.push(await connection.backend.forwardLocalPortToRemote(port, port));
      }
    } catch (error) {
      await Promise.all(forwards.map((forward) => forward.close().catch(() => undefined)));
      throw error;
    }

    let closed = false;
    return {
      ports: forwards.map((forward) => forward.localPort),
      close: async () => {
        if (closed) return;
        closed = true;
        const failures: unknown[] = [];
        for (const forward of forwards) {
          try {
            await forward.close();
          } catch (error) {
            failures.push(error);
          }
        }
        if (failures.length > 0) {
          throw new AggregateError(failures, "failed to close remote OAuth port forwarding");
        }
      },
    };
  }

  nekVersion(connectionId: string): string | undefined {
    return this.connections.get(connectionId)?.nekVersion;
  }

  async dispose(): Promise<void> {
    this.connecting.clear();
    const pending = Array.from(this.connections.keys(), async (connectionId) => {
      await this.disconnect(connectionId);
    });
    this.connections.clear();
    await Promise.all(pending);
  }
}
