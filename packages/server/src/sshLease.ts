import { createHash, timingSafeEqual } from "node:crypto";
import { once } from "node:events";
import { connect, createServer, type Socket } from "node:net";
import type { HelloAckMessage } from "@zcode/shared";

// Linux abstract sockets disappear even on a crash. Their names are visible in /proc/net/unix,
// so use a digest for discovery, never the private one-connection capability from the SSH ACK.
function endpoint(id: string): string {
  const name = `nek-gui-ssh-${createHash("sha256").update(id).digest("hex")}`;
  return process.platform === "win32" ? `\\\\.\\pipe\\${name}` : `\0${name}`;
}

/** The old gui-server may still have an open stdin on sshd. Wait for its own cleanup, not SSH. */
async function retirePrevious(id: string): Promise<void> {
  const socket = connect(endpoint(id));
  const timeout = setTimeout(() => socket.destroy(new Error("SSH handoff timed out")), 6_000);
  try {
    await new Promise<void>((resolve, reject) => {
      let connected = false;
      socket.once("connect", () => {
        connected = true;
        socket.write(id);
      });
      socket.once("error", (error: NodeJS.ErrnoException) => {
        // EOF, SIGHUP or heartbeat expiry may already have finished the previous shutdown.
        if (!connected && (error.code === "ENOENT" || error.code === "ECONNREFUSED")) resolve();
        else reject(error);
      });
      socket.once("data", (ack: Buffer) => {
        if (ack.toString() === "1") resolve();
        else reject(new Error("SSH handoff rejected"));
      });
      socket.once("close", () => reject(new Error("SSH handoff closed before cleanup")));
    });
  } finally {
    clearTimeout(timeout);
    socket.destroy();
  }
}

export interface SshLease {
  retired: AbortSignal;
  release(cleaned: boolean): void;
}

/** One ephemeral, local-only rendezvous per admitted transport. No PID lookup or lock mutation. */
export async function claimSshLease(
  lease: NonNullable<HelloAckMessage["sshLease"]>,
): Promise<SshLease> {
  if (lease.previousId) await retirePrevious(lease.previousId);
  const secret = Buffer.from(lease.id);
  const retired = new AbortController();
  const waiters = new Set<Socket>();
  const server = createServer((peer) => {
    const timeout = setTimeout(() => peer.destroy(), 1_000);
    peer.on("error", () => peer.destroy());
    peer.once("close", () => {
      clearTimeout(timeout);
      waiters.delete(peer);
    });
    const authenticate = () => {
      const data: Buffer | null = peer.read(secret.length);
      if (!data) return;
      peer.off("readable", authenticate);
      clearTimeout(timeout);
      if (data.length !== secret.length || !timingSafeEqual(data, secret)) {
        peer.destroy();
        return;
      }
      waiters.add(peer);
      retired.abort("replaced");
    };
    peer.on("readable", authenticate);
  });
  server.maxConnections = 8;
  server.listen(endpoint(lease.id));
  await once(server, "listening");
  server.on("error", (error) => retired.abort(error));
  return {
    retired: retired.signal,
    release(cleaned: boolean) {
      server.close();
      for (const peer of waiters) peer.end(cleaned ? "1" : "0");
    },
  };
}
