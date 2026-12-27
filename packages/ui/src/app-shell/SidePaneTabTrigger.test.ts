import { describe, expect, it } from "vitest";
import { splitSidePaneTabTitle } from "./SidePaneTabTrigger.js";

describe("splitSidePaneTabTitle", () => {
  it("keeps the extension visible while the middle prefix can ellipsize", () => {
    expect(splitSidePaneTabTitle("a-very-long-file-name.ts")).toEqual({
      prefix: "a-very-long-file-name",
      suffix: ".ts",
    });
  });

  it("keeps a trailing ordinal together with the extension", () => {
    expect(splitSidePaneTabTitle("conversation-preview-12.md")).toEqual({
      prefix: "conversation-preview-",
      suffix: "12.md",
    });
  });

  it("preserves numeric tab ordinals without inventing a file extension", () => {
    expect(splitSidePaneTabTitle("Selection chat 3")).toEqual({
      prefix: "Selection chat ",
      suffix: "3",
    });
  });
});
