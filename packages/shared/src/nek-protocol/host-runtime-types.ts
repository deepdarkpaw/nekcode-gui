import type { NekConfigTargetInfo } from "./config-types.js";

export interface NekHostFingerprint {
  fingerprint: string;
  keyType: string;
  addedAt: number;
}

export interface NekHostRuntime {
  configConnection: {
    state: "connected" | "connecting" | "disconnected" | "failed";
    error?: string;
  };
  workspaceConnections: Array<{
    sessionId: string;
    workspacePath?: string;
    state: "connecting" | "connected" | "disconnected" | "reconnecting" | "failed" | "cancelled";
    serverVersion?: string;
  }>;
  guiServer: { state: "connected" | "disconnected"; version?: string };
  nekCore: NekConfigTargetInfo["nek"];
  checkedAt?: number;
}
