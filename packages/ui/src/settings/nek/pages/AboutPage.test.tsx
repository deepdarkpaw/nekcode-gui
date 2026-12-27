// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { createNekTestEnv, installDomPolyfills } from "../test/nekTestUtils.js";
import { AboutPage } from "./AboutPage.js";

installDomPolyfills();
afterEach(cleanup);

it("checks and displays the selected target's Core update result", async () => {
  const env = createNekTestEnv();
  render(<AboutPage />, { wrapper: env.wrapper });

  expect(await screen.findByText("nek 版本")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "检查更新" }));
  expect(await screen.findByText("可以从 0.4.0 更新到 0.4.1")).toBeTruthy();

  fireEvent.click(screen.getByRole("button", { name: "更新到 0.4.1" }));
  await waitFor(() => expect(screen.getByText("0.4.1 已是最新版本")).toBeTruthy(), {
    timeout: 2_000,
  });
});
