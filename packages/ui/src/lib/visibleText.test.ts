// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { isTextFullyVisible, overflowTitle } from "./visibleText.js";

/** happy-dom 不排版：文字宽度按字数算，元素宽度取 `data-width`。 */
const CHAR_WIDTH = 10;

function mockLayout() {
  vi.spyOn(Range.prototype, "getBoundingClientRect").mockImplementation(function (this: Range) {
    const node = this.startContainer;
    const hidden = node.parentElement?.closest("[hidden]");
    return new DOMRect(0, 0, hidden ? 0 : (node.textContent ?? "").length * CHAR_WIDTH, 16);
  });
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
    return new DOMRect(0, 0, Number(this.getAttribute("data-width") ?? 1000), 16);
  });
}

function mount(html: string): HTMLElement {
  document.body.innerHTML = html;
  return document.body.firstElementChild as HTMLElement;
}

describe("visibleText", () => {
  beforeEach(mockLayout);
  afterEach(() => {
    vi.restoreAllMocks();
    document.body.innerHTML = "";
  });

  it("joins text split across elements and ignores whitespace", () => {
    const root = mount(
      "<button><span>上下文</span><span>49%</span><span>393k / 800k</span></button>",
    );
    expect(isTextFullyVisible(root, "上下文 49% 393k / 800k")).toBe(true);
    expect(isTextFullyVisible(root, "切换模型")).toBe(false);
    expect(isTextFullyVisible(root, " ")).toBe(false);
  });

  it("treats truncated and collapsed text as not visible", () => {
    const truncated = mount(
      '<button><span data-width="30" style="overflow: hidden">gemini-4-hydrogen</span></button>',
    );
    expect(isTextFullyVisible(truncated, "gemini-4-hydrogen")).toBe(false);
    const collapsed = mount("<button><span hidden>思考</span><span>高</span></button>");
    expect(isTextFullyVisible(collapsed, "思考高")).toBe(false);
    expect(isTextFullyVisible(collapsed, "高")).toBe(true);
  });

  it("sets the native title only while the text is cut off", () => {
    const element = mount(
      '<span data-width="30" style="overflow: hidden">long-file-name.ts</span>',
    );
    const { onPointerEnter } = overflowTitle("long-file-name.ts");
    const event = { currentTarget: element } as unknown as Parameters<typeof onPointerEnter>[0];
    onPointerEnter(event);
    expect(element.title).toBe("long-file-name.ts");
    element.setAttribute("data-width", "400");
    onPointerEnter(event);
    expect(element.hasAttribute("title")).toBe(false);
  });
});
