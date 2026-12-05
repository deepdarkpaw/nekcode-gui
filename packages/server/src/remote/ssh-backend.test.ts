import { EventEmitter } from "node:events";
import { describe, expect, it, vi } from "vitest";
import { SSHBackend } from "./ssh-backend.js";

const { clients } = vi.hoisted(() => ({ clients: [] as EventEmitter[] }));
vi.mock("ssh2", async (importOriginal) => {
  const original = await importOriginal<typeof import("ssh2")>();
  return {
    ...original,
    Client: class extends EventEmitter {
      connect() {
        clients.push(this);
      }
      end() {}
    },
  };
});

describe("SSH readiness", () => {
  it.each(["end", "close"])(
    "rejects a pre-ready %s with no ssh2 error so backoff can continue",
    async (event) => {
      const backend = new SSHBackend({ host: "fixture.invalid", username: "dev" });
      const pending = backend.detect();
      const client = clients.pop()!;
      try {
        client.emit(event);
        await expect(pending).rejects.toThrow("SSH connection closed before ready");
        expect(client.listenerCount("ready")).toBe(0);
        expect(client.listenerCount("end")).toBe(1);
        expect(client.listenerCount("close")).toBe(1);
        expect(client.listenerCount("error")).toBe(1);
      } finally {
        backend.dispose();
      }
    },
  );
});
