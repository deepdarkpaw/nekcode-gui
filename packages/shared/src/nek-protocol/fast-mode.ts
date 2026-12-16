import { compareSemverVersions } from "../forceUpdate.js";

/** Fast is a user-only premium option, first supported by nek 0.6.0-beta.6. */
export function nekSupportsFastMode(version: unknown): boolean {
  return typeof version === "string" && (compareSemverVersions(version, "0.6.0-beta.6") ?? -1) >= 0;
}

/** Mirrors nek's ai/src/fast-mode.ts. get_available_models exposes merged compat but not the computed capability. */
const OPENAI_FAST = new Set([
  "gpt-4o",
  "gpt-4o-mini",
  "gpt-4.1",
  "gpt-4.1-mini",
  "gpt-5.1",
  "gpt-5.2",
  "gpt-5.4",
  "gpt-5.4-mini",
  "gpt-5.5",
  "gpt-5.6-luna",
  "gpt-5.6-sol",
  "gpt-5.6-terra",
  "gpt-6-astra",
  "gpt-6-luna",
  "gpt-6-sol",
  "gpt-6.1-sol",
  "gpt-6.1-terra",
  "gpt-6.2-astra",
  "gpt-6.2-sol",
  "gpt-6.3-astra",
]);
const CLAUDE_FAST = new Set([
  "claude-opus-5",
  "claude-opus-5-5",
  "claude-fable-5-2",
  "claude-mythos-5-2",
]);

/** undefined = this adapter cannot request Fast, even with a custom gateway override. */
export function nekModelFastSupport(
  api: string,
  modelId: string,
  compat?: unknown,
): boolean | undefined {
  const supported =
    api === "anthropic-messages"
      ? CLAUDE_FAST
      : ["openai-responses", "openai-codex-responses", "openai-completions"].includes(api)
        ? OPENAI_FAST
        : undefined;
  if (!supported) return undefined;
  if (
    compat &&
    typeof compat === "object" &&
    "supportsFastMode" in compat &&
    typeof compat.supportsFastMode === "boolean"
  )
    return compat.supportsFastMode;
  const id = modelId
    .slice(modelId.lastIndexOf("/") + 1)
    .toLowerCase()
    .replace(/-(?:\d{4}-\d{2}-\d{2}|\d{8})$/, "");
  return supported.has(id);
}
