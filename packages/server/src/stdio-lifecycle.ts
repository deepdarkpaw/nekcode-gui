import type { Readable } from "node:stream";
import { SSH_LEASE_TIMEOUT_MS } from "./remote/handshake.js";
import type { SshLease } from "./sshLease.js";

const TERMINATION_SIGNALS = ["SIGHUP", "SIGTERM", "SIGINT"] as const;
const DEFAULT_RPC_STOP_TIMEOUT_MS = 1_000;
const DEFAULT_SERVICE_DISPOSE_TIMEOUT_MS = 3_500;

type StdioShutdownPhase = "rpc-stop" | "service-dispose";

interface StdioProcessSignalSource {
  on(signal: (typeof TERMINATION_SIGNALS)[number], listener: () => void): unknown;
}

interface StdioProcessLifecycleOptions {
  stdin: Readable;
  sshLease?: SshLease;
  signalSource: StdioProcessSignalSource;
  log: (...args: unknown[]) => void;
  stopRpc: () => Promise<void>;
  dispose: () => Promise<void>;
  exit: (code: number) => never | void;
  shutdownTimeoutMs?: number;
  rpcStopTimeoutMs?: number;
  serviceDisposeTimeoutMs?: number;
}

export function registerStdioProcessLifecycle(options: StdioProcessLifecycleOptions): void {
  const { stdin, sshLease, signalSource, log, stopRpc, dispose, exit } = options;
  const rpcStopTimeoutMs = Math.max(
    options.rpcStopTimeoutMs ?? options.shutdownTimeoutMs ?? DEFAULT_RPC_STOP_TIMEOUT_MS,
    0,
  );
  const serviceDisposeTimeoutMs = Math.max(
    options.serviceDisposeTimeoutMs ??
      options.shutdownTimeoutMs ??
      DEFAULT_SERVICE_DISPOSE_TIMEOUT_MS,
    0,
  );
  let shutdownStarted = false;
  let requestedExitCode = 0;
  let expiry: ReturnType<typeof setTimeout> | undefined;
  const renew = () => expiry?.refresh();

  const requestShutdown = (exitCode: number): void => {
    requestedExitCode = Math.max(requestedExitCode, exitCode);
    if (shutdownStarted) {
      return;
    }
    shutdownStarted = true;
    clearTimeout(expiry);
    stdin.off("data", renew);

    void (async () => {
      const runPhase = async (
        phase: StdioShutdownPhase,
        operation: () => Promise<void>,
        failureMessage: string,
        timeoutMs: number,
      ): Promise<boolean> => {
        let timeout: ReturnType<typeof setTimeout> | undefined;
        const deadline = new Promise<boolean>((resolve) => {
          // timer 不能 unref，否则外部 Promise 永久 pending 时它无法独立保证收口。
          timeout = setTimeout(() => resolve(false), timeoutMs);
        });
        try {
          // stopRpc also detaches listeners synchronously; a throw must not skip nek cleanup.
          const completed = await Promise.race([operation().then(() => true), deadline]);
          if (!completed) log("stdio shutdown timed out", { phase, timeoutMs });
          return completed;
        } catch (error) {
          log(failureMessage, error);
          return false;
        } finally {
          clearTimeout(timeout);
        }
      };

      // 整个 cleanup 不能只设一个 race；stopRpc 一旦超时就直接 exit，
      // service dispose 永远没有机会关闭 Agent 子进程。两个外部异步边界必须各自有界并独立推进。
      const stopped = await runPhase(
        "rpc-stop",
        stopRpc,
        "stdio shutdown RPC stop failed",
        rpcStopTimeoutMs,
      );
      const cleaned = await runPhase(
        "service-dispose",
        dispose,
        "stdio shutdown cleanup failed",
        serviceDisposeTimeoutMs,
      );
      if (!stopped || !cleaned) requestedExitCode = 1;
      sshLease?.release(stopped && cleaned);
      log("stdio shutdown completed", { exitCode: requestedExitCode });
      exit(requestedExitCode);
    })();
  };

  // Only an SSH peer that promised heartbeats has a deadline. Ordinary RPC chunks also
  // prove liveness while a large upload is ahead of the next heartbeat in the queue.
  if (sshLease) {
    expiry = setTimeout(() => {
      log("SSH heartbeat expired, shutting down");
      requestShutdown(1);
    }, SSH_LEASE_TIMEOUT_MS);
    stdin.on("data", renew);
    const retire = () => {
      const reason = sshLease.retired.reason;
      log("SSH transport retired, shutting down", reason);
      requestShutdown(reason instanceof Error ? 1 : 0);
    };
    if (sshLease.retired.aborted) retire();
    else sshLease.retired.addEventListener("abort", retire, { once: true });
  }
  const inputClosed = () => {
    if (shutdownStarted) return;
    log("stdin closed, shutting down");
    requestShutdown(0);
  };
  stdin.once("end", inputClosed);
  // A broken stdout can destroy stdin without emitting end.
  stdin.once("close", inputClosed);
  if (stdin.destroyed || stdin.readableEnded) inputClosed();
  stdin.on("error", (error) => {
    log("stdin error, shutting down", error);
    requestShutdown(1);
  });
  for (const signal of TERMINATION_SIGNALS) {
    signalSource.on(signal, () => {
      // SSH 断连在不同 sshd/shell 上可能表现为 stdin EOF，也可能先向前台进程发送信号。
      // 两类入口必须进入同一个幂等清理链路，否则 detached Agent 会绕过父进程退出而成为孤儿。
      log("termination signal received, shutting down", signal);
      requestShutdown(1);
    });
  }
}
