import type { PointerEvent } from "react";

/** 亚像素取整误差：文字贴着容器边缘时不算截断。 */
const HORIZONTAL_TOLERANCE_PX = 1;
/** 字形高度常比紧凑行高多出一两个像素；差到半行以上才是真的少显示了一行。 */
const VERTICAL_TOLERANCE_PX = 8;

function withoutWhitespace(text: string): string {
  return text.replaceAll(/\s+/gu, "");
}

function isClippedWithin(text: DOMRect, from: Element | null, root: Element): boolean {
  for (let element = from; element; element = element.parentElement) {
    const { overflowX, overflowY } = getComputedStyle(element);
    const box = element.getBoundingClientRect();
    if (
      overflowX !== "visible" &&
      (text.left < box.left - HORIZONTAL_TOLERANCE_PX ||
        text.right > box.right + HORIZONTAL_TOLERANCE_PX)
    ) {
      return true;
    }
    if (
      overflowY !== "visible" &&
      (text.top < box.top - VERTICAL_TOLERANCE_PX ||
        text.bottom > box.bottom + VERTICAL_TOLERANCE_PX)
    ) {
      return true;
    }
    if (element === root) break;
  }
  return false;
}

/**
 * `text` 是否已经完整显示在 `root` 里。收起（display: none）、省略号截断、`sr-only`
 * 的文字都算没有显示。空白不参与比较：同一段文字可能拆在几个元素里。
 */
export function isTextFullyVisible(root: HTMLElement, text: string): boolean {
  const target = withoutWhitespace(text);
  if (!target) return false;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const range = document.createRange();
  let visible = "";
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    range.selectNodeContents(node);
    const rect = range.getBoundingClientRect();
    if (rect.width > 0 && !isClippedWithin(rect, node.parentElement, root)) {
      visible += node.textContent ?? "";
    }
  }
  return withoutWhitespace(visible).includes(target);
}

/**
 * 原生 `title` 只用来补全被截断的文字：`<span className="truncate" {...overflowTitle(name)}>`。
 * 悬停时才测量，完整可见就不给提示，避免弹出一份和界面一模一样的文字。
 */
export function overflowTitle(text: string | undefined) {
  return {
    onPointerEnter: (event: PointerEvent<HTMLElement>) => {
      const element = event.currentTarget;
      if (text && !isTextFullyVisible(element, text)) element.title = text;
      else element.removeAttribute("title");
    },
  };
}
