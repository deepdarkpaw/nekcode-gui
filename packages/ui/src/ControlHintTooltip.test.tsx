// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ComponentProps } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TooltipProvider } from "@/components/ui/tooltip.js";
import { installDomPolyfills } from "@/settings/nek/test/nekTestUtils.js";
import { ControlHintTooltip } from "./ControlHintTooltip.js";

installDomPolyfills();

function renderTooltip(open: boolean | undefined) {
  return (
    <TooltipProvider>
      <ControlHintTooltip title="Model" open={open}>
        <button type="button">trigger</button>
      </ControlHintTooltip>
    </TooltipProvider>
  );
}

describe("ControlHintTooltip", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("keeps the Radix root controlled while the override toggles", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const rendered = render(renderTooltip(undefined));
    expect(screen.queryByRole("tooltip")).toBeNull();

    rendered.rerender(renderTooltip(true));
    expect(screen.getAllByText("Model").length).toBeGreaterThan(0);

    rendered.rerender(renderTooltip(undefined));
    rendered.rerender(renderTooltip(false));
    const messages = [...warn.mock.calls, ...error.mock.calls].map((call) => String(call[0]));
    expect(messages.filter((message) => /controlled/u.test(message))).toEqual([]);
  });

  describe("when the trigger already shows the label", () => {
    const hint = (props: Partial<ComponentProps<typeof ControlHintTooltip>>) => {
      render(
        <TooltipProvider>
          <ControlHintTooltip title="模型: gemini-4" label="gemini-4" {...props}>
            <button type="button">gemini-4</button>
          </ControlHintTooltip>
        </TooltipProvider>,
      );
      fireEvent.focus(screen.getByRole("button"));
      return screen.queryByRole("tooltip")?.textContent ?? null;
    };
    /** happy-dom 不排版：触发器给足宽度，文字宽度 0 表示被收起。 */
    const layOutText = (width: number) => {
      vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue(
        new DOMRect(0, 0, 100, 16),
      );
      vi.spyOn(Range.prototype, "getBoundingClientRect").mockReturnValue(
        new DOMRect(0, 0, width, 16),
      );
    };

    it("does not open when it would only repeat the label", () => {
      layOutText(40);
      expect(hint({})).toBeNull();
    });

    it("shows the action and shortcut instead of the label", () => {
      layOutText(40);
      const text = hint({ visibleTitle: "切换模型", shortcut: "Ctrl+L" });
      expect(text).toContain("切换模型");
      expect(text).toContain("Ctrl+L");
      expect(text).not.toContain("gemini-4");
    });

    it("falls back to the full title when the label is collapsed", () => {
      layOutText(0);
      expect(hint({ visibleTitle: "切换模型" })).toContain("模型: gemini-4");
    });
  });
});
