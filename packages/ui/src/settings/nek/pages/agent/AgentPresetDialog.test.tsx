// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { NekCatalogModel } from "@zcode/shared/nek-protocol";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createNekTestEnv, installDomPolyfills } from "../../test/nekTestUtils.js";
import { AgentPresetDialog } from "./AgentPresetDialog.js";

beforeEach(() => installDomPolyfills());
afterEach(() => cleanup());

it.each(["gpt-6.1-sol-worker", "代码审查 GPT-6.1", "team/reviewer"])(
  "AC-1 edits %s without deriving a filename",
  async (name) => {
    const initial = { name, description: "Before", instructions: "" };
    const onSave = vi.fn(async () => undefined);
    render(
      <AgentPresetDialog
        open
        editing
        initial={initial}
        onOpenChange={() => undefined}
        allowProjectScope={false}
        models={[]}
        onSave={onSave}
      />,
      { wrapper: createNekTestEnv().wrapper },
    );
    fireEvent.change(screen.getByDisplayValue("Before"), { target: { value: "After" } });
    fireEvent.click(screen.getByRole("button", { name: "保存预设" }));
    await waitFor(() =>
      expect(onSave).toHaveBeenCalledWith("global", { ...initial, description: "After" }),
    );
  },
);

it("AC-7 edits only explorer's model while preserving the read-only preset", async () => {
  const initial = {
    name: "explorer",
    description: "Read-only explorer",
    readonly: true,
    isBackground: false,
    autonomous: true,
    tools: ["read", "grep"],
    disallowedTools: [],
    instructions: "Explore without editing.",
  };
  const model: NekCatalogModel = {
    provider: "openai",
    id: "gpt-6.2",
    name: "GPT-6.2",
    api: "openai-completions",
    contextWindow: 128000,
    maxTokens: 16384,
    reasoning: true,
    thinkingLevels: ["low", "medium", "high"],
    input: ["text"],
  };
  const onSave = vi.fn(async () => undefined);
  render(
    <AgentPresetDialog
      open
      editing
      modelOnly
      initial={initial}
      scope="global"
      onOpenChange={() => undefined}
      allowProjectScope={false}
      models={[model]}
      onSave={onSave}
    />,
    { wrapper: createNekTestEnv().wrapper },
  );

  const select = screen.getByRole("combobox", { name: "模型" });
  fireEvent.keyDown(select, { key: "ArrowDown" });
  fireEvent.click(await screen.findByRole("option", { name: /GPT-6\.2/ }));
  fireEvent.click(screen.getByRole("button", { name: "保存模型设置" }));

  await waitFor(() =>
    expect(onSave).toHaveBeenCalledWith("global", {
      ...initial,
      model: "openai/gpt-6.2",
    }),
  );
});
