/**
 * 设置中心各配置文件的数据形状（renderer ↔ host）。
 *
 * 与 `config-api.ts` 分开只为控制文件长度；两者一起通过 `@zcode/shared/nek-protocol` 导出。
 */
import type {
  NekAuthEventRecord,
  NekAuthPromptPayload,
  NekConfigDiagnostic,
  NekEndpointApi,
  NekThinkingLevel,
} from "./gui-rpc.js";
import type { RemoteTarget } from "../remoteTarget.js";
import type { NekMcpServerConfig, NekMcpServerOverride } from "./gui-extension-api.js";
import type { NekHostFingerprint, NekHostRuntime } from "./host-runtime-types.js";
export type { NekHostFingerprint, NekHostRuntime } from "./host-runtime-types.js";

// ============================================================================
// 目标与通用
// ============================================================================

export type NekConfigTarget = { kind: "local" } | { kind: "remote"; connectionId: string };

export interface NekConfigTargetInfo {
  target: NekConfigTarget;
  /** 目标机器的主机名；本机由 host 使用 `os.hostname()` 填充。 */
  hostname: string;
  /** 匹配远端工作区所属机器；无可证明的匹配时只编辑该目标的全局模型范围。 */
  remoteEnvironmentKey?: string;
  /** 本机默认主机名（界面可按 kind 本地化），远程为主机别名。 */
  label: string;
  /** `user@host:port` 等。 */
  detail?: string;
  connected: boolean;
  /** 目标机器上 nek 的状态。 */
  nek:
    | { state: "ready"; version: string; agentDir: string }
    | { state: "not_installed" }
    | { state: "incompatible"; version: string; message: string }
    | { state: "failed"; message: string }
    | { state: "unknown"; message?: string };
}

export type NekConfigScope = "global" | "project";

export interface NekConfigRevision {
  /** 不透明令牌（mtime + size + hash）；文件不存在时为 "absent"。 */
  revision: string;
}

export type NekConfigErrorCode =
  | "conflict"
  | "validation"
  | "not_connected"
  | "nek_unavailable"
  | "io";

/** 所有方法失败时抛出的错误形状（跨 RPC 序列化为 `{ code, message, details? }`）。 */
export interface NekConfigError {
  code: NekConfigErrorCode;
  message: string;
  /** validation：字段路径 → 错误文案。 */
  fieldErrors?: Record<string, string>;
}

// ============================================================================
// 服务商与模型（models.json）
// ============================================================================

export interface NekModelConfig {
  id: string;
  /** 显示名称（别名）。 */
  name?: string;
  /** 端点类型；缺省时用服务商的 `api`（同一服务商下可以混用不同端点）。 */
  api?: NekEndpointApi | string;
  /** 请求地址；缺省时用服务商的 `baseUrl`。 */
  baseUrl?: string;
  contextWindow?: number;
  maxTokens?: number;
  input?: Array<"text" | "image">;
  reasoning?: boolean;
  /** 等级 → 上游原始值；null 禁用。基础档位缺省支持，xhigh/max 须有显式字符串映射。 */
  thinkingLevelMap?: Partial<Record<NekThinkingLevel, string | null>>;
  cost?: { input: number; output: number; cacheRead: number; cacheWrite: number };
  headers?: Record<string, string>;
  compat?: Record<string, unknown>;
  /** 未被 GUI 识别、需原样保留的字段。 */
  extra?: Record<string, unknown>;
}

export interface NekProviderConfig {
  /** models.json 的键：`[a-z0-9-]+`，唯一。 */
  id: string;
  /** 显示名（models.json `name`）。 */
  name?: string;
  api: NekEndpointApi | string;
  baseUrl: string;
  /** 字面量、`$ENV`、`${ENV}` 或 `!command`；读取时字面量会被掩码为 `maskedApiKey`。 */
  apiKey?: string;
  headers?: Record<string, string>;
  authHeader?: boolean;
  compat?: Record<string, unknown>;
  models: NekModelConfig[];
  extra?: Record<string, unknown>;
}

/** 读取视图：API Key 不回显明文。 */
export interface NekProviderView extends Omit<NekProviderConfig, "apiKey"> {
  apiKey:
    | { kind: "none" }
    | { kind: "literal"; masked: string }
    | { kind: "env"; name: string }
    | { kind: "command"; command: string };
  /** 是否为 nek 内置服务商的覆盖（只改了 baseUrl 等）。 */
  overridesBuiltin: boolean;
}

export interface NekModelsConfigView extends NekConfigRevision {
  path: string;
  providers: NekProviderView[];
  diagnostics: NekConfigDiagnostic[];
}

/**
 * 写入服务商：`apiKey` 为 undefined 表示保持原值不变；`{ remove: true }` 明确删除。
 * 空字符串不是删除指令，会被拒绝为校验错误。
 */
export interface NekProviderWrite extends Omit<NekProviderConfig, "apiKey" | "api"> {
  /** 缺省 = 不在服务商上设置端点（每个模型自带 `api`）；已有的服务商级 `api` 会被移除。 */
  api?: NekEndpointApi | string;
  apiKey?: string | { keep: true } | { remove: true };
}

export interface NekProviderReferences {
  defaultModel: boolean;
  enabledModels: string[];
  compactionModel: boolean;
  modelThinkingLevels: string[];
  agentPresets: Array<{ name: string; path: string }>;
}

export interface NekProviderRenamePreview {
  from: string;
  to: string;
  references: NekProviderReferences;
}

// ============================================================================
// settings.json（GUI 编辑的子集）
// ============================================================================

export interface NekCompactionContentSettings {
  thinkingMaxChars?: number;
  thinkingTotalMaxChars?: number;
  toolResultMaxChars?: number;
  toolErrorMaxChars?: number;
  toolArgumentMaxChars?: number;
  pruneToolResults?: boolean;
  protectedRecentTokens?: number;
  protectedToolResults?: number;
}

export const NEK_WEB_SEARCH_PROVIDERS = ["tavily", "exa"] as const;

/** nek `webSearch.provider` 的取值（0.5.0-beta.1 起生效，旧版本忽略该字段）。 */
export type NekWebSearchProvider = (typeof NEK_WEB_SEARCH_PROVIDERS)[number];

export interface NekSettingsView {
  defaultProvider?: string;
  defaultModel?: string;
  defaultThinkingLevel?: NekThinkingLevel;
  modelThinkingLevels?: Record<string, NekThinkingLevel>;
  /** 按 provider/modelId 记录的付费加速偏好；只从用户全局配置读取。 */
  modelFastModes?: Record<string, boolean>;
  enabledModels?: string[];
  defaultTools?: string[];
  shellPath?: string;
  shellCommandPrefix?: string;
  compaction?: {
    enabled?: boolean;
    reserveTokens?: number;
    keepRecentTokens?: number;
    model?: string;
    thinkingLevel?: NekThinkingLevel;
    content?: NekCompactionContentSettings;
    modelOverrides?: Record<string, { reserveTokens?: number; keepRecentTokens?: number }>;
  };
  branchSummary?: { reserveTokens?: number; skipPrompt?: boolean };
  retry?: {
    enabled?: boolean;
    maxRetries?: number;
    baseDelayMs?: number;
    maxAgentDelayMs?: number;
    /** 请求层；未设置 timeoutMs/maxRetries 时不覆盖 SDK 的选项。 */
    provider?: { timeoutMs?: number; maxRetries?: number; maxRetryDelayMs?: number };
  };
  webSearch?: {
    provider?: NekWebSearchProvider;
    endpoint?: string;
    apiKey?: string;
    numResults?: number;
  };
  httpProxy?: string;
  /** 文件接受数字、数字字符串及 "disabled"；合法生效值为向下取整后的数字。 */
  httpIdleTimeoutMs?: number | string;
  transport?: string;
  steeringMode?: "all" | "one-at-a-time";
  followUpMode?: "all" | "one-at-a-time";
  defaultProjectTrust?: "ask" | "always" | "never";
  hideThinkingBlock?: boolean;
  updateChannel?: "stable" | "dev";
  /** 未在上面列出的键，原样保留。 */
  extra?: Record<string, unknown>;
}

export interface NekSettingsReadResult extends NekConfigRevision {
  path: string;
  scope: NekConfigScope;
  /** 该作用域文件里实际写了的值。 */
  values: NekSettingsView;
  /** 合并全局与受信任的项目层后的生效值；用于显示"继承自全局"。 */
  effective: NekSettingsView;
  /** 有工作区时返回；为 false 表示项目层不参与 effective，并且不可写。 */
  projectTrusted?: boolean;
  /** nek 默认值（用于"恢复默认"与占位显示）。 */
  defaults: NekSettingsView;
  diagnostics: NekConfigDiagnostic[];
}

/**
 * 设置补丁：只包含要改的键；`null` 表示删除该键（恢复默认）。
 * 嵌套对象按键合并（与 nek SettingsManager 的写法一致）。
 */
export type NekSettingsPatch = { [K in keyof NekSettingsView]?: NekSettingsView[K] | null };

// ============================================================================
// MCP（mcp.json）
// ============================================================================

export interface NekMcpServerEntry {
  name: string;
  scope: NekConfigScope;
  /** 实际提供该条目的配置文件来源。 */
  path: string;
  config: NekMcpServerConfig;
  /** 项目级条目只覆盖 enabled/exposure/toolExposure 时为 true。 */
  isOverride: boolean;
  /** Original project keys, without inherited values. */
  override?: NekMcpServerOverride;
}

export interface NekMcpConfigView extends NekConfigRevision {
  path: string;
  scope: NekConfigScope;
  servers: NekMcpServerEntry[];
  diagnostics: NekConfigDiagnostic[];
}

/** 解析粘贴的 JSON（`{ mcpServers: {...} }` 或单个服务器），返回待导入项与冲突。 */
export interface NekMcpImportPreview {
  servers: Array<{
    name: string;
    config: NekMcpServerConfig | NekMcpServerOverride;
    conflict: boolean;
  }>;
  errors: string[];
}

// ============================================================================
// nek.yaml 与子代理预设
// ============================================================================

export interface NekYamlView {
  plan: { dir: string; shortcut: string };
  todo: { settleReminder: boolean; widgetMaxLines: number };
  subagent: {
    maxConcurrent: number;
    maxRetained: number;
    awaitDefaultMs: number;
    awaitMaxMs: number;
    finalTextMaxBytes: number;
  };
}

export interface NekYamlReadResult extends NekConfigRevision {
  path: string;
  scope: NekConfigScope;
  values: Partial<{ [K in keyof NekYamlView]: Partial<NekYamlView[K]> }>;
  defaults: NekYamlView;
  diagnostics: NekConfigDiagnostic[];
}

export type NekYamlPatch = Partial<{
  [K in keyof NekYamlView]: Partial<{ [F in keyof NekYamlView[K]]: NekYamlView[K][F] | null }>;
}>;

export interface NekAgentPreset {
  name: string;
  description: string;
  model?: string;
  thinking?: NekThinkingLevel;
  contextWindow?: number;
  readonly?: boolean;
  /** 显式配置的工具；缺省值与只读覆盖不写回 frontmatter。 */
  tools?: string[];
  disallowedTools?: string[];
  isBackground?: boolean;
  autonomous?: boolean;
  /** frontmatter 之后的正文。 */
  instructions?: string;
}

export type NekAgentPresetEntry = NekConfigRevision & {
  preset: NekAgentPreset;
  effectiveTools: string[];
  /** 最终生效的同名条目，而非中途覆盖它的文件。 */
  overriddenBy?: string;
  /** 文件可编辑，但当前项目信任决定不让 nek 加载项目预设。 */
  untrusted?: boolean;
} & ({ source: "builtin"; path?: never } | { source: "user" | "project"; path: string });

export interface NekAgentPresetsView extends NekConfigRevision {
  entries: NekAgentPresetEntry[];
  diagnostics: NekConfigDiagnostic[];
}

/** nek v0.5.1: core/resource-loader.ts, loadContextFileFromDir (in priority order). */
export const NEK_INSTRUCTION_FILE_NAMES = [
  "AGENTS.override.md",
  "AGENTS.md",
  "AGENTS.MD",
  "CLAUDE.md",
  "CLAUDE.MD",
] as const;

export interface NekInstructionFile {
  path: string;
  filename: string;
}

export interface NekInstructionsView extends NekConfigRevision, NekInstructionFile {
  content: string;
  /** Other candidates present in the same directory, ignored in favor of the active file. */
  ignored: NekInstructionFile[];
  /** Additional project instructions, in nek's outermost-to-innermost load order. */
  ancestors: NekInstructionFile[];
  diagnostics: NekConfigDiagnostic[];
}

// ============================================================================
// 账号登录
// ============================================================================

/** 登录过程中推送给界面的事件。 */
export type NekLoginEvent =
  | { type: "auth_event"; record: NekAuthEventRecord }
  | { type: "prompt"; promptId: string; payload: NekAuthPromptPayload }
  | { type: "prompt_cancelled"; promptId: string }
  | { type: "done"; provider: string }
  | { type: "failed"; message: string }
  | { type: "cancelled" };

export interface NekLoginSession {
  loginId: string;
  /** 远程目标时，host 为 OAuth 回调建立的本机端口转发（例如 53692、1455）。 */
  forwardedPorts: number[];
}

// ============================================================================
// 复制到远程
// ============================================================================

export interface NekCopySelection {
  providers: string[];
  /** 复制模型时，仅在目标机器的这个工作区检查项目范围。 */
  targetCwd?: string;
  /** OAuth 登录（auth.json 条目），默认不勾选。 */
  logins: string[];
  mcpServers: string[];
  defaults: boolean;
  compaction: boolean;
}

/**
 * 复制预览的可移植性提示：配置原样写到目标机器，但这些值依赖源机器的环境。
 * - `env`：API Key / 请求头 / MCP 环境变量引用了环境变量，目标机器必须设置同名变量；
 * - `command`：值通过 `!命令` 获取，命令会在目标机器上执行；
 * - `windowsPath`：MCP 服务器带 Windows 路径或程序，而目标机器不是 Windows。
 */
export type NekCopyWarning =
  | { kind: "env"; names: string[] }
  | { kind: "command" }
  | { kind: "windowsPath" };

/** 只传模型选择相关的摘要，不把包含密钥的 settings 文档返回给复制对话框。 */
export interface NekCopyModelSettings {
  defaultModel?: string;
  scoped: boolean;
}

export interface NekCopyPreview {
  modelSettings?: {
    agentDir: string;
    source: NekCopyModelSettings;
    target: NekCopyModelSettings;
    /** 受信任的目标项目显式配置了自己的非空范围。 */
    projectScoped: boolean;
  };
  items: Array<{
    kind: "provider" | "login" | "mcpServer" | "defaults" | "modelScope" | "compaction";
    id: string;
    /** 目标机器已存在同名项。 */
    conflict: boolean;
    /** 复制后在目标机器上可能用不了的值；缺省表示没有。 */
    warnings?: NekCopyWarning[];
  }>;
}

/**
 * 复制项决议键格式固定为 `<kind>:<id>`，例如 `provider:anthropic` 或 `mcpServer:filesystem`。
 */
export type NekCopyResolution = Record<string, "overwrite" | "skip">;

export type NekCopyItemStatus = "copied" | "skipped" | "failed";

export interface NekCopyItemResult {
  key: string;
  status: NekCopyItemStatus;
  /** `failed` 时是失败原因；`skipped` 时是跳过原因（可选）。 */
  error?: string;
}

export interface NekCopyResult {
  items: NekCopyItemResult[];
}

export interface NekBuiltinTool {
  name: string;
  description?: string;
  /** nek 的 `DEFAULT_ACTIVE_TOOL_NAMES` 里包含该工具（新会话默认启用）。 */
  defaultActive: boolean;
}

/**
 * 写配置后让运行中的 nek 进程重新载入的结果。
 *
 * `failures` 是进程级失败（进程起不来、RPC 超时……）：它不影响其他进程的 reload，
 * 但必须显示给用户并可重试，所以和"配置诊断"分开。
 */
export interface NekSessionReloadOutcome {
  /** Cause of an automatic or explicitly requested reload. */
  trigger?: "write" | "login" | "manual";
  /** The machine-local announcement was persisted; this is not an acknowledgement from other owners. */
  announced?: boolean;
  /** Successfully reloaded tasks only; control processes never contribute to task counts. */
  reloaded: number;
  /** 当前回合未结束，已排队到回合结束后生效。 */
  deferred: number;
  diagnostics: NekConfigDiagnostic[];
  failures: Array<{ sessionKey: string; message: string }>;
}

export interface NekRemoteHost {
  /** 与 `NekConfigTarget.connectionId` 一致。 */
  connectionId: string;
  alias: string;
  /** 已去掉密码等 secret。 */
  target: RemoteTarget;
  authMethod: "agent" | "privateKey" | "password";
  fingerprints: NekHostFingerprint[];
  state: "connected" | "connecting" | "disconnected" | "failed";
  /** Open logical workspace connections across desktop windows, separate from settings SSH. */
  workspaceConnections?: number;
  /** 详细状态；外层 state 仍只表示设置读写连接，workspaceConnections 仍为可用数量。 */
  runtime?: NekHostRuntime;
  error?: string;
  nek: NekConfigTargetInfo["nek"];
}

export type NekHostTestResult =
  | { ok: true; latencyMs: number; fingerprint?: string; nekCore?: NekConfigTargetInfo["nek"] }
  | { ok: false; message: string; fingerprint?: string; nekCore?: NekConfigTargetInfo["nek"] };

export interface NekInstallOptions {
  channel?: "stable" | "dev";
  repoUrl?: string;
  nodeMirror?: string;
}

export type NekInstallResult =
  | { ok: true; version: string; cancelled?: false; manualCommand?: never }
  | { ok: false; cancelled: boolean; message: string; manualCommand: string };

export type NekLocalDetection =
  | { status: "ready"; version: string; path: string; protocolVersion: number }
  | { status: "not_installed" }
  | {
      status: "incompatible";
      version: string;
      path: string;
      protocolVersion: number;
      requiredProtocolVersion: number;
      requiredNekVersion?: string;
    }
  | { status: "failed"; message: string };

export interface NekOnboardingState {
  completedAt?: string;
  dismissedAt?: string;
}

export interface NekUpdateCheck {
  current: string;
  latest: string;
  updateAvailable: boolean;
  /** 检查成功但没有可比较版本时的可见说明（例如 stable 通道尚无发布标签）。 */
  message?: string;
}

export interface NekAppInfo {
  guiVersion: string;
  platform: string;
  logsDir: string;
}

export interface INekSettingsHostApi {
  listHosts(): Promise<NekRemoteHost[]>;
  saveHost(input: {
    connectionId?: string;
    alias: string;
    target: RemoteTarget;
  }): Promise<NekRemoteHost>;
  deleteHost(connectionId: string): Promise<void>;
  connectHost(connectionId: string): Promise<void>;
  disconnectHost(connectionId: string): Promise<void>;
  testHost(connectionId: string): Promise<NekHostTestResult>;
  installNek(
    connectionId: string,
    options: NekInstallOptions,
    onLog: (line: string) => void,
  ): Promise<NekInstallResult>;
  /** 取消该远程主机当前正在进行的安装或更新。 */
  cancelInstall(connectionId: string): Promise<void>;
  removeFingerprint(connectionId: string, fingerprint: string): Promise<void>;
  onHostsChanged(listener: () => void): () => void;
  openPath(target: NekConfigTarget, path: string): Promise<void>;
  /** 用系统浏览器打开登录链接；只接受 HTTP(S)，其他协议（含本地文件）报错拒绝。 */
  openExternal(url: string): Promise<void>;
  copyText(text: string): Promise<void>;
  getAppInfo(): Promise<NekAppInfo>;
  detectLocalNek(): Promise<NekLocalDetection>;
  installLocalNek(
    options: NekInstallOptions,
    onLog: (line: string) => void,
  ): Promise<NekInstallResult>;
  cancelLocalInstall(): Promise<void>;
  pickDirectory(): Promise<string | null>;
  getOnboardingState(): Promise<NekOnboardingState>;
  setOnboardingState(patch: Partial<NekOnboardingState>): Promise<void>;
  checkNekUpdate(target: NekConfigTarget): Promise<NekUpdateCheck>;
  runNekUpdate(
    target: NekConfigTarget,
    onLog: (line: string) => void,
  ): Promise<{ version: string }>;
  exportDiagnostics(target: NekConfigTarget): Promise<{ path: string; sizeBytes: number }>;
  openLogsDirectory(target: NekConfigTarget): Promise<void>;
}
