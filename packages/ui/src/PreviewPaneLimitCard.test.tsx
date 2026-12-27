import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { PreviewPaneLimitCard } from "./PreviewPaneLimitCard.js";

describe("PreviewPaneLimitCard", () => {
  it("keeps the limit state neutral, names the file, and exposes safe actions", () => {
    const html = renderToStaticMarkup(
      <PreviewPaneLimitCard
        fileName="large-image.png"
        totalBytes={2 * 1024 * 1024}
        reason="图片超过 8 MB 的内联预览上限。"
        copyPathLabel="复制路径"
        openExternalLabel="在编辑器中打开"
        onCopyPath={vi.fn()}
        onOpenExternal={vi.fn()}
      />,
    );

    expect(html).toContain('role="status"');
    expect(html).toContain("large-image.png");
    expect(html).toContain("2 MB");
    expect(html).toContain("图片超过 8 MB 的内联预览上限。");
    expect(html).toContain("复制路径");
    expect(html).toContain("在编辑器中打开");
    expect(html).not.toContain("text-destructive");
  });
});
