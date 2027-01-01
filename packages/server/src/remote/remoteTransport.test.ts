import { EventEmitter } from "node:events";
import { PassThrough, Writable } from "node:stream";
import { ChannelServer, Emitter, Event, SocketProtocol, VSBuffer } from "@zcode/rpc";
import { IZCodeAgentService } from "@zcode/services";
import { V4_WIRE_PROTOCOL_VERSION } from "@zcode/shared/zcode-protocol-v4";
import { describe, expect, it, vi } from "vitest";
import type { IRemoteBackend, RemoteDisconnectEvent } from "./backend.js";
import { connectRemote } from "./connect.js";
import { performHandshake, SSH_LEASE_TIMEOUT_MS } from "./handshake.js";
import { registerStdioProcessLifecycle } from "../stdio-lifecycle.js";
import { createStdioSocket, wrapStdioStream } from "./stdio-socket.js";

const hello =
  JSON.stringify({
    type: "zcode-hello",
    version: "test",
    platform: "linux",
    arch: "x64",
    pid: 42,
  }) + "\n";
function fixture() {
  const close = new Emitter<number>();
  const lost = new Emitter<RemoteDisconnectEvent>();
  const stream = {
    stdin: new PassThrough(),
    stdout: new PassThrough(),
    stderr: new PassThrough(),
    onClose: close.event,
  };
  const backend: IRemoteBackend = {
    kind: "ssh",
    detect: async () => ({ platform: "linux", arch: "x64" }),
    onDidDisconnect: lost.event,
    exec: async () => {
      stream.stdout.write(hello);
      return stream;
    },
    dispose: vi.fn(() => close.fire(1)),
    upload: async () => {},
    exists: async () => false,
    readFile: async () => "",
  };
  function serve(probe: "ok" | "hang" | "invalid") {
    stream.stdin.once("data", () => {
      const server = new ChannelServer(
        new SocketProtocol(createStdioSocket(stream.stdin, stream.stdout)),
        "test",
        1000,
        true,
      );
      server.registerChannel(IZCodeAgentService.channelName, {
        async call<T>(_ctx: string, name: string): Promise<T> {
          if (probe === "hang" || name !== "helloConversationV4") return new Promise<T>(() => {});
          return {
            kind: "hello",
            protocolVersion: probe === "ok" ? V4_WIRE_PROTOCOL_VERSION : -1,
            connectionId: "fresh",
            clientMode: "desktop-continuous",
            deliveryProfile: "continuous",
            serverTime: Date.now(),
            auth: {},
            capabilities: {
              nativeDialogs: false,
              localTerminal: false,
              binaryFrames: true,
              compression: "none",
            },
          } as T;
        },
        listen: () => Event.None,
      });
      server.ready();
      close.event(() => server.dispose());
    });
  }
  return { backend, stream, close, lost, serve };
}

describe("remote RPC admission", () => {
  it("keeps binary bytes following hello and rejects synchronous ACK failures", async () => {
    const a = fixture();
    const result = performHandshake(a.stream, "test");
    const bytes = Buffer.from([0, 255, 0x80, 13]);
    a.stream.stdout.write(Buffer.concat([Buffer.from(hello), bytes]));
    expect((await result).remaining).toEqual(bytes);
    const b = fixture();
    vi.spyOn(b.stream.stdin, "write").mockImplementation(() => {
      throw new Error("broken pipe");
    });
    const failed = performHandshake(b.stream, "test");
    b.stream.stdout.write(hello);
    await expect(failed).rejects.toThrow(/ACK failed.*broken pipe/);
  });
  it.each(["initialize", "probe", "invalid", "close"] as const)(
    "rejects a failed %s before publishing a connection",
    async (mode) => {
      const h = fixture();
      if (mode === "close") h.stream.stdin.once("data", () => h.close.fire(42));
      if (mode === "probe" || mode === "invalid") h.serve(mode === "probe" ? "hang" : "invalid");
      const connected = connectRemote(h.backend, {
        skipDeploy: true,
        rpcInitializeTimeout: 100,
        rpcProbeTimeout: 50,
      });
      await expect(connected).rejects.toThrow(
        mode === "probe"
          ? /RPC probe timeout/
          : mode === "initialize"
            ? /initialization timeout/
            : mode === "close"
              ? /closed/i
              : /protocolVersion/,
      );
      expect(h.backend.dispose).toHaveBeenCalledTimes(1);
    },
  );
  it("closes pending calls on backend loss even before stdio exits", async () => {
    const h = fixture();
    h.serve("ok");
    const onDidRemoteClose = vi.fn();
    const connection = await connectRemote(h.backend, {
      skipDeploy: true,
      onDidRemoteClose,
      rpcInitializeTimeout: 500,
      rpcProbeTimeout: 500,
    });
    const pending = connection.client.getChannel(IZCodeAgentService.channelName).call("pending");
    h.lost.fire({ reason: "end" });
    await expect(pending).rejects.toThrow(/connection closed/);
    h.close.fire(1);
    expect(onDidRemoteClose).toHaveBeenCalledTimes(1);
    await connection.disposeAndWait();
  });
});

describe("SSH stdio lifetime", () => {
  function lifecycle(stdin: PassThrough, sshHeartbeat: boolean) {
    const signalSource = new EventEmitter();
    const stopRpc = vi.fn(async () => {});
    const dispose = vi.fn(async () => {});
    const exit = vi.fn();
    registerStdioProcessLifecycle({
      stdin,
      sshLease: sshHeartbeat
        ? { retired: new AbortController().signal, release: vi.fn() }
        : undefined,
      signalSource,
      log: vi.fn(),
      stopRpc,
      dispose,
      exit,
    });
    return { signalSource, stopRpc, dispose, exit };
  }

  it("keeps idle SSH alive but releases services once when the network vanishes without EOF", async () => {
    vi.useFakeTimers();
    const h = fixture();
    h.serve("ok");
    let heartbeat = false;
    h.stream.stdin.once("data", (ack) => {
      heartbeat = !!JSON.parse(ack.toString()).sshLease;
    });
    try {
      const connection = await connectRemote(h.backend, { skipDeploy: true });
      expect(heartbeat).toBe(true);
      const server = lifecycle(h.stream.stdin, heartbeat);
      await vi.advanceTimersByTimeAsync(3 * SSH_LEASE_TIMEOUT_MS);
      expect(server.stopRpc).not.toHaveBeenCalled();
      await expect(
        connection.services.zcodeAgentService.helloConversationV4(),
      ).resolves.toMatchObject({
        connectionId: "fresh",
      });
      // sshd still has an open pipe. Only the desktop has observed the loss.
      h.lost.fire({ reason: "error" });
      await vi.advanceTimersByTimeAsync(SSH_LEASE_TIMEOUT_MS);
      expect(h.stream.stdin.readableEnded).toBe(false);
      expect(server.exit).toHaveBeenCalledWith(1);
      server.signalSource.emit("SIGHUP");
      await connection.disposeAndWait();
      expect(server.stopRpc).toHaveBeenCalledTimes(1);
      expect(server.dispose).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("does not opt other backends into SSH handoff or keepalives", async () => {
    const h = fixture();
    h.serve("ok");
    const writes = vi.spyOn(h.stream.stdin, "write");
    vi.useFakeTimers();
    try {
      const connection = await connectRemote({ ...h.backend, kind: "wsl" }, { skipDeploy: true });
      expect(JSON.parse(String(writes.mock.calls[0]?.[0]))).not.toHaveProperty("sshLease");
      writes.mockClear();
      await vi.advanceTimersByTimeAsync(2 * SSH_LEASE_TIMEOUT_MS);
      expect(writes).not.toHaveBeenCalled();
      connection.dispose();
    } finally {
      vi.useRealTimers();
    }
  });

  it("does not expire unnegotiated idle stdio, but handles destroy without end", async () => {
    vi.useFakeTimers();
    try {
      const stdin = new PassThrough();
      const server = lifecycle(stdin, false);
      await vi.advanceTimersByTimeAsync(3 * SSH_LEASE_TIMEOUT_MS);
      expect(server.stopRpc).not.toHaveBeenCalled();
      stdin.destroy();
      await vi.advanceTimersByTimeAsync(0);
      expect(server.dispose).toHaveBeenCalledTimes(1);
      expect(server.exit).toHaveBeenCalledWith(0);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("stdio backpressure", () => {
  it("bounds Node's write queue, preserves order and settles drain on close", async () => {
    const h = fixture();
    const parts: Buffer[] = [];
    let release: (() => void) | undefined;
    const output = new Writable({
      highWaterMark: 1,
      write(chunk, _, done) {
        parts.push(chunk);
        release = done;
      },
    });
    const socket = wrapStdioStream({ ...h.stream, stdin: output });
    for (let i = 0; i < 48; i++) socket.write(VSBuffer.wrap(Buffer.alloc(256 * 1024, i)));
    expect(output.writableLength).toBeLessThanOrEqual(65536);
    expect(parts).toHaveLength(1);
    const drain = socket.drain();
    for (let i = 0; i < 48 * 4; i++) release!();
    await drain;
    expect(parts.map((part) => part[0])).toEqual(
      Array.from({ length: 192 }, (_, i) => Math.floor(i / 4)),
    );
    socket.write(VSBuffer.fromString("blocked"));
    const pending = socket.drain();
    h.close.fire(1);
    await expect(pending).rejects.toThrow(/closed/);
    expect(output.listenerCount("drain")).toBe(0);
    expect(() => socket.write(VSBuffer.fromString("late"))).toThrow(/closed/);
  });
});
