import { useRef, type CSSProperties, type HTMLAttributes, type ReactNode } from "react";
import { cn } from "@/components/lib/utils.js";
import { DIFF_WINDOW_MIN_LINES, WindowedDiffLines } from "@/components/ui/windowed-diff-lines.js";
import { useZCodeIntl } from "@/i18n/IntlProvider.js";
import {
  getPatchPreviewLineContent,
  parseTruncatedMarkerOmittedLineCount,
} from "@/lib/patchDiffPreview.js";
import type { CodePreviewSettings } from "@/store/index.js";

export type LightweightDiffLineKind = "added" | "removed" | "context";

export interface LightweightDiffLineParts {
  content: string;
  kind: LightweightDiffLineKind;
  marker: string;
  raw: string;
}

type LightweightDiffLineStyles = {
  gutterStyle?: CSSProperties;
  lineNumberClassName: string;
  rowStyle?: CSSProperties;
};

export interface LightweightDiffPreviewProps extends Omit<
  HTMLAttributes<HTMLDivElement>,
  "children"
> {
  codePreviewSettings: Pick<
    CodePreviewSettings,
    "fontSizePx" | "showLineNumbers" | "wrapLongLines"
  >;
  lines: readonly string[];
  renderLineContent?: (line: LightweightDiffLineParts, index: number) => ReactNode;
  /**
   * 本组件自己是滚动框（高度受限）时打开：长 diff 只挂载看得见的行。
   * 随外层页面一起滚动的用法没有自己的可视范围，不能打开。
   */
  windowed?: boolean;
}

/** 与 `leading-relaxed` 一致的行高，取整后窗口化的占位高度才不会累积误差。 */
const DIFF_LINE_HEIGHT_RATIO = 1.625;
/** 行号列 `w-12` 与正文 `px-3`。 */
const DIFF_LINE_NUMBER_WIDTH_PX = 48;
const DIFF_LINE_PADDING_PX = 24;

export function getLightweightDiffLineParts(line: string): LightweightDiffLineParts {
  if (line.startsWith("+")) {
    return {
      content: getPatchPreviewLineContent(line),
      kind: "added",
      marker: "+",
      raw: line,
    };
  }

  if (line.startsWith("-")) {
    return {
      content: getPatchPreviewLineContent(line),
      kind: "removed",
      marker: "-",
      raw: line,
    };
  }

  if (line.startsWith(" ")) {
    return {
      content: getPatchPreviewLineContent(line),
      kind: "context",
      marker: " ",
      raw: line,
    };
  }

  return {
    content: getPatchPreviewLineContent(line),
    kind: "context",
    marker: "",
    raw: line,
  };
}

function getLightweightDiffLineStyles(kind: LightweightDiffLineKind): LightweightDiffLineStyles {
  if (kind === "added") {
    return {
      lineNumberClassName: "text-diff-added",
      rowStyle: {
        backgroundColor: "color-mix(in srgb, var(--color-diff-added) 14%, transparent)",
        boxShadow: "inset 3px 0 0 var(--color-diff-added)",
      },
      gutterStyle: {
        backgroundColor: "color-mix(in srgb, var(--color-diff-added) 18%, var(--color-background))",
        boxShadow: "inset 3px 0 0 var(--color-diff-added)",
        color: "var(--color-diff-added)",
      },
    };
  }

  if (kind === "removed") {
    return {
      lineNumberClassName: "text-diff-removed",
      rowStyle: {
        backgroundColor: "color-mix(in srgb, var(--color-diff-removed) 14%, transparent)",
        boxShadow: "inset 3px 0 0 var(--color-diff-removed)",
      },
      gutterStyle: {
        backgroundColor:
          "color-mix(in srgb, var(--color-diff-removed) 18%, var(--color-background))",
        boxShadow: "inset 3px 0 0 var(--color-diff-removed)",
        color: "var(--color-diff-removed)",
      },
    };
  }

  return {
    lineNumberClassName: "text-foreground-subtlest",
    gutterStyle: {
      backgroundColor: "var(--color-background)",
    },
  };
}

export function LightweightDiffPreview({
  className,
  codePreviewSettings,
  lines,
  renderLineContent,
  windowed = false,
  ...props
}: LightweightDiffPreviewProps) {
  const { intl } = useZCodeIntl();
  const scrollRef = useRef<HTMLDivElement>(null);
  const { fontSizePx, showLineNumbers, wrapLongLines } = codePreviewSettings;
  const lineHeightPx = Math.round(fontSizePx * DIFF_LINE_HEIGHT_RATIO);

  const renderLine = (line: string, index: number): ReactNode => {
    const omittedLineCount = parseTruncatedMarkerOmittedLineCount(line);

    if (omittedLineCount !== null) {
      return (
        <div className="px-3 text-foreground-subtle" key={index}>
          {intl.formatMessage(
            { id: "diff.preview.truncatedLines" },
            { count: String(omittedLineCount) },
          )}
        </div>
      );
    }

    const lineParts = getLightweightDiffLineParts(line);
    const lineStyles = getLightweightDiffLineStyles(lineParts.kind);

    return (
      <div className="flex min-w-full w-full" key={index} style={lineStyles.rowStyle}>
        {/* 不换行时由内层滚动面统一计算 max-content 宽度。
              如果每行各自 w-max，横向滚动到右侧时短行背景会提前结束，产生黑色断层。 */}
        {showLineNumbers ? (
          <span
            aria-hidden="true"
            className={cn(
              "sticky left-0 z-[1] w-12 shrink-0 select-none border-r border-border px-2 text-right tabular-nums",
              lineStyles.lineNumberClassName,
            )}
            style={lineStyles.gutterStyle}
          >
            {index + 1}
          </span>
        ) : null}
        <code
          className={cn(
            "block flex-1 px-3",
            wrapLongLines ? "whitespace-pre-wrap break-words" : "whitespace-pre",
          )}
        >
          {/* 轻量 diff 只用行背景、状态条和行号颜色表达增删，和富 DiffViewer 保持一致；
                不能把 unified diff 的 `+/-/空格` 协议 marker 当成代码内容显示出来。 */}
          {renderLineContent?.(lineParts, index) ?? (lineParts.content || " ")}
        </code>
      </div>
    );
  };

  return (
    <div
      ref={scrollRef}
      className={cn("w-full min-w-0 overflow-auto bg-background", className)}
      data-lightweight-diff-preview
      {...props}
    >
      <div
        className={cn("min-w-full font-mono text-foreground", !wrapLongLines && "w-max")}
        data-lightweight-diff-scroll-content
        style={{ fontSize: fontSizePx, lineHeight: `${lineHeightPx}px` }}
      >
        {windowed && lines.length > DIFF_WINDOW_MIN_LINES ? (
          <WindowedDiffLines
            lines={lines}
            scrollRef={scrollRef}
            lineHeightPx={lineHeightPx}
            wrap={wrapLongLines}
            gutterPx={DIFF_LINE_PADDING_PX + (showLineNumbers ? DIFF_LINE_NUMBER_WIDTH_PX : 0)}
            renderLine={renderLine}
          />
        ) : (
          lines.map(renderLine)
        )}
      </div>
    </div>
  );
}
