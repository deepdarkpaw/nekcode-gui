import type { NekSessionReloadOutcome } from "@zcode/shared/nek-protocol";

/** A failed reload cannot certify facts from the previous configuration. */
export class NekModelFactsReloadError extends Error {
  constructor(
    readonly detail: string,
    readonly outcome?: NekSessionReloadOutcome,
  ) {
    super(`nek 配置重载失败：${detail}`);
    this.name = "NekModelFactsReloadError";
  }
}

/** Preserve the failing port/command and original cause, never substitute empty facts. */
export class NekModelFactsReadError extends Error {
  constructor(
    readonly stage: string,
    cause: unknown,
  ) {
    super(
      `nek model facts ${stage} failed: ${cause instanceof Error ? cause.message : String(cause)}`,
      { cause },
    );
    this.name = "NekModelFactsReadError";
  }
}
