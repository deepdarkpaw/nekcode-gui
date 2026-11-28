// @vitest-environment happy-dom
import { cleanup, render } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { ZCodeIntlProvider } from "@/i18n/IntlProvider.js";
import { TooltipProvider } from "@/components/ui/tooltip.js";
import { MessageResponse } from "./message.js";

afterEach(cleanup);

function message(text: string, streaming = false) {
  return (
    <ZCodeIntlProvider initialLocale="zh-CN">
      <TooltipProvider>
        <MessageResponse streaming={streaming}>{text}</MessageResponse>
      </TooltipProvider>
    </ZCodeIntlProvider>
  );
}

it.each([false, true])("renders TeX in prose and table cells (streaming=%s)", (streaming) => {
  const { container } = render(
    message(
      String.raw`增益 \(g_0\approx \ln(G_0)/L\)，长度 $L$。

| 量 | 含义 |
| --- | --- |
| \(E_{\rm in}\) | 输入能量 |`,
      streaming,
    ),
  );
  expect(container.querySelectorAll("p .katex")).toHaveLength(2);
  expect(container.querySelector("td .katex annotation")?.textContent).toBe(String.raw`E_{\rm in}`);
});

it("does not interpret plain parentheses, code or escaped delimiters as math", () => {
  const { container } = render(
    message(
      [String.raw`(L) 与 \\(x\\)，价格 $5 到 $10。`, "`\\(y\\)`", "```text\n\\(z\\)\n```"].join(
        "\n\n",
      ),
    ),
  );
  expect(container.querySelector(".katex")).toBeNull();
  expect(container.textContent).toContain(String.raw`\(y\)`);
});

it.each([false, true])(
  "renders standalone bracket equations in display mode (streaming=%s)",
  (streaming) => {
    const formula = String.raw`\frac{dI}{dz}=\bigl[\sigma_e N_2(z)-\alpha_{\rm loss}(z)\bigr]I`;
    const aligned = String.raw`\begin{aligned}
F_{\rm out} &= G_0 F_{\rm in} \\
x &= y
\end{aligned}`;
    const ui = render(
      message(
        ["第一式：", `\\[${formula}\\]`, "下一式：", "\\[", aligned, "\\]", "下一段。"].join("\n"),
        streaming,
      ),
    );
    expect(
      [...ui.container.querySelectorAll(".katex-display annotation")].map((n) => n.textContent),
    ).toEqual([formula, aligned]);
    expect(ui.container.textContent).toContain("下一段。");
  },
);

it("does not turn bracket examples, escaped delimiters or plain brackets into display math", () => {
  const ui = render(
    message(["[x]", String.raw`\\[x\\]`, "`\\[x\\]`", "```text\n\\[x\\]\n```"].join("\n\n")),
  );
  expect(ui.container.querySelector(".katex")).toBeNull();
});

it("does not consume following Markdown when a display equation is incomplete", () => {
  const ui = render(
    message(
      String.raw`\[
x^2

**仍是正文**`,
      true,
    ),
  );
  expect(ui.container.querySelector(".katex")).toBeNull();
  expect(ui.container.querySelector("strong")?.textContent).toBe("仍是正文");
  ui.rerender(
    message(
      String.raw`\[
x^2
\]`,
      true,
    ),
  );
  expect(ui.container.querySelector(".katex-display annotation")?.textContent).toBe("x^2");
});

it("keeps native dollar blocks and bracket equations in Markdown containers", () => {
  const ui = render(
    message(String.raw`$$
a^2
$$

> \[b^2\]

- \[c^2\]`),
  );
  expect(ui.container.querySelectorAll(".katex-display")).toHaveLength(3);
  expect(ui.container.querySelector("blockquote .katex-display annotation")?.textContent).toBe(
    "b^2",
  );
  expect(ui.container.querySelector("li .katex-display annotation")?.textContent).toBe("c^2");
});

it("waits for a closing delimiter while streaming", () => {
  const ui = render(message(String.raw`能量 \(E_0`, true));
  expect(ui.container.querySelector(".katex")).toBeNull();
  ui.rerender(message(String.raw`能量 \(E_0\)`, true));
  expect(ui.container.querySelector(".katex annotation")?.textContent).toBe("E_0");
});
