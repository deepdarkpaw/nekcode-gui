import { remoteDesktopMessageSchema } from "@zcode/shared";
import type { RemoteConnectionStatusEvent } from "@zcode/shared/nek-protocol";
import { NekRemoteInteractionHostService } from "./desktopMainIpcNekRemote.js";

export const desktopRemoteInteraction = new NekRemoteInteractionHostService();

type ReconnectHost = { postMessage(message: unknown): void };
interface WorkspaceBinding {
  physicalId: string;
  child: ReconnectHost;
  transport: RemoteConnectionStatusEvent["kind"];
  /** A symbol identifies the pending renderer port; disconnect/unbind invalidates its result. */
  attachment: "ready" | "detached" | symbol;
}

/** Host recovers SSH; Main reports a logical workspace online only after its renderer port is ready. */
export function createDesktopRemoteReconnect(options: {
  reattach(sessionId: string): Promise<void>;
  disconnect(sessionId: string): void;
  onError(sessionId: string, error: unknown): void;
}) {
  const bindings = new Map<string, WorkspaceBinding>();

  function reattach(sessionId: string, binding: WorkspaceBinding) {
    if (binding.attachment !== "detached") return;
    const attempt = Symbol();
    binding.attachment = attempt;
    const isCurrent = () => bindings.get(sessionId) === binding && binding.attachment === attempt;
    void options.reattach(sessionId).then(
      () => {
        if (!isCurrent()) return;
        binding.attachment = "ready";
        desktopRemoteInteraction.emitStatus({ connectionId: sessionId, kind: "connected" });
      },
      (error: unknown) => {
        if (!isCurrent()) return;
        binding.attachment = "detached";
        desktopRemoteInteraction.emitStatus({
          connectionId: sessionId,
          kind: "failed",
          message: error instanceof Error ? error.message : String(error),
        });
        options.onError(sessionId, error);
      },
    );
  }

  return {
    bind(sessionId: string, physicalId: string | undefined, child: ReconnectHost) {
      if (!physicalId) return () => undefined;
      const binding: WorkspaceBinding = {
        physicalId,
        child,
        transport: "connected",
        attachment: "ready",
      };
      const command = (action: "retry" | "cancel") =>
        child.postMessage({ type: "remote-reconnect-command", connectionId: physicalId, action });
      const detach = desktopRemoteInteraction.attachReconnectAdapter(sessionId, {
        retryNow: () => {
          if (binding.transport !== "connected") return command("retry");
          if (binding.attachment !== "detached") return;
          // SSH is already healthy: repeating the physical retry is a no-op in the Host.
          desktopRemoteInteraction.emitStatus({
            connectionId: sessionId,
            kind: "reconnecting",
            attempt: 1,
            max: 1,
            nextDelayMs: 0,
          });
          reattach(sessionId, binding);
        },
        cancelReconnect: () => command("cancel"),
        dispose: () => undefined,
      });
      bindings.set(sessionId, binding);
      return () => {
        if (bindings.get(sessionId) !== binding) return;
        bindings.delete(sessionId);
        detach();
      };
    },
    receive(child: ReconnectHost, raw: unknown): boolean {
      const parsed = remoteDesktopMessageSchema.safeParse(raw);
      if (!parsed.success || parsed.data.type !== "remote-connection-status") return false;
      const event = parsed.data.event;
      for (const [sessionId, binding] of bindings) {
        if (binding.child !== child || binding.physicalId !== event.connectionId) continue;
        const previous = binding.transport;
        binding.transport = event.kind;
        if (event.kind === "connected") {
          if (previous !== "connected") reattach(sessionId, binding);
          continue;
        }
        binding.attachment = "detached";
        if (event.kind === "disconnected") options.disconnect(sessionId);
        desktopRemoteInteraction.emitStatus({ ...event, connectionId: sessionId });
      }
      return true;
    },
  };
}
