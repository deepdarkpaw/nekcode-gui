import { describe, expect, it } from "vitest";
import { resolveSidePaneTabsOverflow } from "./sidePaneLayout.js";

describe("resolveSidePaneTabsOverflow", () => {
  it("keeps a tab strip at or above the 112px tab minimum before scrolling", () => {
    expect(
      resolveSidePaneTabsOverflow({
        addButtonInside: true,
        addButtonWidth: 32,
        tabCount: 1,
        viewportWidth: 148,
      }),
    ).toBe(false);
    expect(
      resolveSidePaneTabsOverflow({
        addButtonInside: true,
        addButtonWidth: 32,
        tabCount: 1,
        viewportWidth: 140,
      }),
    ).toBe(true);
  });

  it("hands the add action to the trailing area once many minimum-width tabs overflow", () => {
    expect(
      resolveSidePaneTabsOverflow({
        addButtonInside: false,
        addButtonWidth: 32,
        tabCount: 3,
        viewportWidth: 348,
      }),
    ).toBe(false);
    expect(
      resolveSidePaneTabsOverflow({
        addButtonInside: false,
        addButtonWidth: 32,
        tabCount: 3,
        viewportWidth: 300,
      }),
    ).toBe(true);
  });
});
