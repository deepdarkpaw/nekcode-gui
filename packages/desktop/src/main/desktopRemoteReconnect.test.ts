import { afterEach, describe, expect, it, vi } from "vitest";

import { buildSshConnectionKey } from "@zcode/shared";
import type { RemoteConnectionStatusEvent } from "@zcode/shared/nek-protocol";
import {
  createDesktopRemoteReconnect,
  desktopRemoteInteraction,
} from "./desktopRemoteReconnect.js";

const physicalId = buildSshConnectionKey({
  kind: "ssh",
  host: "build.example",
  username: "dev",
  sshConfigAlias: "build",
  password: "fixture-only",
});
const status = (kind: "disconnected" | "connected") => ({
  type: "remote-connection-status",
  event: { connectionId: physicalId, kind },
});

function fakeChild() {
  const posted: unknown[] = [];
  return { posted, postMessage: (message: unknown) => posted.push(message) };
}

describe("createDesktopRemoteReconnect", () => {
  const disposers: Array<() => void> = [];
  afterEach(() => {
    for (const dispose of disposers.splice(0)) dispose();
  });

  it("projects one physical SSH status onto every bound logical session", async () => {
    const statuses: RemoteConnectionStatusEvent[] = [];
    disposers.push(desktopRemoteInteraction.onRemoteConnectionStatus((e) => statuses.push(e)));
    const disconnected: string[] = [];
    const reattached: string[] = [];
    const reconnect = createDesktopRemoteReconnect({
      reattach: async (sessionId) => {
        reattached.push(sessionId);
      },
      disconnect: (sessionId) => disconnected.push(sessionId),
      onError: () => undefined,
    });
    const child = fakeChild();
    const other = fakeChild();
    disposers.push(reconnect.bind("session-a", physicalId, child));
    disposers.push(reconnect.bind("session-b", physicalId, child));

    expect(reconnect.receive(other, status("disconnected"))).toBe(true);
    expect(disconnected).toEqual([]);

    reconnect.receive(child, status("disconnected"));
    expect(disconnected).toEqual(["session-a", "session-b"]);
    expect(statuses.filter((e) => e.kind === "disconnected").map((e) => e.connectionId)).toEqual([
      "session-a",
      "session-b",
    ]);

    reconnect.receive(child, status("connected"));
    expect(statuses.some((e) => e.kind === "connected")).toBe(false);
    await Promise.resolve();
    expect(statuses.filter((e) => e.kind === "connected").map((e) => e.connectionId)).toEqual([
      "session-a",
      "session-b",
    ]);
    expect(reattached).toEqual(["session-a", "session-b"]);
    expect(reconnect.receive(child, { type: "something-else" })).toBe(false);
  });

  it("turns a renderer retry into a command for the host that owns the connection", async () => {
    const reconnect = createDesktopRemoteReconnect({
      reattach: async () => undefined,
      disconnect: () => undefined,
      onError: () => undefined,
    });
    const child = fakeChild();
    disposers.push(reconnect.bind("session-a", physicalId, child));
    reconnect.receive(child, status("disconnected"));
    await desktopRemoteInteraction.retryNow("session-a");
    await desktopRemoteInteraction.cancelReconnect("session-a");
    expect(child.posted).toEqual([
      { type: "remote-reconnect-command", connectionId: physicalId, action: "retry" },
      { type: "remote-reconnect-command", connectionId: physicalId, action: "cancel" },
    ]);
  });

  it("ignores stale renderer completions after a second disconnect or session disposal", async () => {
    const statuses: RemoteConnectionStatusEvent[] = [];
    disposers.push(desktopRemoteInteraction.onRemoteConnectionStatus((e) => statuses.push(e)));
    const first = Promise.withResolvers<void>();
    const next = Promise.withResolvers<void>();
    const onError = vi.fn();
    const reconnect = createDesktopRemoteReconnect({
      reattach: vi.fn().mockReturnValueOnce(first.promise).mockReturnValueOnce(next.promise),
      disconnect: vi.fn(),
      onError,
    });
    const child = fakeChild();
    const unbind = reconnect.bind("session-a", physicalId, child);
    disposers.push(unbind);
    reconnect.receive(child, status("disconnected"));
    reconnect.receive(child, status("connected"));
    reconnect.receive(child, status("disconnected"));
    first.reject(new Error("stale attachment"));
    await Promise.resolve();
    reconnect.receive(child, status("connected"));
    unbind();
    next.resolve();
    await Promise.resolve();
    expect(statuses.map((e) => e.kind)).toEqual(["disconnected", "disconnected"]);
    expect(onError).not.toHaveBeenCalled();
    await expect(desktopRemoteInteraction.retryNow("session-a")).rejects.toThrow("unavailable");
  });

  it("reports a failed reattachment and manually retries just the workspace port", async () => {
    const statuses: RemoteConnectionStatusEvent[] = [];
    disposers.push(desktopRemoteInteraction.onRemoteConnectionStatus((e) => statuses.push(e)));
    const errors: unknown[] = [];
    const retry = Promise.withResolvers<void>();
    const reattach = vi
      .fn()
      .mockRejectedValueOnce(new Error("window gone"))
      .mockReturnValueOnce(retry.promise);
    const reconnect = createDesktopRemoteReconnect({
      reattach,
      disconnect: () => undefined,
      onError: (_sessionId, error) => errors.push(error),
    });
    const child = fakeChild();
    disposers.push(reconnect.bind("session-a", physicalId, child));
    reconnect.receive(child, status("disconnected"));
    reconnect.receive(child, status("connected"));
    await Promise.resolve();
    expect(statuses.at(-1)).toEqual({
      connectionId: "session-a",
      kind: "failed",
      message: "window gone",
    });
    expect(errors).toHaveLength(1);
    await Promise.all([
      desktopRemoteInteraction.retryNow("session-a"),
      desktopRemoteInteraction.retryNow("session-a"),
    ]);
    expect(reattach).toHaveBeenCalledTimes(2);
    expect(statuses.at(-1)?.kind).toBe("reconnecting");
    expect(child.posted).toEqual([]);
    retry.resolve();
    await Promise.resolve();
    expect(statuses.at(-1)).toEqual({ connectionId: "session-a", kind: "connected" });
  });
});
