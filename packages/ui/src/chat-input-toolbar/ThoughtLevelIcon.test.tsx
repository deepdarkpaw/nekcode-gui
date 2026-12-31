// @vitest-environment happy-dom
import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { ThoughtLevelIcon } from "./ThoughtLevelIcon.js";
import { getThoughtLevelGauge } from "./thoughtLevelOptions.js";

const entries = (...values: string[]) => values.map((value) => ({ value, name: value }));

function gaugeOf(value: string, all = entries("off", "low", "medium", "high", "xhigh", "max")) {
  return getThoughtLevelGauge(
    all,
    all.find((entry) => entry.value === value),
  );
}

describe("thought level gauge", () => {
  afterEach(cleanup);

  it("fills more of the brain with every level and only peaks at the top", () => {
    const fills = ["off", "low", "medium", "high", "xhigh", "max"].map((value) => gaugeOf(value));
    expect(fills[0]).toEqual({ fill: 0, peak: false });
    for (let index = 1; index < fills.length; index += 1) {
      expect(fills[index]!.fill).toBeGreaterThan(fills[index - 1]!.fill);
    }
    expect(fills.map((gauge) => gauge.peak)).toEqual([false, false, false, false, false, true]);
    expect(fills.at(-1)).toEqual({ fill: 1, peak: true });
  });

  it("keeps a level's fill independent of which levels the model offers", () => {
    expect(gaugeOf("high", entries("low", "high"))).toEqual(gaugeOf("high"));
  });

  it("spreads provider-defined levels by menu order and stays empty without a selection", () => {
    const custom = entries("none", "quick", "deep");
    expect(gaugeOf("quick", custom)).toEqual({ fill: 0.5, peak: false });
    expect(gaugeOf("deep", custom)).toEqual({ fill: 1, peak: false });
    expect(gaugeOf("missing", custom)).toEqual({ fill: 0, peak: false });
  });

  it("draws the halo only for the peak level, and animates it only on request", () => {
    const { container, rerender } = render(<ThoughtLevelIcon gauge={gaugeOf("xhigh")} animated />);
    const halo = () => container.querySelector('mask[id$="-halo"]');
    expect(halo()).toBeNull();
    rerender(<ThoughtLevelIcon gauge={gaugeOf("max")} animated />);
    expect(halo()).toBeTruthy();
    expect(container.querySelector(".thought-level-peak")).toBeTruthy();
    rerender(<ThoughtLevelIcon gauge={gaugeOf("max")} />);
    expect(halo()).toBeTruthy();
    expect(container.querySelector(".thought-level-peak")).toBeNull();
  });
});
