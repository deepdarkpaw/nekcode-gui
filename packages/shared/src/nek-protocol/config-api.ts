/**
 * 设置中心 API 契约（renderer ↔ host）。
 *
 * - renderer（`packages/ui/src/settings/nek/**`）只通过本接口读写 nek 配置；
 * - host / 远端 gui-server 的实现位于 `packages/services/src/nek-agent/`，底层是 nekConfigService
 *   （直接读写目标机器的 `~/.nek/agent/*`）与控制进程（`nek --mode rpc --control`）。
 * - 每个方法都带 `target`：本机或某个已连接的远程连接。配置写在 nek 所在的那台机器上。
 *
 * 并发：读取返回 `revision`；写入携带读取时的 `revision`，文件已被外部修改时以
 * `NekConfigConflictError`（`code: "conflict"`）拒绝，界面提示"配置已在外部修改"。
 */
import type {
  NekAgentPreset,
  NekAgentPresetsView,
  NekBuiltinTool,
  NekConfigRevision,
  NekConfigScope,
  NekConfigTarget,
  NekConfigTargetInfo,
  NekInstructionsView,
  NekCopyPreview,
  NekCopyResult,
  NekCopyResolution,
  NekCopySelection,
  NekLoginEvent,
  NekLoginSession,
  NekMcpConfigView,
  NekMcpImportPreview,
  NekModelConfig,
  NekModelsConfigView,
  NekProviderReferences,
  NekProviderRenamePreview,
  NekProviderWrite,
  NekSessionReloadOutcome,
  NekSettingsPatch,
  NekSettingsReadResult,
  NekYamlPatch,
  NekYamlReadResult,
} from "./config-types.js";
export type { INekSettingsHostApi } from "./config-types.js";
import type {
  NekAuthProviderStatus,
  NekCatalogModel,
  NekConfigDiagnostic,
  NekFetchModelsResult,
  NekMcpTestResult,
  NekModelScopeResult,
  NekProjectTrust,
  NekProviderDraft,
  NekTestProviderResult,
  NekTestWebSearchResult,
  NekThinkingLevel,
} from "./gui-rpc.js";
import type {
  NekMcpServerConfig,
  NekMcpServerOverride,
  NekMcpServerStatus,
} from "./gui-extension-api.js";
import type { INekResourceConfigApi } from "./resource-config.js";
export * from "./config-types.js";
export * from "./resource-config.js";

// ============================================================================
// API
// ============================================================================

export interface INekConfigApi extends INekResourceConfigApi {
  // ---- 目标 ----
  listTargets(): Promise<NekConfigTargetInfo[]>;

  // ---- 服务商与模型 ----
  readModelsConfig(target: NekConfigTarget, cwd?: string): Promise<NekModelsConfigView>;
  saveProvider(
    target: NekConfigTarget,
    provider: NekProviderWrite,
    options: { revision: string; isNew: boolean; cwd?: string },
  ): Promise<NekConfigRevision>;
  deleteProvider(
    target: NekConfigTarget,
    providerId: string,
    options: { revision: string; cwd?: string },
  ): Promise<NekConfigRevision>;
  getProviderReferences(
    target: NekConfigTarget,
    providerId: string,
    cwd?: string,
  ): Promise<NekProviderReferences>;
  previewProviderRename(
    target: NekConfigTarget,
    from: string,
    to: string,
    cwd?: string,
  ): Promise<NekProviderRenamePreview>;
  renameProvider(
    target: NekConfigTarget,
    from: string,
    to: string,
    options: { revision: string; cwd?: string },
  ): Promise<NekConfigRevision>;
  saveModel(
    target: NekConfigTarget,
    providerId: string,
    model: NekModelConfig,
    options: {
      revision: string;
      previousId?: string;
      cwd?: string;
      defaultThinkingLevel?: NekThinkingLevel | null;
      fastMode?: boolean;
    },
  ): Promise<NekConfigRevision>;
  addModels(
    target: NekConfigTarget,
    providerId: string,
    models: NekModelConfig[],
    options: { revision: string; cwd?: string },
  ): Promise<NekConfigRevision>;
  deleteModel(
    target: NekConfigTarget,
    providerId: string,
    modelId: string,
    options: { revision: string; cwd?: string },
  ): Promise<NekConfigRevision>;
  reorderModels(
    target: NekConfigTarget,
    providerId: string,
    modelIds: string[],
    options: { revision: string },
  ): Promise<NekConfigRevision>;
  fetchProviderModels(
    target: NekConfigTarget,
    source: { providerId: string; draft?: NekProviderDraft },
  ): Promise<NekFetchModelsResult>;
  testProvider(
    target: NekConfigTarget,
    source: { providerId: string; draft?: NekProviderDraft },
    modelId: string,
  ): Promise<NekTestProviderResult>;
  getModelCatalog(target: NekConfigTarget, ids?: string[]): Promise<NekCatalogModel[]>;
  /** 当前目标上可用的模型（`provider/id`），用于默认模型、压缩模型、子代理模型选择。 */
  listAvailableModels(target: NekConfigTarget): Promise<NekCatalogModel[]>;
  /** 由目标 nek 解析的工作区 CLI 模型范围；无 cwd 时只读全局范围。 */
  getModelScope(target: NekConfigTarget, cwd?: string): Promise<NekModelScopeResult>;
  /** 比对用户读到的范围，只在定义该范围的 settings.json 保存。 */
  saveModelScope(
    target: NekConfigTarget,
    patterns: string[],
    options: { cwd?: string; expectedPatterns: readonly string[] },
  ): Promise<NekConfigRevision>;
  /** nek 的内置工具清单（`list_builtin_tools`）：工具名、描述与默认启用状态。 */
  listBuiltinTools(target: NekConfigTarget): Promise<NekBuiltinTool[]>;

  // ---- settings.json ----
  readSettings(
    target: NekConfigTarget,
    scope: NekConfigScope,
    cwd?: string,
  ): Promise<NekSettingsReadResult>;
  patchSettings(
    target: NekConfigTarget,
    scope: NekConfigScope,
    patch: NekSettingsPatch,
    options: { revision: string; cwd?: string },
  ): Promise<NekConfigRevision>;
  testWebSearch(target: NekConfigTarget, query: string): Promise<NekTestWebSearchResult>;

  // ---- 账号登录 ----
  getAuthStatus(target: NekConfigTarget): Promise<NekAuthProviderStatus[]>;
  /** 开始登录；进度经 `onLoginEvent` 推送。 */
  startLogin(target: NekConfigTarget, provider: string): Promise<NekLoginSession>;
  answerLoginPrompt(loginId: string, promptId: string, value: string): Promise<void>;
  cancelLogin(loginId: string): Promise<void>;
  onLoginEvent(loginId: string, listener: (event: NekLoginEvent) => void): () => void;
  logout(target: NekConfigTarget, provider: string): Promise<void>;

  // ---- MCP ----
  readMcpConfig(
    target: NekConfigTarget,
    scope: NekConfigScope,
    cwd?: string,
  ): Promise<NekMcpConfigView>;
  saveMcpServer(
    target: NekConfigTarget,
    scope: NekConfigScope,
    entry: {
      name: string;
      config: NekMcpServerConfig | NekMcpServerOverride;
      previousName?: string;
    },
    options: { revision: string; cwd?: string },
  ): Promise<NekConfigRevision>;
  setMcpServerOverride(
    target: NekConfigTarget,
    name: string,
    override: NekMcpServerOverride,
    options: { revision: string; scope: NekConfigScope; cwd?: string },
  ): Promise<NekConfigRevision>;
  deleteMcpServer(
    target: NekConfigTarget,
    scope: NekConfigScope,
    name: string,
    options: { revision: string; cwd?: string },
  ): Promise<NekConfigRevision>;
  previewMcpImport(
    target: NekConfigTarget,
    scope: NekConfigScope,
    json: string,
    cwd?: string,
  ): Promise<NekMcpImportPreview>;
  testMcpServer(
    target: NekConfigTarget,
    source: { name: string; cwd?: string } | { config: NekMcpServerConfig },
  ): Promise<NekMcpTestResult>;
  /** 来自当前目标上运行中的会话进程；没有会话进程时返回 undefined。 */
  getMcpStatus(target: NekConfigTarget, cwd?: string): Promise<NekMcpServerStatus[] | undefined>;
  mcpServerAction(
    target: NekConfigTarget,
    name: string,
    action: "reconnect" | "login" | "logout",
    cwd?: string,
  ): Promise<NekMcpServerStatus>;

  // ---- nek.yaml、子代理预设、指令 ----
  readNekYaml(
    target: NekConfigTarget,
    scope: NekConfigScope,
    cwd?: string,
  ): Promise<NekYamlReadResult>;
  patchNekYaml(
    target: NekConfigTarget,
    scope: NekConfigScope,
    patch: NekYamlPatch,
    options: { revision: string; cwd?: string },
  ): Promise<NekConfigRevision>;
  listAgentPresets(target: NekConfigTarget, cwd?: string): Promise<NekAgentPresetsView>;
  saveAgentPreset(
    target: NekConfigTarget,
    scope: NekConfigScope,
    preset: NekAgentPreset,
    /** The revision binds an edit to its original file. Use `absent` only to create. */
    options: { revision: string; cwd?: string },
  ): Promise<NekConfigRevision>;
  deleteAgentPreset(
    target: NekConfigTarget,
    scope: NekConfigScope,
    path: string,
    options: { revision: string; cwd?: string },
  ): Promise<NekConfigRevision>;
  readInstructions(
    target: NekConfigTarget,
    scope: NekConfigScope,
    cwd?: string,
  ): Promise<NekInstructionsView>;
  writeInstructions(
    target: NekConfigTarget,
    scope: NekConfigScope,
    content: string,
    /** The file selected at read time. Never write a new winner using the old file's draft. */
    options: { path: string; revision: string; cwd?: string },
  ): Promise<NekConfigRevision>;
  listExtensions(
    target: NekConfigTarget,
    cwd?: string,
  ): Promise<{
    extensions: Array<{ name: string; path: string }>;
    directory: string;
  }>;

  // ---- 项目信任 ----
  getProjectTrust(target: NekConfigTarget, cwd: string): Promise<NekProjectTrust>;
  setProjectTrust(target: NekConfigTarget, cwd: string, trusted: boolean): Promise<void>;

  // ---- 校验与重载 ----
  validate(target: NekConfigTarget, cwd?: string): Promise<NekConfigDiagnostic[]>;
  /** Broadcast to the target machine; cwd limits task reloads. Counts are for this owner only. */
  reloadRunningSessions(target: NekConfigTarget, cwd?: string): Promise<NekSessionReloadOutcome>;
  /** Automatic and externally announced reload outcomes (including failures); returns unsubscribe. */
  onReloadResult(
    target: NekConfigTarget,
    listener: (result: NekSessionReloadOutcome) => void,
  ): () => void;

  // ---- 外部修改 ----
  /** Reference-counted coverage. `ready` settles after every directory's initial scan; errors remain visible. */
  watch(
    target: NekConfigTarget,
    listener: (change: {
      file: string;
      revision: string;
      scope: NekConfigScope;
      error?: { message: string };
    }) => void,
    cwd?: string,
  ): (() => void) & { readonly ready?: Promise<void> };

  // ---- 复制到远程 ----
  previewCopy(
    from: NekConfigTarget,
    to: NekConfigTarget,
    selection: NekCopySelection,
  ): Promise<NekCopyPreview>;
  copy(
    from: NekConfigTarget,
    to: NekConfigTarget,
    selection: NekCopySelection,
    resolution: NekCopyResolution,
  ): Promise<NekCopyResult>;
}
