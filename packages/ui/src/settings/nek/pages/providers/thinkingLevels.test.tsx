// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { NekModelConfig, NekThinkingLevel } from "@zcode/shared/nek-protocol";
import { NEK_THINKING_LEVELS } from "@zcode/shared/nek-protocol";
import { resolveModelThoughtOption } from "@/lib/modelThoughtOption.js";
import { mergeFetchedModels, modelConfigFromRow } from "../../lib/fetchedModels.js";
import { thinkingDraftFromModel, thinkingFieldsFromDraft } from "../../lib/thinkingLevels.js";
import { createNekTestEnv, installDomPolyfills } from "../../test/nekTestUtils.js";
import { ModelEditorDialog } from "./ModelEditorDialog.js";
import { modelConfigFromDraft, modelDraftFrom, type ModelDraft } from "./modelDraft.js";
import { ProvidersPage } from "./ProvidersPage.js";
import { providerDraftFromView, providerWriteFromDraft } from "./providerDraft.js";
import { modelThinkingLevels } from "./ModelTable.js";

const LOCAL = { kind: "local" as const };
const model: NekModelConfig = {
  id: "gpt-6.1-sol",
  reasoning: true,
  thinkingLevelMap: { off: null, minimal: null },
};
const BASIC_LEVELS: NekThinkingLevel[] = ["low", "medium", "high"];
const FIVE_LEVELS: NekThinkingLevel[] = ["low", "medium", "high", "xhigh", "max"];

beforeEach(installDomPolyfills);
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("Anthropic thinking transport", () => {
  const gateway = { id: "new-api", api: "anthropic-messages", baseUrl: "https://gateway.invalid" };
  const legacy = {
    id: "claude-opus-5-5",
    reasoning: true,
    thinkingLevelMap: { off: null, xhigh: "xhigh", max: "max" },
    compat: { supportsStrictTools: true },
  };

  it("repairs a legacy inherited endpoint on explicit save without touching other models", async () => {
    const env = createNekTestEnv();
    const machine = env.config.machines.get("local")!;
    const other = { ...legacy, id: "other", api: "openai-responses" };
    machine.models.value = [{ ...gateway, models: [legacy, other] }];
    render(<ProvidersPage />, { wrapper: env.wrapper });
    const repair = await screen.findByRole("button", { name: "等级映射未生效 · 编辑" });
    fireEvent.click(repair);
    expect(screen.getByRole("radio", { name: /推理等级/ }).getAttribute("aria-checked")).toBe(
      "true",
    );
    expect(screen.getByText(/保存模型后将按等级发送/)).toBeTruthy();
    expect(machine.models.value[0]!.models[0]).toEqual(legacy);
    fireEvent.click(screen.getByRole("button", { name: "保存模型" }));
    await waitFor(() =>
      expect(machine.models.value[0]!.models[0]?.compat?.forceAdaptiveThinking).toBe(true),
    );
    const [saved, untouched] = machine.models.value[0]!.models;
    expect(saved).toMatchObject(legacy);
    expect(saved).not.toHaveProperty("api");
    expect(untouched).toEqual(other);
    await waitFor(() => expect(screen.queryByText("等级映射未生效 · 编辑")).toBeNull());
  });

  it("checking Max switches a budget model to effort; explicit budget excludes advanced levels", async () => {
    const env = createNekTestEnv();
    const original = {
      id: "custom",
      api: gateway.api,
      reasoning: true,
      compat: { forceAdaptiveThinking: false },
    };
    const onSave = vi.fn(async (_draft: ModelDraft) => {});
    render(
      <ModelEditorDialog
        open
        model={original}
        providerApi="openai-responses"
        providerBaseUrl={gateway.baseUrl}
        defaultLevel={undefined}
        otherIds={new Set()}
        onOpenChange={() => {}}
        onSave={onSave}
      />,
      { wrapper: env.wrapper },
    );
    expect(screen.getByText(/budget_tokens/)).toBeTruthy();
    fireEvent.click(screen.getByRole("checkbox", { name: "最高" }));
    expect(screen.getByText(/output_config.effort/)).toBeTruthy();
    fireEvent.click(screen.getByRole("radio", { name: /思考预算/ }));
    expect(screen.getByRole("checkbox", { name: "最高" }).getAttribute("aria-checked")).toBe(
      "false",
    );
    fireEvent.click(screen.getByRole("checkbox", { name: "很高" }));
    fireEvent.click(screen.getByRole("button", { name: "保存模型" }));
    await waitFor(() => expect(onSave).toHaveBeenCalledOnce());
    expect(modelConfigFromDraft(onSave.mock.calls[0]![0], original)).toMatchObject({
      compat: { forceAdaptiveThinking: true },
      thinkingLevelMap: { xhigh: "xhigh", max: null },
    });
  });

  it("respects provider inheritance, custom mappings, basic budget models and non-Anthropic overrides", () => {
    const basic = { id: "basic", reasoning: true };
    const draft = modelDraftFrom(basic, undefined);
    expect(modelConfigFromDraft(draft, basic, gateway)).not.toHaveProperty("compat");
    expect(modelConfigFromDraft(draft, undefined, gateway).compat).toEqual({
      forceAdaptiveThinking: true,
    });
    const custom = { ...basic, thinkingLevelMap: { high: "medium" } };
    expect(modelConfigFromDraft(modelDraftFrom(custom, undefined), custom, gateway)).toMatchObject({
      compat: { forceAdaptiveThinking: true },
      thinkingLevelMap: { high: "medium" },
    });
    const inherited = {
      ...gateway,
      compat: { forceAdaptiveThinking: true, supportsStrictTools: true },
    };
    expect(
      modelConfigFromDraft(modelDraftFrom(legacy, undefined), legacy, inherited).compat,
    ).toEqual(legacy.compat);
    expect(
      modelConfigFromDraft({ ...draft, thinkingMode: "budget" }, basic, inherited).compat,
    ).toEqual({ forceAdaptiveThinking: false });
    expect(
      modelConfigFromDraft({ ...draft, api: "openai-responses" }, undefined, gateway),
    ).not.toHaveProperty("compat");
    expect(
      modelConfigFromDraft(modelDraftFrom(undefined, undefined), undefined, gateway),
    ).not.toHaveProperty("compat");
  });

  it("a provider protocol change only upgrades affected models", () => {
    const other = { ...legacy, id: "other", api: "openai-responses" };
    const provider = {
      ...gateway,
      api: "openai-completions",
      apiKey: { kind: "none" as const },
      overridesBuiltin: false,
      models: [legacy, other],
    };
    const draft = providerDraftFromView(provider);
    const saved = providerWriteFromDraft({ ...draft, api: "anthropic-messages" }, provider);
    expect(saved.models[0]?.compat).toEqual({ ...legacy.compat, forceAdaptiveThinking: true });
    expect(saved.models[1]).toEqual(other);
  });
});

describe("thinking level configuration", () => {
  it("TL1/TL2: implicit advanced levels are absent from both the table and editor draft", () => {
    expect(modelThinkingLevels(model)).toEqual(BASIC_LEVELS);
    expect([...thinkingDraftFromModel(model).enabled]).toEqual(BASIC_LEVELS);
    expect(modelThinkingLevels({ ...model, reasoning: false })).toEqual([]);
  });

  it("TL3: selecting advanced levels writes explicit mappings even with blank raw inputs", () => {
    const draft = thinkingDraftFromModel(model);
    expect(
      thinkingFieldsFromDraft({ ...draft, enabled: new Set(FIVE_LEVELS), raw: { max: "  " } }),
    ).toEqual({
      reasoning: true,
      thinkingLevelMap: { off: null, minimal: null, xhigh: "xhigh", max: "max" },
    });
  });

  it("TL3/TL5: custom mappings survive save/reopen and disabled levels stay null", () => {
    const fields = thinkingFieldsFromDraft({
      reasoning: true,
      enabled: new Set(FIVE_LEVELS),
      raw: { high: " 32000 ", xhigh: " extra-high ", max: "xhigh", off: "none" },
    });
    expect(fields.thinkingLevelMap).toEqual({
      off: null,
      minimal: null,
      high: "32000",
      xhigh: "extra-high",
      max: "xhigh",
    });
    const reopened = thinkingDraftFromModel(fields);
    expect([...reopened.enabled]).toEqual(FIVE_LEVELS);
    expect(reopened.raw).toEqual({ high: "32000", xhigh: "extra-high", max: "xhigh" });
    expect(
      thinkingFieldsFromDraft({ ...reopened, enabled: new Set<NekThinkingLevel>(BASIC_LEVELS) })
        .thinkingLevelMap,
    ).toEqual({ off: null, minimal: null, high: "32000", xhigh: null, max: null });
    expect(thinkingFieldsFromDraft({ ...reopened, reasoning: false })).toEqual({
      reasoning: false,
      thinkingLevelMap: undefined,
    });
  });

  it("TL3: clearing an enabled advanced raw value restores an explicit identity mapping", () => {
    const draft = thinkingDraftFromModel({
      reasoning: true,
      thinkingLevelMap: { xhigh: "", max: "" },
    });
    expect(thinkingFieldsFromDraft(draft).thinkingLevelMap).toEqual({ xhigh: "xhigh", max: "max" });
  });

  it("TL4: imports retain both advanced levels instead of silently omitting their mappings", () => {
    const [row] = mergeFetchedModels(
      [{ id: model.id, reasoning: true, thinkingLevels: FIVE_LEVELS }],
      [],
      new Set(),
    );
    const saved = modelConfigFromRow(row!);
    expect(saved.thinkingLevelMap).toEqual({
      off: null,
      minimal: null,
      xhigh: "xhigh",
      max: "max",
    });
    expect(modelThinkingLevels(saved)).toEqual(FIVE_LEVELS);
    expect([...thinkingDraftFromModel(saved).enabled]).toEqual(FIVE_LEVELS);
  });

  it("TL4: importing every level still writes the two required advanced mappings", () => {
    const [row] = mergeFetchedModels(
      [{ id: model.id, reasoning: true, thinkingLevels: [...NEK_THINKING_LEVELS] }],
      [],
      new Set(),
    );
    expect(modelConfigFromRow(row!).thinkingLevelMap).toEqual({ xhigh: "xhigh", max: "max" });
  });

  it("TL4: imports preserve catalog raw mappings without borrowing routing", () => {
    const [row] = mergeFetchedModels(
      [{ id: model.id }],
      [
        {
          provider: "openai",
          id: model.id,
          name: model.id,
          api: "openai-responses",
          reasoning: true,
          thinkingLevels: FIVE_LEVELS,
          thinkingLevelMap: { off: null, minimal: null, xhigh: "very_high", max: "xhigh" },
          contextWindow: 800_000,
          maxTokens: 125_000,
          input: ["text"],
        },
      ],
      new Set(),
    );
    const saved = modelConfigFromRow(row!);
    expect(saved.thinkingLevelMap).toEqual({
      off: null,
      minimal: null,
      xhigh: "very_high",
      max: "xhigh",
    });
    expect(saved).not.toHaveProperty("api");
    expect(saved).not.toHaveProperty("baseUrl");
  });

  it("TL2/TL3/TL5: checkbox selection survives persistence, reopen and chat option projection", async () => {
    const env = createNekTestEnv();
    const initial = await env.config.readModelsConfig(LOCAL);
    await env.config.addModels(LOCAL, "deepseek", [model], { revision: initial.revision });
    const onSave = vi.fn(async (draft: ModelDraft) => {
      const doc = await env.config.readModelsConfig(LOCAL);
      await env.config.saveModel(LOCAL, "deepseek", modelConfigFromDraft(draft, model), {
        revision: doc.revision,
      });
    });
    const props = {
      providerApi: "openai-responses",
      providerBaseUrl: "https://gateway.invalid/v1",
      defaultLevel: undefined,
      otherIds: new Set<string>(),
      onOpenChange: () => {},
      onSave,
    };
    const view = render(<ModelEditorDialog open model={model} {...props} />, {
      wrapper: env.wrapper,
    });
    for (const name of ["很高", "最高"]) {
      const checkbox = screen.getByRole("checkbox", { name });
      expect(checkbox.getAttribute("aria-checked")).toBe("false");
      fireEvent.click(checkbox);
    }
    fireEvent.click(screen.getByRole("button", { name: "保存模型" }));
    await waitFor(() => expect(onSave).toHaveBeenCalledOnce());
    await waitFor(async () => {
      const doc = await env.config.readModelsConfig(LOCAL);
      const saved = doc.providers
        .find((provider) => provider.id === "deepseek")!
        .models.find((candidate) => candidate.id === model.id)!;
      expect(saved.thinkingLevelMap).toEqual({
        off: null,
        minimal: null,
        xhigh: "xhigh",
        max: "max",
      });
    });
    const available = await env.config.listAvailableModels(LOCAL);
    const saved = available.find((candidate) => candidate.id === model.id)!;
    expect(saved.thinkingLevels).toEqual(FIVE_LEVELS);
    expect(modelThinkingLevels(saved)).toEqual(FIVE_LEVELS);
    const option = resolveModelThoughtOption({
      providerId: "deepseek",
      modelId: model.id,
      currentValue: "max",
      modelSelectionView: {
        revision: 1,
        scope: { patterns: [], models: [], diagnostics: [] },
        providers: [
          {
            providerId: "deepseek",
            displayName: "DeepSeek",
            models: [
              {
                modelId: saved.id,
                displayName: saved.name,
                reasoningLevels: saved.thinkingLevels,
                supportsImage: false,
              },
            ],
          },
        ],
      },
    });
    expect(option?.options?.map((entry) => entry.value)).toEqual(FIVE_LEVELS);
    expect(option?.currentValue).toBe("max");
    view.rerender(<ModelEditorDialog open={false} model={saved} {...props} />);
    view.rerender(<ModelEditorDialog open model={saved} {...props} />);
    for (const name of ["很高", "最高"]) {
      expect(screen.getByRole("checkbox", { name }).getAttribute("aria-checked")).toBe("true");
    }
  });
});
