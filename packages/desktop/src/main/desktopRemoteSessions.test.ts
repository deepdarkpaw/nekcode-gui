import { EventEmitter } from "node:events";
import type { BrowserWindow, MessagePortMain, UtilityProcess } from "electron";
import { expect, it, vi } from "vitest";
import {
  buildSshConnectionKey,
  HostMessageTypes,
  HostResponseTypes,
  stripRemoteTargetSecrets,
} from "@zcode/shared";
import { desktopRemoteInteraction } from "./desktopRemoteReconnect.js";
import type { NekRemoteHost } from "@zcode/shared/nek-protocol";
import { createRemoteWorkspaceSessionManager } from "./desktopRemoteSessions.js";

const windows = vi.hoisted(() => [] as BrowserWindow[]);
vi.mock("electron", () => ({
  BrowserWindow: { getAllWindows: () => windows },
  MessageChannelMain: class {},
}));

it("reconnects a password/alias workspace on its real SSH route and only exposes the acknowledged renderer port", async () => {
  const host = Object.assign(new EventEmitter(), { pid: 1, postMessage: vi.fn() });
  const webContents = { id: 7, isDestroyed: () => false, postMessage: vi.fn(), send: vi.fn() };
  const win = { webContents, isDestroyed: () => false } as unknown as BrowserWindow;
  windows.push(win);
  const manager = createRemoteWorkspaceSessionManager({
    logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
    windowHostProcessMap: new Map([[webContents.id, host as unknown as UtilityProcess]]),
    resolveRemoteAssetDirs: () => ({}),
    createMessageChannel: () => ({ port1: {} as MessagePortMain, port2: {} as MessagePortMain }),
  });
  const target = {
    kind: "ssh" as const,
    host: "fixture.invalid",
    username: "dev",
    sshConfigAlias: "build",
    password: "fixture-only",
  };
  const physicalId = buildSshConnectionKey(target);
  const sanitized = stripRemoteTargetSecrets(target);
  const sessionId = "logical-build";
  const scope = { workspacePath: "/repo", workspaceIdentity: "remote:build:/repo" };
  const status = (kind: "disconnected" | "connected") =>
    host.emit("message", {
      type: "remote-connection-status",
      event: { connectionId: physicalId, kind },
    });
  const confirm = () =>
    manager.confirmRendererAttachmentReady(
      webContents.id,
      webContents.postMessage.mock.lastCall![1],
    );
  try {
    const connected = manager.createRemoteWorkspaceSession(win, target, "request", scope);
    host.emit("message", {
      type: HostResponseTypes.RemoteWorkspaceConnected,
      requestId: "request",
      descriptor: { remoteSessionId: sessionId, generation: 1, target: sanitized, ...scope },
    });
    confirm();
    expect(await connected).toBe(sessionId);
    expect(webContents.postMessage.mock.lastCall![1].target).not.toHaveProperty("password");
    const projected = manager.addWorkspaceConnectionStatus([
      {
        connectionId: "saved-build",
        alias: "build",
        target: sanitized,
        authMethod: "password",
        fingerprints: [],
        state: "disconnected",
        nek: { state: "unknown" },
      } satisfies NekRemoteHost,
    ]);
    expect(projected[0]?.state).toBe("disconnected");
    expect(projected[0]?.workspaceConnections).toBe(1);
    expect(projected[0]?.runtime?.workspaceConnections).toEqual([
      expect.objectContaining({ sessionId, state: "connected", workspacePath: "/repo" }),
    ]);
    status("disconnected");
    expect(manager.hasAttachableRemoteSession({ remoteSessionId: sessionId })).toBe(false);
    expect(host.postMessage).toHaveBeenCalledWith(
      expect.objectContaining({ type: HostMessageTypes.DetachServicePort }),
    );
    await desktopRemoteInteraction.retryNow(sessionId);
    expect(host.postMessage).toHaveBeenLastCalledWith({
      type: "remote-reconnect-command",
      connectionId: physicalId,
      action: "retry",
    });
    expect(physicalId).not.toContain(target.password);
    status("connected");
    expect(webContents.postMessage).toHaveBeenCalledTimes(2);
    expect(manager.hasAttachableRemoteSession({ remoteSessionId: sessionId })).toBe(false);
    confirm();
    expect(manager.hasAttachableRemoteSession({ remoteSessionId: sessionId })).toBe(true);
    manager.disposeRemoteWorkspaceSession(sessionId);
    await expect(desktopRemoteInteraction.retryNow(sessionId)).rejects.toThrow("unavailable");
  } finally {
    await manager.disposeAllAndWaitForAppShutdown("test");
    windows.pop();
  }
});
