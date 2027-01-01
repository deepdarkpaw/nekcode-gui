import { createHash, randomUUID } from "node:crypto";
import { EventEmitter, once } from "node:events";
import { connect } from "node:net";
import { PassThrough } from "node:stream";
import { helloAckMessageSchema } from "@zcode/shared";
import { describe, expect, it, vi } from "vitest";
import { claimSshLease } from "./sshLease.js";
import { registerStdioProcessLifecycle } from "./stdio-lifecycle.js";

describe("SSH reconnect handoff", () => {
  it("waits for the previous transport's services to release, leaving a second window untouched", async () => {
    const previousId = randomUUID();
    const old = await claimSshLease({ id: previousId });
    const other = await claimSshLease({ id: randomUUID() });
    const cleanup = new EventEmitter();
    const exit = vi.fn();
    const stopRpc = vi.fn(async () => {});
    const stdin = new PassThrough();
    registerStdioProcessLifecycle({
      sshLease: old,
      signalSource: new EventEmitter(),
      stdin,
      log: vi.fn(),
      exit,
      stopRpc,
      dispose: async () => {
        cleanup.emit("started");
        await once(cleanup, "done");
      },
    });
    const ready = vi.fn();
    const next = claimSshLease({ id: randomUUID(), previousId }).then((lease) => {
      ready();
      return lease;
    });
    try {
      await once(cleanup, "started");
      expect(stdin.readableEnded).toBe(false);
      expect(ready).not.toHaveBeenCalled();
      stdin.destroy(); // simultaneous EOF/close must not acknowledge early or start a second cleanup
      cleanup.emit("done");
      const replacement = await next;
      expect(exit).toHaveBeenCalledWith(0);
      expect(stopRpc).toHaveBeenCalledTimes(1);
      expect(other.retired.aborted).toBe(false);
      expect(replacement.retired.aborted).toBe(false);
    } finally {
      cleanup.emit("done");
      other.release(true);
      (await next).release(true);
    }
  });

  it("rejects failed cleanup, then admits a retry once the old process has gone", async () => {
    const previousId = randomUUID();
    const old = await claimSshLease({ id: previousId });
    const dispose = vi.fn(async () => {});
    registerStdioProcessLifecycle({
      sshLease: old,
      signalSource: new EventEmitter(),
      stdin: new PassThrough(),
      log: vi.fn(),
      exit: vi.fn(),
      stopRpc: () => {
        throw new Error("broken channel");
      },
      dispose,
    });
    await expect(claimSshLease({ id: randomUUID(), previousId })).rejects.toThrow(
      /handoff rejected/,
    );
    expect(dispose).toHaveBeenCalledTimes(1);
    const retry = await claimSshLease({ id: randomUUID(), previousId });
    retry.release(true);
  });

  it("does not retire an owner on knowledge of the public socket name alone", async () => {
    const id = randomUUID();
    const old = await claimSshLease({ id });
    const name = `nek-gui-ssh-${createHash("sha256").update(id).digest("hex")}`;
    const client = connect(process.platform === "win32" ? `\\\\.\\pipe\\${name}` : `\0${name}`);
    try {
      const closed = once(client, "close");
      client.write(randomUUID());
      await closed;
      expect(old.retired.aborted).toBe(false);
    } finally {
      client.destroy();
      old.release(true);
    }
  });

  it("validates private transport ids and rejects a self-handoff", () => {
    const ack = { type: "zcode-hello-ack", version: "test", clientId: "desktop" };
    const id = randomUUID();
    expect(
      helloAckMessageSchema.safeParse({ ...ack, sshLease: { id, previousId: id } }).success,
    ).toBe(false);
    expect(helloAckMessageSchema.safeParse({ ...ack, sshLease: { id: "42" } }).success).toBe(false);
    expect(helloAckMessageSchema.parse({ ...ack, sshLease: { id } }).sshLease).toEqual({ id });
  });
});
