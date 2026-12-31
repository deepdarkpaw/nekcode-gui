import type {
  BundledLanguage,
  BundledTheme,
  GrammarState,
  HighlighterGeneric,
  ThemedToken,
} from "shiki";
import { bundledLanguages, bundledLanguagesInfo, createHighlighter } from "shiki";
import { logger } from "@/logger.js";
import { uiMemoryDiagnosticsRegistry } from "@/lib/memoryDiagnostics.js";
import { TextKeyedCache } from "@/lib/textKeyedCache.js";

export interface TokenizedCode {
  tokens: ThemedToken[][];
  fg: string;
  bg: string;
}

const bundledLanguageIds = new Set(Object.keys(bundledLanguages));
const bundledLanguageAliases = new Map(
  bundledLanguagesInfo.flatMap((info) =>
    (info.aliases ?? []).map((alias) => [alias, info.id] as const),
  ),
);
const FALLBACK_CODE_LANGUAGE: BundledLanguage = "log";
const PLAIN_TEXT_CODE_LANGUAGES = new Set([
  "",
  "text",
  "txt",
  "plain",
  "plaintext",
  "log",
  "output",
]);

function shouldUseSyntaxHighlighting(language: string): boolean {
  const candidate = language.trim().toLowerCase();
  if (PLAIN_TEXT_CODE_LANGUAGES.has(candidate)) {
    return false;
  }

  return bundledLanguageIds.has(candidate) || bundledLanguageAliases.has(candidate);
}

function normalizeCodeLanguage(language: string): BundledLanguage {
  const candidate = language.trim().toLowerCase();
  if (!candidate) {
    return FALLBACK_CODE_LANGUAGE;
  }

  const alias = bundledLanguageAliases.get(candidate);
  if (alias && bundledLanguageIds.has(alias)) {
    return alias as BundledLanguage;
  }

  if (bundledLanguageIds.has(candidate)) {
    return candidate as BundledLanguage;
  }

  return FALLBACK_CODE_LANGUAGE;
}

const highlighterCache = new Map<
  string,
  Promise<HighlighterGeneric<BundledLanguage, BundledTheme>>
>();
/** 上限按源码字符数；token 对象的内存约为源码的几十倍。 */
const tokensCache = new TextKeyedCache<TokenizedCode>(1_000_000);
const subscribers = new Map<string, Set<(result: TokenizedCode) => void>>();
uiMemoryDiagnosticsRegistry.register("shiki", () => ({
  tokensCache: tokensCache.size,
  highlighters: highlighterCache.size,
}));

const getResolvedCodeTheme = (theme?: BundledTheme): BundledTheme => {
  if (theme) {
    return theme;
  }

  if (typeof document !== "undefined" && document.documentElement.classList.contains("dark")) {
    return "github-dark";
  }

  return "github-light";
};

const getCodeTokensCacheKey = (code: string, language: BundledLanguage, theme: BundledTheme) =>
  `${theme}:${language}:${code}`;
const getHighlighter = (
  language: BundledLanguage,
  theme: BundledTheme,
): Promise<HighlighterGeneric<BundledLanguage, BundledTheme>> => {
  const cacheKey = `${theme}:${language}`;
  const cached = highlighterCache.get(cacheKey);
  if (cached) {
    return cached;
  }

  const highlighterPromise = createHighlighter({
    langs: [language],
    themes: [theme],
  });

  highlighterCache.set(cacheKey, highlighterPromise);
  return highlighterPromise;
};

const createRawCodeTokens = (code: string): TokenizedCode => ({
  bg: "transparent",
  fg: "inherit",
  tokens: code.split("\n").map((line) =>
    line === ""
      ? []
      : [
          {
            color: "inherit",
            content: line,
          } as ThemedToken,
        ],
  ),
});

/** 每片的行数与主线程占用上限：高亮是同步计算，整份 diff 一次算完会卡住滚动。 */
const TOKENIZE_SLICE_LINES = 40;
const TOKENIZE_SLICE_MS = 6;

const yieldToMain = (): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, 0);
  });

/** 按行分片高亮，片与片之间让出主线程；语法状态逐片传递，结果与一次算完相同。 */
export async function tokenizeInSlices(
  highlighter: Pick<HighlighterGeneric<BundledLanguage, BundledTheme>, "codeToTokens">,
  code: string,
  lang: BundledLanguage,
  theme: BundledTheme,
): Promise<TokenizedCode> {
  const lines = code.split(/\r?\n/u);
  const tokens: ThemedToken[][] = [];
  let fg = "inherit";
  let grammarState: GrammarState | undefined;
  let sliceStartedAt = performance.now();
  for (let index = 0; index < lines.length; index += TOKENIZE_SLICE_LINES) {
    if (performance.now() - sliceStartedAt > TOKENIZE_SLICE_MS) {
      await yieldToMain();
      sliceStartedAt = performance.now();
    }
    const slice = lines.slice(index, index + TOKENIZE_SLICE_LINES).join("\n");
    const result = highlighter.codeToTokens(slice, {
      lang,
      theme,
      ...(grammarState ? { grammarState } : {}),
    });
    tokens.push(...result.tokens);
    fg = result.fg ?? fg;
    grammarState = result.grammarState;
  }
  return { bg: "transparent", fg, tokens };
}

/** 已有结果时同步返回；纯文本没有语法高亮，直接给出原文。 */
export function readHighlightedCode(
  code: string,
  language: string,
  theme: BundledTheme,
): TokenizedCode | null {
  if (!shouldUseSyntaxHighlighting(language)) return createRawCodeTokens(code);
  return (
    tokensCache.get(getCodeTokensCacheKey(code, normalizeCodeLanguage(language), theme)) ?? null
  );
}

// 带缓存的异步高亮入口；React 组件只应在 effect 中调用。
export const highlightCode = (
  code: string,
  language: string,
  theme?: BundledTheme,
  // oxlint-disable-next-line eslint-plugin-promise(prefer-await-to-callbacks)
  callback?: (result: TokenizedCode) => void,
): TokenizedCode | null => {
  if (!shouldUseSyntaxHighlighting(language)) {
    // 文本/日志代码块没有语法高亮收益，却会在聊天流式渲染和历史恢复时进入
    // Shiki 的异步状态机。之前修掉了 render 阶段 setState，但这条纯文本路径仍可能把
    // CodeViewer 拖进 React #185；这里直接返回 raw tokens，避免启动高亮副作用。
    return createRawCodeTokens(code);
  }

  const resolvedTheme = getResolvedCodeTheme(theme);
  const resolvedLanguage = normalizeCodeLanguage(language);
  const tokensCacheKey = getCodeTokensCacheKey(code, resolvedLanguage, resolvedTheme);

  const cached = tokensCache.get(tokensCacheKey);
  if (cached) {
    // 缓存命中时也需要通知 effect，但不能同步触发 setState。
    // 历史消息恢复时大量代码块会在同一次提交后挂载；同步 callback 会把 cache-hit 变成嵌套更新，
    // 和 Streamdown 的重渲染叠在一起时容易触发 React #185。推迟到微任务后再交给幂等 setter。
    if (callback) {
      queueMicrotask(() => callback(cached));
    }
    return cached;
  }

  const waiting = subscribers.get(tokensCacheKey);
  if (waiting) {
    // 同一段代码已在高亮：只等它的结果。
    if (callback) waiting.add(callback);
    return null;
  }
  subscribers.set(tokensCacheKey, new Set(callback ? [callback] : []));

  getHighlighter(resolvedLanguage, resolvedTheme)
    // oxlint-disable-next-line eslint-plugin-promise(prefer-await-to-then)
    .then(async (highlighter) => {
      const availableLangs = highlighter.getLoadedLanguages();
      const langToUse = availableLangs.includes(resolvedLanguage)
        ? resolvedLanguage
        : FALLBACK_CODE_LANGUAGE;

      const tokenized = await tokenizeInSlices(highlighter, code, langToUse, resolvedTheme);

      tokensCache.set(tokensCacheKey, tokenized);

      const subs = subscribers.get(tokensCacheKey);
      if (subs) {
        for (const sub of subs) {
          sub(tokenized);
        }
      }
      subscribers.delete(tokensCacheKey);
    })
    // oxlint-disable-next-line eslint-plugin-promise(prefer-await-to-then), eslint-plugin-promise(prefer-await-to-callbacks)
    .catch((error) => {
      // Shiki 加载或 tokenize 失败，组件会停留在无高亮的 rawTokens 状态。
      logger.error(
        `[ShikiHighlighter] 代码高亮失败: language=${resolvedLanguage}, theme=${resolvedTheme}`,
        error,
      );
      subscribers.delete(tokensCacheKey);
    });

  return null;
};
