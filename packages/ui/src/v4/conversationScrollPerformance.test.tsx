// @vitest-environment happy-dom
/** 长对话滚动与 diff 展开的性能约束：只挂载看得见的内容，高亮不长时间占用主线程。 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { cleanup, render } from "@testing-library/react";
import { createHighlighter } from "shiki";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  LightweightDiffPreview,
  type LightweightDiffPreviewProps,
} from "@/components/ui/lightweight-diff-preview.js";
import { measureDiffColumns } from "@/components/ui/windowed-diff-lines.js";
import { ZCodeIntlProvider } from "@/i18n/IntlProvider.js";
import { extractAssistantFileReferences } from "@/lib/assistantFileReferences.js";
import { DEFAULT_CODE_PREVIEW_SETTINGS } from "@/lib/codePreviewSettings.js";
import { tokenizeInSlices } from "@/lib/shikiHighlighter.js";
import { TextKeyedCache } from "@/lib/textKeyedCache.js";
import { extractRangeByPixels } from "./timelineOverscan.js";

afterEach(cleanup);

describe("extractRangeByPixels", () => {
  const range = (startIndex: number, endIndex: number, count: number) => ({
    startIndex,
    endIndex,
    count,
    overscan: 0,
  });
  const sizes = (...values: number[]) => values.map((size) => ({ size }));

  it("keeps one tall neighbour per side instead of a fixed number of turns", () => {
    const measurements = sizes(5000, 5000, 5000, 5000, 5000, 5000, 5000);
    expect(extractRangeByPixels(range(3, 3, 7), measurements, 900)).toEqual([2, 3, 4]);
  });

  it("adds short items until the pixel budget is covered, up to the cap", () => {
    const measurements = sizes(...Array.from({ length: 40 }, () => 400));
    expect(extractRangeByPixels(range(20, 21, 40), measurements, 800)).toEqual([
      17, 18, 19, 20, 21, 22, 23, 24,
    ]);
    const unmeasured = sizes(...Array.from({ length: 40 }, () => 10));
    expect(extractRangeByPixels(range(20, 20, 40), unmeasured, 900)).toHaveLength(17);
  });

  it("stays inside the list and keeps pinned items mounted", () => {
    const measurements = sizes(5000, 5000, 5000, 5000, 5000);
    expect(extractRangeByPixels(range(0, 0, 5), measurements, 900)).toEqual([0, 1]);
    expect(extractRangeByPixels(range(0, 0, 5), measurements, 900, [3, 1, -1, 9])).toEqual([
      0, 1, 3,
    ]);
  });
});

describe("windowed diff", () => {
  const lines = Array.from({ length: 700 }, (_, index) => `${index % 2 ? "+" : "-"}line ${index}`);
  const show = (props: Partial<LightweightDiffPreviewProps>) =>
    render(
      <ZCodeIntlProvider initialLocale="en-US">
        <LightweightDiffPreview
          codePreviewSettings={DEFAULT_CODE_PREVIEW_SETTINGS}
          lines={lines}
          {...props}
        />
      </ZCodeIntlProvider>,
    ).container;

  it("mounts only the visible lines and reserves the full height", () => {
    const container = show({ windowed: true });
    const mounted = container.querySelectorAll("code").length;
    expect(mounted).toBeGreaterThan(0);
    expect(mounted).toBeLessThan(80);
    const content = container.querySelector<HTMLElement>("[data-diff-window-lines]")!;
    const lineHeight = Math.round(DEFAULT_CODE_PREVIEW_SETTINGS.fontSizePx * 1.625);
    const reserved =
      Number.parseFloat(content.style.paddingTop) + Number.parseFloat(content.style.paddingBottom);
    expect(reserved + mounted * lineHeight).toBe(700 * lineHeight);
  });

  it("renders every line for short diffs and for page-scrolled previews", () => {
    expect(
      show({ windowed: true, lines: lines.slice(0, 40) }).querySelectorAll("code"),
    ).toHaveLength(40);
    cleanup();
    expect(show({}).querySelectorAll("code")).toHaveLength(700);
  });

  it("counts wide characters and tabs for the horizontal scroll width", () => {
    expect(measureDiffColumns(["abc", "中文", "\ta"])).toBe(9);
    expect(measureDiffColumns([])).toBe(0);
  });
});

it("tokenizes in slices with the same result as one pass and yields in between", async () => {
  const highlighter = await createHighlighter({ langs: ["typescript"], themes: ["github-dark"] });
  const code = [
    "/* a comment",
    ...Array.from({ length: 90 }, (_, index) => ` * still inside ${index}`),
    " */",
    ...Array.from({ length: 90 }, (_, index) => `const value${index} = \`text \${${index}}\`;`),
  ].join("\n");
  const whole = highlighter.codeToTokens(code, { lang: "typescript", theme: "github-dark" });
  const clock = vi.spyOn(performance, "now");
  let now = 0;
  clock.mockImplementation(() => (now += 10));
  const timers = vi.spyOn(globalThis, "setTimeout");
  const sliced = await tokenizeInSlices(highlighter, code, "typescript", "github-dark");
  expect(timers.mock.calls.length).toBeGreaterThan(2);
  clock.mockRestore();
  timers.mockRestore();
  const plain = (tokens: typeof whole.tokens) =>
    tokens.map((line) => line.map(({ content, color }) => [content, color]));
  expect(plain(sliced.tokens)).toEqual(plain(whole.tokens));
  highlighter.dispose();
});

it("evicts the least recently used text and never mixes texts that share both ends", () => {
  const cache = new TextKeyedCache<number>(10);
  cache.set("aaXaa", 1);
  cache.set("aaYaa", 2);
  expect(cache.get("aaXaa")).toBe(1);
  cache.set("bbbbb", 3);
  expect([cache.get("aaXaa"), cache.get("aaYaa"), cache.get("bbbbb")]).toEqual([1, undefined, 3]);
  cache.set("longer than the limit", 4);
  expect(cache.size).toBe(2);
});

it("still finds file references after the extension shortcut", () => {
  const paths = (text: string) =>
    extractAssistantFileReferences(text, "/project").map((reference) => reference.path);
  expect(paths("没有任何文件，只有 module.ts 和 service.navigateTree")).toEqual([]);
  expect(paths("见 docs/PRD.md")).toEqual(["/project/docs/PRD.md"]);
  expect(paths("file:///project/a%2Emd")).toEqual(["/project/a.md"]);
});

it("keeps universal sibling selectors out of the app styles", () => {
  const root = join(import.meta.dirname, "..");
  expect(readFileSync(join(root, "styles.css"), "utf8")).not.toMatch(/@plugin[^;]*typography/u);
  const offenders = readdirSync(root, { recursive: true, encoding: "utf8" })
    .filter((path) => path.endsWith(".tsx") && !path.includes(".test."))
    .filter((path) => /\[&[^\]\s"'`]*[+~]\*/u.test(readFileSync(join(root, path), "utf8")));
  expect(offenders).toEqual([]);
});
