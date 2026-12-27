import type { NekExtensionUiRequest } from "@zcode/shared/nek-protocol";
import type { PendingInteraction } from "@zcode/shared/zcode-protocol-v4";
import { describe, expect, it } from "vitest";
import {
  hasChatLoadingBlockingInteraction,
  isChatLoadingBlockingNekRequest,
  shouldShowTurnChatLoading,
} from "./chatLoadingVisibility.js";

function structured(kind: string): NekExtensionUiRequest {
  return { type: "extension_ui_request", id: kind, method: "structured", kind, payload: {} };
}

function dialog(method: "select" | "confirm" | "input" | "editor"): NekExtensionUiRequest {
  if (method === "select") {
    return { type: "extension_ui_request", id: method, method, title: "Choose", options: [] };
  }
  if (method === "confirm") {
    return { type: "extension_ui_request", id: method, method, title: "Confirm", message: "?" };
  }
  return { type: "extension_ui_request", id: method, method, title: "Input" };
}

const oldAskUserQuestion = {
  interactionId: "legacy-ask",
  payload: { kind: "userInput", toolName: "AskUserQuestion" },
} as PendingInteraction;

describe("chat loading visibility", () => {
  it("W2A-WAIT-1: uses nek active request kinds instead of card text", () => {
    expect(isChatLoadingBlockingNekRequest(structured("nek.ask_question"))).toBe(true);
    expect(isChatLoadingBlockingNekRequest(structured("nek.plan_review"))).toBe(true);
    expect(isChatLoadingBlockingNekRequest(structured("nek.switch_mode"))).toBe(true);
    expect(isChatLoadingBlockingNekRequest(dialog("confirm"))).toBe(true);
    expect(
      isChatLoadingBlockingNekRequest({
        type: "extension_ui_request",
        id: "notice",
        method: "notify",
        message: "not blocking",
      }),
    ).toBe(false);
  });

  it("W2A-WAIT-2: keeps v4 AskUserQuestion compatibility without blocking other userInput labels", () => {
    expect(hasChatLoadingBlockingInteraction([oldAskUserQuestion])).toBe(true);
    expect(
      hasChatLoadingBlockingInteraction([
        {
          interactionId: "legacy-other",
          payload: { kind: "userInput", toolName: "ExitPlanMode" },
        } as PendingInteraction,
      ]),
    ).toBe(false);
  });

  it("W2A-WAIT-3: an active request suppresses ChatLoading", () => {
    expect(
      shouldShowTurnChatLoading({
        blockedByActiveWork: false,
        blockedByInteraction: hasChatLoadingBlockingInteraction([], structured("nek.plan_review")),
        isLastTurn: true,
        isRunning: true,
        rows: [],
      }),
    ).toBe(false);
  });
});
