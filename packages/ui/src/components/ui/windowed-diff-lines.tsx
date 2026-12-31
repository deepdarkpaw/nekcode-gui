import { useCallback, useMemo, type ReactNode, type RefObject } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";

/** 行数不多时全部渲染，保留浏览器原生的选择、查找与复制。 */
export const DIFF_WINDOW_MIN_LINES = 80;
const DIFF_WINDOW_OVERSCAN_LINES = 24;
/** 首帧还没有量到滚动容器时先按这个高度渲染，避免先空一帧。 */
const DIFF_WINDOW_INITIAL_RECT = { width: 0, height: 320 };
/** 中日韩文字与全角符号在等宽字体里约占两列。 */
const WIDE_CHARACTERS =
  /[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe6f\uff00-\uff60\uffe0-\uffe6]/gu;
const TAB_COLUMNS = 8;

/** 最长一行的列数；窗口外的行不在 DOM 里，横向可滚动宽度必须预先算出。 */
export function measureDiffColumns(lines: readonly string[]): number {
  let widest = 0;
  for (const line of lines) {
    // 列数最多是字符数的 TAB_COLUMNS 倍；不可能超过当前最大值的行不必细算。
    if (line.length * TAB_COLUMNS <= widest) continue;
    const tabs = line.split("\t").length - 1;
    const wide = line.match(WIDE_CHARACTERS)?.length ?? 0;
    widest = Math.max(widest, line.length + wide + tabs * (TAB_COLUMNS - 1));
  }
  return widest;
}

/**
 * 只渲染滚动框里看得见的行。
 *
 * 用上下 padding 占位而不是绝对定位，行仍在正常文档流里，粘性行号与横向滚动照旧。
 * 不换行时行高固定，不需要逐行测量；换行时才测量真实高度。
 */
export function WindowedDiffLines({
  lines,
  scrollRef,
  lineHeightPx,
  wrap,
  gutterPx,
  renderLine,
}: {
  lines: readonly string[];
  scrollRef: RefObject<HTMLElement | null>;
  lineHeightPx: number;
  wrap: boolean;
  /** 行号列与正文左右内边距的总宽度。 */
  gutterPx: number;
  renderLine: (line: string, index: number) => ReactNode;
}) {
  const getScrollElement = useCallback(() => scrollRef.current, [scrollRef]);
  const estimateSize = useCallback(() => lineHeightPx, [lineHeightPx]);
  const virtualizer = useVirtualizer({
    count: lines.length,
    getScrollElement,
    estimateSize,
    overscan: DIFF_WINDOW_OVERSCAN_LINES,
    initialRect: DIFF_WINDOW_INITIAL_RECT,
  });
  const columns = useMemo(() => (wrap ? 0 : measureDiffColumns(lines)), [lines, wrap]);
  const items = virtualizer.getVirtualItems();
  return (
    <div
      data-diff-window-lines={lines.length}
      style={{
        paddingTop: items[0]?.start ?? 0,
        paddingBottom: virtualizer.getTotalSize() - (items.at(-1)?.end ?? 0),
        ...(wrap ? {} : { minWidth: `calc(${columns}ch + ${gutterPx}px)` }),
      }}
    >
      {items.map((item) => (
        <div
          key={item.key}
          data-index={item.index}
          ref={wrap ? virtualizer.measureElement : undefined}
          style={wrap ? undefined : { height: lineHeightPx }}
        >
          {renderLine(lines[item.index]!, item.index)}
        </div>
      ))}
    </div>
  );
}
