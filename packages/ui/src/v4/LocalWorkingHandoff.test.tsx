// @vitest-environment happy-dom
import { cleanup, render } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import type { ConversationRow } from "@zcode/shared/zcode-protocol-v4";
import { ZCodeIntlProvider } from "@/i18n/IntlProvider.js";
import { TooltipProvider } from "@/components/ui/tooltip.js";
import { DEFAULT_CODE_PREVIEW_SETTINGS } from "@/lib/codePreviewSettings.js";
import { ConversationTimeline } from "./ConversationTimeline.js";
import { useLocalUserInput, type LocalUserInput } from "./LocalUserInput.js";

const input: LocalUserInput = { text: "same prompt", attachments: [] };
const header: ConversationRow = {
  kind: "turnHeader",
  turnId: "new-turn",
  rowId: 1,
  createdAt: 1,
  createdAtSeq: 1,
  origin: "userInput",
  executionKind: "agent",
  state: "running",
  startedAt: 1,
};
const row: ConversationRow = {
  kind: "userInput",
  turnId: "new-turn",
  rowId: 2,
  createdAt: 1,
  createdAtSeq: 1,
  origin: "realUser",
  text: input.text,
};
const context = {
  workspacePath: "/fixture",
  sessionId: "session",
  theme: "dark" as const,
  codePreviewSettings: DEFAULT_CODE_PREVIEW_SETTINGS,
};
function Feedback({ value }: { value: LocalUserInput | null }) {
  useLocalUserInput(value);
  return null;
}
function timeline(rows: ConversationRow[], value: LocalUserInput | null) {
  return (
    <ZCodeIntlProvider initialLocale="zh-CN">
      <TooltipProvider>
        <ConversationTimeline
          sessionKey="session"
          rows={rows}
          totalCount={rows.length}
          rowContext={context}
          bottomDock={<Feedback value={value} />}
        />
      </TooltipProvider>
    </ZCodeIntlProvider>
  );
}
afterEach(cleanup);
it.each([true, false])(
  "shows work during the silent response and hands it to the real turn exactly once (row first=%s)",
  (rowFirst) => {
    const { container, rerender } = render(timeline([], input));
    const assertPair = () => {
      expect(container.querySelectorAll("[data-v4-user-input-bubble]")).toHaveLength(1);
      expect(container.querySelectorAll("[data-conversation-work-divider]")).toHaveLength(1);
    };
    assertPair();
    expect(container.querySelector("[data-local-working]")?.textContent).toBe("工作中");
    expect(container.querySelector("[data-row-id]")).toBeNull();
    rerender(
      rowFirst
        ? timeline([row], { ...input, echoedTurnId: row.turnId })
        : timeline([header], input),
    );
    assertPair();
    expect(!!container.querySelector("[data-local-working]")).toBe(rowFirst);
    rerender(timeline([header, row], null));
    assertPair();
    // The real running header takes over the timer, not a toggle for an empty work history.
    expect(container.querySelector("[data-conversation-work-divider]")?.textContent).toContain(
      "工作中",
    );
    expect(container.querySelector("[data-conversation-work-divider] button")).toBeNull();
    expect(container.querySelector("[data-local-working]")).toBeNull();
  },
);
