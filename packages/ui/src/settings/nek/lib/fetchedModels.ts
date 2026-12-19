/**
 * "获取模型列表"结果整理：新模型元数据的取值顺序
 * 1. 接口返回；2. nek 内置目录；3. nek 默认值（上下文 128000、最大输出 16384）。
 */
import type {
  NekCatalogModel,
  NekFetchModelsResult,
  NekModelConfig,
  NekRemoteModel,
  NekThinkingLevel,
} from "@zcode/shared/nek-protocol";
import {
  anthropicThinking,
  thinkingDraftFromModel,
  thinkingFieldsFromDraft,
  type ThinkingProvider,
} from "./thinkingLevels.js";

export const NEK_DEFAULT_CONTEXT_WINDOW = 128_000;
export const NEK_DEFAULT_MAX_TOKENS = 16_384;

export type MetadataSource = "api" | "catalog" | "default";

export interface FetchedModelRow {
  id: string;
  name?: string;
  contextWindow: number;
  maxTokens: number;
  reasoning: boolean;
  thinkingLevels: NekThinkingLevel[];
  thinkingLevelMap?: NekCatalogModel["thinkingLevelMap"];
  input: Array<"text" | "image">;
  source: MetadataSource;
  alreadyAdded: boolean;
}

function hasApiMetadata(model: NekRemoteModel): boolean {
  return model.contextWindow !== undefined || model.maxTokens !== undefined;
}

function rowFromRemote(
  remote: NekRemoteModel,
  catalog: NekCatalogModel | undefined,
  alreadyAdded: boolean,
): FetchedModelRow {
  const source: MetadataSource = hasApiMetadata(remote) ? "api" : catalog ? "catalog" : "default";
  const name = remote.name?.trim();
  const reasoning = remote.reasoning ?? catalog?.reasoning ?? false;
  return {
    id: remote.id,
    name: name && name.toLowerCase() !== remote.id.toLowerCase() ? name : catalog?.name,
    contextWindow: remote.contextWindow ?? catalog?.contextWindow ?? NEK_DEFAULT_CONTEXT_WINDOW,
    maxTokens: remote.maxTokens ?? catalog?.maxTokens ?? NEK_DEFAULT_MAX_TOKENS,
    reasoning,
    thinkingLevels: reasoning
      ? (remote.thinkingLevels ?? (catalog?.reasoning ? catalog.thinkingLevels : []))
      : [],
    ...(reasoning && catalog?.thinkingLevelMap
      ? { thinkingLevelMap: catalog.thinkingLevelMap }
      : {}),
    input: remote.input ?? catalog?.input ?? ["text"],
    source,
    alreadyAdded,
  };
}

/** 同名模型优先本服务商，其次原厂。其他网关的窗口、别名和思考映射只适用于该网关。 */
const NATIVE_PROVIDERS = new Set([
  "anthropic",
  "deepseek",
  "google",
  "minimax",
  "mistral",
  "moonshotai",
  "openai",
  "xai",
  "xiaomi",
  "zai",
]);

function catalogPriority(model: NekCatalogModel, provider?: ThinkingProvider): number {
  if (model.provider === provider?.id) return 3;
  if (NATIVE_PROVIDERS.has(model.provider)) return 2;
  return model.api === provider?.api ? 1 : 0;
}

/** 合并接口结果与内置目录；按接口顺序，去重。 */
export function mergeFetchedModels(
  remote: readonly NekRemoteModel[],
  catalog: readonly NekCatalogModel[],
  existingIds: ReadonlySet<string>,
  provider?: ThinkingProvider,
): FetchedModelRow[] {
  const catalogById = new Map<string, NekCatalogModel>();
  for (const candidate of catalog) {
    const current = catalogById.get(candidate.id);
    if (current) {
      const delta = catalogPriority(candidate, provider) - catalogPriority(current, provider);
      if (delta < 0 || (delta === 0 && candidate.provider >= current.provider)) continue;
    }
    catalogById.set(candidate.id, candidate);
  }
  const seen = new Set<string>();
  const rows: FetchedModelRow[] = [];
  for (const model of remote) {
    if (seen.has(model.id)) {
      continue;
    }
    seen.add(model.id);
    const canonical = catalogById.get(model.id.toLowerCase());
    const match =
      catalogById.get(model.id) ??
      (canonical && NATIVE_PROVIDERS.has(canonical.provider) ? canonical : undefined);
    rows.push(rowFromRemote(model, match, existingIds.has(model.id)));
  }
  return rows;
}

/** 行 → models.json 模型配置；支持等级之外的写成 null。 */
export function modelConfigFromRow(
  row: FetchedModelRow,
  api?: string,
  baseUrl?: string,
  provider?: ThinkingProvider,
): NekModelConfig {
  const config: NekModelConfig = {
    id: row.id,
    // Routing is an explicit import choice, never metadata borrowed from a matching catalog id.
    ...(api ? { api } : {}),
    ...(baseUrl ? { baseUrl } : {}),
    contextWindow: row.contextWindow,
    maxTokens: row.maxTokens,
    input: row.input,
  };
  if (row.name && row.name !== row.id) {
    config.name = row.name;
  }
  if (row.reasoning) {
    config.reasoning = true;
    if (row.thinkingLevels.length > 0) {
      const draft = thinkingDraftFromModel({
        reasoning: true,
        thinkingLevelMap: row.thinkingLevelMap,
      });
      config.thinkingLevelMap = thinkingFieldsFromDraft({
        ...draft,
        enabled: new Set(row.thinkingLevels),
      }).thinkingLevelMap;
    }
  }
  const compat = anthropicThinking(config, provider)?.compat;
  return compat ? { ...config, compat } : config;
}

export type FetchErrorKind = "auth" | "notFound" | "other";

export function classifyFetchError(
  result: Extract<NekFetchModelsResult, { ok: false }>,
): FetchErrorKind {
  if (result.status === 401 || result.status === 403) {
    return "auth";
  }
  return result.status === 404 ? "notFound" : "other";
}

/** 搜索：ID 或名称包含关键字（不区分大小写）。 */
export function filterFetchedModels(
  rows: readonly FetchedModelRow[],
  query: string,
): FetchedModelRow[] {
  const needle = query.trim().toLowerCase();
  if (needle === "") {
    return [...rows];
  }
  return rows.filter(
    (row) =>
      row.id.toLowerCase().includes(needle) || (row.name ?? "").toLowerCase().includes(needle),
  );
}
