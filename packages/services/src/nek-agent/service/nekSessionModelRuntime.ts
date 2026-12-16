import type { NekModelRuntimeFreshness } from "@zcode/shared/nek-protocol";
import type { NekRpcProcess } from "../nekRpcProcess.js";
import type { NekAgentCommandTarget } from "./nekAgentServiceCommands.js";
import {
  isNekState,
  type NekMode,
  type NekModelSelection,
  type NekSessionRecord,
  type NekThoughtLevel,
} from "./types.js";

export interface NekInputSelection {
  model?: NekModelSelection;
  thinking?: NekThoughtLevel;
  mode?: NekMode;
}

/** A composer submits its entire selection every time. Only actual changes should append history. */
export async function applyNekInputSelection(
  { client, modelRuntime }: NekAgentCommandTarget,
  { model, thinking, mode }: NekInputSelection,
): Promise<boolean> {
  const apply = async (requiresModelRebind: boolean) => {
    const [state, extension] = await Promise.all([
      model || thinking ? client.call({ type: "get_state" }) : undefined,
      mode ? client.call({ type: "extension_call", method: "nek.get_state" }) : undefined,
    ]);
    const activeMode = isNekState(extension?.result) ? extension.result.mode : undefined;
    if (mode && !activeMode) throw new Error("nek returned an invalid mode state");
    // An identical ID after a models.json reload can denote a different endpoint/model object.
    const changeModel =
      model &&
      (requiresModelRebind ||
        state?.model?.provider !== model.provider ||
        state.model.id !== model.modelId);
    if (changeModel) await client.call({ type: "set_model", ...model });
    // Switching/rebinding a model can reset its effective thinking level.
    const changeThinking = thinking && (changeModel || state?.thinkingLevel !== thinking);
    if (changeThinking) await client.call({ type: "set_thinking_level", level: thinking });
    const changeMode = mode && activeMode !== mode;
    if (changeMode)
      await client.call({ type: "extension_call", method: "nek.set_mode", params: { mode } });
    return Boolean(changeModel || changeThinking || changeMode);
  };
  return model && modelRuntime ? await modelRuntime.run("selection", apply) : await apply(false);
}

/** Retire the model admission lease before releasing event subscriptions/process identity. */
export function detachNekSessionProcess(record: NekSessionRecord): void {
  record.projector?.queueImages.clear();
  record.historyStream?.dispose();
  record.historyStream = undefined;
  record.modelRuntime?.dispose();
  record.modelRuntime = undefined;
  record.detachEvents?.();
  record.detachEvents = undefined;
  record.detachExit?.();
  record.detachExit = undefined;
  record.process = undefined;
  record.lastOutcome = undefined;
}

/** The lease closes over the exact process; reload never acquires/reopens a session. */
export function bindNekSessionModelRuntime(
  record: NekSessionRecord,
  process: NekRpcProcess,
  freshness?: NekModelRuntimeFreshness,
): void {
  if (
    !freshness ||
    record.modelRuntime ||
    record.process !== process ||
    record.closing ||
    record.readonly
  )
    return;
  const isWritable = () => !record.closing && !record.readonly && record.process === process;
  const assertLive = () => {
    if (!isWritable()) throw new Error("nek process changed or closed; retry");
  };
  record.modelRuntime = freshness.register({
    sessionKey: record.key,
    cwd: record.cwd,
    isWritable,
    call: (command) => {
      assertLive();
      return process.client.call(command);
    },
    reload: async () => {
      assertLive();
      const result = await process.client.call({ type: "reload" });
      assertLive();
      return result;
    },
    rebindModel: async () => {
      assertLive();
      const state = await process.client.call({ type: "get_state" });
      assertLive();
      if (state.model)
        await process.client.call({
          type: "set_model",
          provider: state.model.provider,
          modelId: state.model.id,
        });
    },
  });
}
