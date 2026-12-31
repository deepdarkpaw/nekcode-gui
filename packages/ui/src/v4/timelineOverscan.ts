import type { Range, VirtualItem } from "@tanstack/react-virtual";

/** 视口外每侧预渲染多少屏：快速滚动时主线程落后几帧，也不会露出空白。 */
const OVERSCAN_VIEWPORTS = 1.5;
/** 还没有测量过的条目只有很小的估计高度，按像素算会挂得过多。 */
const MAX_OVERSCAN_ITEMS = 8;

/**
 * 按像素预渲染。
 *
 * 一条的高度从几十像素到上万像素都有：按固定条数预渲染，短的不够用，长的会把整段历史连同
 * 展开的 diff 一起挂进 DOM。每侧至少一条，因为可见范围只在条目进出视口时才会重算。
 */
export function extractRangeByPixels(
  range: Range,
  measurements: readonly Pick<VirtualItem, "size">[],
  viewportPx: number,
  /** 无论滚到哪里都保持挂载的条目。 */
  pinned: readonly number[] = [],
): number[] {
  const budget = viewportPx * OVERSCAN_VIEWPORTS;
  const extend = (from: number, step: 1 | -1): number => {
    let index = from;
    let covered = 0;
    for (let added = 0; added < MAX_OVERSCAN_ITEMS; added += 1) {
      const next = index + step;
      if (next < 0 || next >= range.count || (added > 0 && covered >= budget)) break;
      index = next;
      covered += measurements[next]?.size ?? 0;
    }
    return index;
  };
  const first = extend(range.startIndex, -1);
  const last = extend(range.endIndex, 1);
  const indexes = Array.from({ length: last - first + 1 }, (_, offset) => first + offset);
  const outside = pinned.filter(
    (index) => index >= 0 && index < range.count && (index < first || index > last),
  );
  return outside.length === 0 ? indexes : [...indexes, ...outside].sort((a, b) => a - b);
}
