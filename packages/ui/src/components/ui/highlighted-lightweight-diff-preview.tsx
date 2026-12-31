import { useEffect, useMemo, useState, type HTMLAttributes } from "react";
import type { BundledTheme, ThemedToken } from "shiki";
import {
  getLightweightDiffLineParts,
  LightweightDiffPreview,
} from "@/components/ui/lightweight-diff-preview.js";
import { highlightCode, readHighlightedCode, type TokenizedCode } from "@/lib/shikiHighlighter.js";
import { logger } from "@/logger.js";
import type { CodePreviewSettings } from "@/store/index.js";

const HIGHLIGHTED_LIGHTWEIGHT_DIFF_MAX_CHARS = 120_000;

export function getHighlightedLightweightDiffLine(line: string) {
  const lineParts = getLightweightDiffLineParts(line);
  return {
    code: lineParts.content,
    marker: lineParts.marker,
  };
}

export function buildHighlightedLightweightDiffCode(lines: readonly string[]): string {
  return lines.map((line) => getHighlightedLightweightDiffLine(line).code).join("\n");
}

function useHighlightedLightweightDiffTokens({
  code,
  language,
  path,
  theme,
}: {
  code: string;
  language: string;
  path?: string;
  theme: BundledTheme;
}) {
  const request = `${theme}:${language}:${code}`;
  const eligible = code.length > 0 && code.length <= HIGHLIGHTED_LIGHTWEIGHT_DIFF_MAX_CHARS;
  // 虚拟列表滚回来重新挂载时直接用缓存渲染，不先闪一帧纯文本再重渲染一次。
  const cached = useMemo(
    () => (eligible ? readHighlightedCode(code, language, theme) : null),
    [code, eligible, language, theme],
  );
  const [highlighted, setHighlighted] = useState<{
    request: string;
    result: TokenizedCode;
  } | null>(null);

  useEffect(() => {
    if (!eligible || cached) return;
    const startedAt = Date.now();
    let cancelled = false;
    logger.debug("[HighlightedLightweightDiffPreview] 启动异步 diff 高亮", {
      chars: code.length,
      language,
      path,
      theme,
    });
    highlightCode(code, language, theme, (result) => {
      if (cancelled) return;
      logger.debug("[HighlightedLightweightDiffPreview] 异步 diff 高亮完成", {
        durationMs: Date.now() - startedAt,
        language,
        path,
        theme,
      });
      setHighlighted({ request, result });
    });
    return () => {
      cancelled = true;
    };
  }, [cached, code, eligible, language, path, request, theme]);

  return cached ?? (highlighted?.request === request ? highlighted.result : null);
}

function renderHighlightedLightweightDiffTokens(tokens: readonly ThemedToken[] | undefined) {
  if (!tokens || tokens.length === 0) {
    return null;
  }

  return tokens.map((token, index) => (
    <span
      key={`${index}:${token.content}`}
      style={token.color ? { color: token.color } : undefined}
    >
      {token.content}
    </span>
  ));
}

function HighlightedLightweightDiffCodeLine({
  code,
  tokens,
}: {
  code: string;
  tokens?: readonly ThemedToken[];
}) {
  const tokenNodes = renderHighlightedLightweightDiffTokens(tokens);

  return <>{tokenNodes ?? (code || " ")}</>;
}

export interface HighlightedLightweightDiffPreviewProps extends Omit<
  HTMLAttributes<HTMLDivElement>,
  "children"
> {
  codePreviewSettings: Pick<
    CodePreviewSettings,
    "fontSizePx" | "showLineNumbers" | "wrapLongLines"
  >;
  language: string;
  lines: readonly string[];
  path?: string;
  theme: BundledTheme;
  /** 见 `LightweightDiffPreview`：本组件自己是滚动框时打开。 */
  windowed?: boolean;
}

export function HighlightedLightweightDiffPreview({
  codePreviewSettings,
  language,
  lines,
  path,
  theme,
  ...props
}: HighlightedLightweightDiffPreviewProps) {
  const highlightCodeText = useMemo(() => buildHighlightedLightweightDiffCode(lines), [lines]);
  const tokenizedCode = useHighlightedLightweightDiffTokens({
    code: highlightCodeText,
    language,
    path,
    theme,
  });

  return (
    <LightweightDiffPreview
      codePreviewSettings={codePreviewSettings}
      data-lightweight-diff-highlight-language={language}
      data-lightweight-diff-highlight-theme={theme}
      data-lightweight-diff-highlighted={tokenizedCode ? "true" : "false"}
      lines={lines}
      renderLineContent={(line, index) => (
        <HighlightedLightweightDiffCodeLine
          code={line.content}
          tokens={tokenizedCode?.tokens[index]}
        />
      )}
      {...props}
    />
  );
}
