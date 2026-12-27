import { describe, expect, it } from "vitest";
import { parseNekUpdateCheckOutput } from "./desktopNekUpdate.js";

describe("parseNekUpdateCheckOutput", () => {
  it("accepts exit 0 and parses the textual target", () => {
    expect(
      parseNekUpdateCheckOutput(
        "Current: 0.6.1\nTarget (stable): nek-v0.6.1\nAlready up to date.\n",
        0,
        "0.6.1",
      ),
    ).toEqual({
      current: "0.6.1",
      latest: "nek-v0.6.1",
      updateAvailable: false,
    });
  });

  it("accepts exit 2 only when the output says an update is available", () => {
    expect(
      parseNekUpdateCheckOutput(
        "Current: nek-v0.6.0\nTarget (stable): nek-v0.6.1\nUpdate available.\n",
        2,
        "0.6.0",
      ),
    ).toMatchObject({ current: "nek-v0.6.0", latest: "nek-v0.6.1", updateAvailable: true });
  });

  it("reports stable with no tags instead of pretending the installed version is latest", () => {
    const result = parseNekUpdateCheckOutput(
      "Current: 0.6.1\nTarget: no nek-v* stable tags found\nNo stable update is available.\n",
      0,
      "0.6.1",
    );
    expect(result.updateAvailable).toBe(false);
    expect(result.message).toContain("尚无");
  });

  it("rejects non-git failures and contradictory output", () => {
    expect(() => parseNekUpdateCheckOutput("Error: requires a git checkout\n", 1, "0.6.1")).toThrow(
      /无法完成/u,
    );
    expect(() =>
      parseNekUpdateCheckOutput(
        "Current: 0.6.1\nTarget (stable): nek-v0.6.2\nUpdate available.\nAlready up to date.\n",
        0,
        "0.6.1",
      ),
    ).toThrow(/更新/u);
  });
});
