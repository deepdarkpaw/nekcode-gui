import { PassThrough } from "node:stream";
import { Emitter } from "@zcode/rpc";
import { describe, expect, it } from "vitest";
import type { IRemoteBackend, StdioStream } from "./backend.js";
import {
  buildNekInstallCommand,
  buildNekInstallPowerShellCommand,
  detectRemoteNek,
  installRemoteNek,
  REMOTE_GUI_INFO_COMMAND,
} from "./nekRemote.js";

function fakeBackend(payload: {
  code: number;
  stdout?: string;
  stderr?: string;
  onExec?: (stream: StdioStream) => void;
  closeDelayMs?: number;
  /** ssh2 可能先报退出码，再派发最后一段输出。 */
  outputAfterClose?: boolean;
  /** 远端命令一直不结束（例如交互式 rc 在等输入）。 */
  hang?: boolean;
  commands?: string[];
}) {
  return {
    exec: async (command: string) => {
      payload.commands?.push(command);
      const stdout = new PassThrough();
      const stderr = new PassThrough();
      const close = new Emitter<number>();
      const stream: StdioStream = {
        stdin: new PassThrough(),
        stdout,
        stderr,
        signal: () => undefined,
        onClose: close.event,
      };
      const writeOutput = () => {
        if (payload.stdout) stdout.end(payload.stdout);
        else stdout.end();
        if (payload.stderr) stderr.end(payload.stderr);
        else stderr.end();
      };
      queueMicrotask(() => {
        if (payload.hang) return;
        if (!payload.outputAfterClose) writeOutput();
        payload.onExec?.(stream);
        setTimeout(() => {
          close.fire(payload.code);
          if (payload.outputAfterClose) setTimeout(writeOutput, 5);
        }, payload.closeDelayMs ?? 0);
      });
      return stream;
    },
  } as unknown as IRemoteBackend;
}

const readyInfo = JSON.stringify({
  protocolVersion: 1,
  nekVersion: "0.6.3-beta.6",
  piVersion: "1.0.0",
  node: { path: "/usr/bin/node", version: "v24.0.0" },
  launch: { args: ["/opt/nek/cli.js"] },
  agentDir: "/home/test/.nek/agent",
  sessionDir: "/home/test/.nek/sessions",
  platform: "linux",
  arch: "x64",
  capabilities: { historyPages: 2, historyStream: 1, historyPageChunks: 1 },
});

describe("detectRemoteNek", () => {
  it("preserves the remote process attachment and history capabilities", async () => {
    const info = {
      ...JSON.parse(readyInfo),
      capabilities: {
        promptAttachments: 1,
        historyPages: 2,
        historyStream: 1,
        historyPageChunks: 1,
      },
    };
    const result = await detectRemoteNek(fakeBackend({ code: 0, stdout: JSON.stringify(info) }));
    expect(result.status).toBe("ready");
    expect(result.info?.capabilities?.promptAttachments).toBe(1);
    const olderPayload = JSON.parse(readyInfo);
    delete olderPayload.capabilities;
    const older = await detectRemoteNek(
      fakeBackend({ code: 0, stdout: JSON.stringify(olderPayload) }),
    );
    expect(older.info?.capabilities?.promptAttachments).toBeUndefined();
    expect(older.status).toBe("incompatible");
  });

  it("rejects a current-version remote that lacks chunked complete-turn history", async () => {
    const payload = JSON.parse(readyInfo);
    payload.capabilities = { historyPages: 2, historyStream: 1 };
    const result = await detectRemoteNek(fakeBackend({ code: 0, stdout: JSON.stringify(payload) }));
    expect(result.status).toBe("incompatible");
    expect(result.error).toMatch(/complete-turn history/u);
  });

  it.each([
    ["ready", 0, readyInfo, ""],
    ["not_installed", 127, "", "sh: nek: command not found"],
    [
      "incompatible",
      0,
      readyInfo.replace('"nekVersion":"0.6.3-beta.6"', '"nekVersion":"0.6.3-beta.5"'),
      "",
    ],
    ["incompatible", 0, readyInfo.replace('"protocolVersion":1', '"protocolVersion":9'), ""],
    ["failed", 1, "", "permission denied"],
  ] as const)("returns %s", async (status, code, stdout, stderr) => {
    const result = await detectRemoteNek(fakeBackend({ code, stdout, stderr }));
    expect(result.status).toBe(status);
    expect(result.stderrSummary).toBe(stderr);
  });

  it("runs gui-info through the user's login shell, interactive for bash and zsh", async () => {
    const commands: string[] = [];
    await detectRemoteNek(fakeBackend({ code: 0, stdout: readyInfo, commands }));
    expect(commands).toEqual([REMOTE_GUI_INFO_COMMAND]);
    expect(REMOTE_GUI_INFO_COMMAND).toContain(
      `*/bash|*/zsh) exec "$SHELL" -ilc 'nek gui-info --json'`,
    );
    expect(REMOTE_GUI_INFO_COMMAND).toContain(`*) exec /bin/sh -lc 'nek gui-info --json'`);
  });

  it("reads output that arrives after the exit code", async () => {
    const result = await detectRemoteNek(
      fakeBackend({ code: 0, stdout: `motd from .bashrc\n${readyInfo}\n`, outputAfterClose: true }),
    );
    expect(result.status).toBe("ready");
    expect(result.info?.node.path).toBe("/usr/bin/node");
  });

  it("reports the remote stderr instead of a bare exit code", async () => {
    const result = await detectRemoteNek(
      fakeBackend({
        code: 9,
        stderr: [
          "bash: cannot set terminal process group (2893779): Inappropriate ioctl for device",
          "bash: no job control in this shell",
          "node: bad option: --import",
        ].join("\n"),
      }),
    );
    expect(result.status).toBe("failed");
    expect(result.error).toBe("nek gui-info exited with 9: node: bad option: --import");
    expect(result.stderrSummary).toBe("node: bad option: --import");
  });

  it("does not treat unrelated rc noise as a missing nek", async () => {
    const result = await detectRemoteNek(
      fakeBackend({
        code: 0,
        stdout: readyInfo,
        stderr: "/root/.bashrc: line 9: pyenv: command not found",
      }),
    );
    expect(result.status).toBe("ready");
  });

  it("fails visibly when the login shell never finishes", async () => {
    const result = await detectRemoteNek(fakeBackend({ code: 0, hang: true }), { timeoutMs: 20 });
    expect(result.status).toBe("failed");
    expect(result.error).toMatch(/did not finish within/u);
  });
});

describe("installRemoteNek", () => {
  it("streams each output line and exposes a manual command on failure", async () => {
    const lines: string[] = [];
    const result = await installRemoteNek(
      fakeBackend({ code: 1, stdout: "download\n", stderr: "failed\n" }),
      {
        repoUrl: "https://mirror.example/nek.git",
        channel: "dev",
        onLog: (line) => lines.push(line),
      },
    );
    expect(lines).toEqual(["download", "failed"]);
    expect(result.ok).toBe(false);
    expect(result.manualCommand).toContain("NEK_CHANNEL='dev'");
    expect(result.manualCommand).toContain("scripts/install.sh");
  });

  it("sends INT and closes the channel on cancellation", async () => {
    let signal = "";
    let streamRef: StdioStream | undefined;
    const backend = fakeBackend({
      code: 130,
      closeDelayMs: 10,
      onExec: (stream) => {
        streamRef = stream;
        stream.signal = (value) => {
          signal = value;
        };
      },
    });
    const controller = new AbortController();
    const installing = installRemoteNek(backend, { signal: controller.signal });
    await Promise.resolve();
    controller.abort();
    const result = await installing;
    expect(result.cancelled).toBe(true);
    expect(signal).toBe("INT");
    expect(streamRef).toBeDefined();
  });
});

describe("install commands", () => {
  it("builds the official Windows PowerShell installer with the same options as install.sh", () => {
    const options = { channel: "dev" as const, nodeMirror: "https://mirror.example/node's" };
    const powershell = buildNekInstallPowerShellCommand(options);
    expect(powershell).toBe(
      "$env:NEK_CHANNEL='dev'; $env:NEK_REPO_URL='https://github.com/deepdarkpaw/nekcode.git'; " +
        "$env:NEK_NODE_MIRROR='https://mirror.example/node''s'; " +
        "irm 'https://raw.githubusercontent.com/deepdarkpaw/nekcode/nek/scripts/install.ps1' | iex",
    );
    expect(buildNekInstallCommand(options)).toContain("/scripts/install.sh");
    expect(buildNekInstallCommand(options)).toContain("NEK_CHANNEL=");
  });
});
