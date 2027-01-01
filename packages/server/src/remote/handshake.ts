import type { SocketProtocol } from "@zcode/rpc";
import type { HelloMessage, HelloAckMessage } from "@zcode/shared";
import { ZCODE_VERSION, formatZodError, helloMessageSchema } from "@zcode/shared";
import type { StdioStream } from "./backend.js";

const MAX_HANDSHAKE_DIAGNOSTIC_CHARS = 2048;

// ssh2's keepalives end at sshd, not at the gui-server holding nek's session processes.
const SSH_LEASE_HEARTBEAT_MS = 10_000;
export const SSH_LEASE_TIMEOUT_MS = 45_000;

/** Use the framed write queue so a heartbeat can never split an upload. */
export function startSshHeartbeat(protocol: SocketProtocol, onFailure: (error: unknown) => void) {
  return setInterval(() => {
    try {
      protocol.sendKeepAlive();
    } catch (error) {
      onFailure(error);
    }
  }, SSH_LEASE_HEARTBEAT_MS).unref();
}

export interface HandshakeResult {
  hello: HelloMessage;
  /** Remaining data after the handshake line (to be fed into RPC) */
  remaining: Buffer | null;
}

/**
 * Perform the client-side handshake:
 * 1. Read lines from stdout until we find a zcode-hello JSON
 *    (skip SSH banner/motd lines)
 * 2. Send a zcode-hello-ack to stdin
 * 3. Return the hello info and any remaining data
 */
export function performHandshake(
  stream: StdioStream,
  clientId: string,
  timeoutMs = 10_000,
  sshLease?: HelloAckMessage["sshLease"],
): Promise<HandshakeResult> {
  return new Promise((resolve, reject) => {
    let buffer = Buffer.alloc(0);
    let closeDisposable: { dispose(): void } | undefined;
    let stdoutText = "";
    let stderrText = "";
    let settled = false;

    const rejectWithDiagnostics = (message: string, exitCode?: number) => {
      if (settled) {
        return;
      }
      settled = true;
      cleanup();
      reject(
        new Error(
          formatHandshakeFailure(message, {
            exitCode,
            stdout: stdoutText,
            stderr: stderrText,
          }),
        ),
      );
    };

    const timeout = setTimeout(() => {
      rejectWithDiagnostics("Handshake timeout: no zcode-hello received within timeout");
    }, timeoutMs);

    const onData = (chunk: Buffer) => {
      // The next record can already be binary RPC. Decode only complete hello lines.
      buffer = Buffer.concat([buffer, chunk]);

      // Process line by line
      while (true) {
        const newlineIdx = buffer.indexOf("\n");
        if ((newlineIdx === -1 ? buffer.length : newlineIdx) > 65536)
          return rejectWithDiagnostics("Remote hello line exceeds 64 KB");
        if (newlineIdx === -1) break;

        const line = buffer.toString("utf8", 0, newlineIdx).trim();
        stdoutText = appendLimited(stdoutText, line);
        buffer = buffer.subarray(newlineIdx + 1);

        // Try to parse as hello message
        if (line.startsWith("{")) {
          let rawValue: unknown;
          try {
            rawValue = JSON.parse(line);
          } catch {
            continue;
          }
          const result = helloMessageSchema.safeParse(rawValue);
          if (result.success) {
            if (settled) {
              return;
            }
            // Pause until both the framing and RPC listeners are installed.
            stream.stdout.pause();
            const ack: HelloAckMessage = {
              type: "zcode-hello-ack",
              version: ZCODE_VERSION,
              clientId,
              sshLease,
            };
            try {
              stream.stdin.write(JSON.stringify(ack) + "\n");
            } catch (error) {
              return rejectWithDiagnostics(`Remote hello ACK failed: ${String(error)}`);
            }
            if (settled) return;
            settled = true;
            cleanup();
            resolve({
              hello: result.data as HelloMessage,
              remaining: buffer.length > 0 ? buffer : null,
            });
            return;
          }
          if (
            rawValue &&
            typeof rawValue === "object" &&
            "type" in rawValue &&
            (rawValue as { type?: unknown }).type === "zcode-hello"
          ) {
            rejectWithDiagnostics(`Invalid zcode-hello: ${formatZodError(result.error)}`);
            return;
          }
        }
        // Non-JSON lines are treated as SSH banner/motd — skip
      }
    };

    const onStderrData = (chunk: Buffer) => {
      stderrText = appendLimited(stderrText, chunk.toString("utf-8"));
    };

    const onError = (error: Error) =>
      rejectWithDiagnostics(`Handshake stream failed: ${error.message}`);
    const onEnd = () => rejectWithDiagnostics("Stream ended before handshake completed");
    const cleanup = () => {
      clearTimeout(timeout);
      stream.stdout.removeListener("data", onData);
      stream.stderr.removeListener("data", onStderrData);
      stream.stdin.removeListener("error", onError);
      stream.stdout.removeListener("error", onError);
      stream.stdout.removeListener("end", onEnd);
      closeDisposable?.dispose();
    };
    closeDisposable = stream.onClose((code) =>
      rejectWithDiagnostics("Stream closed before handshake completed", code),
    );
    if (settled) return closeDisposable.dispose();
    stream.stdin.once("error", onError);
    stream.stdout.once("error", onError);
    stream.stdout.once("end", onEnd);
    stream.stderr.on("data", onStderrData);
    stream.stdout.on("data", onData);
  });
}

function appendLimited(current: string, next: string): string {
  const combined = current + next;
  if (combined.length <= MAX_HANDSHAKE_DIAGNOSTIC_CHARS) {
    return combined;
  }
  return combined.slice(combined.length - MAX_HANDSHAKE_DIAGNOSTIC_CHARS);
}

function formatHandshakeFailure(
  message: string,
  diagnostics: {
    exitCode?: number;
    stdout: string;
    stderr: string;
  },
): string {
  const parts = [message];
  if (diagnostics.exitCode !== undefined) {
    parts.push(`exit code ${diagnostics.exitCode}`);
  }
  const stderr = diagnostics.stderr.trim();
  if (stderr.length > 0) {
    parts.push(`stderr: ${JSON.stringify(stderr)}`);
  }
  const stdout = diagnostics.stdout.trim();
  if (stdout.length > 0) {
    // 远端 server 在 hello 前退出时，真正原因只存在 stdout/stderr。
    // 如果错误只保留“握手关闭”，SSH 启动失败会在 host/main 日志中被压成无上下文的 {}。
    parts.push(`stdout: ${JSON.stringify(stdout)}`);
  }
  return parts.length === 1 ? message : `${message} (${parts.slice(1).join("; ")})`;
}
