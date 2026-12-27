// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { createNekTestEnv, installDomPolyfills } from "../../test/nekTestUtils.js";
import type { INekSettingsHostApi, NekInstallResult } from "../../api/hostApi.js";
import { InstallNekDialog } from "./HostDialogs.js";

installDomPolyfills();
afterEach(cleanup);

it("keeps a failed remote install visible with its manual command", async () => {
  const env = createNekTestEnv();
  const host = env.host.hosts[0]!;
  vi.spyOn(env.host as unknown as INekSettingsHostApi, "installNek").mockResolvedValue({
    ok: false,
    cancelled: false,
    message: "远程下载失败",
    manualCommand: "curl -fsSL https://example.test/install.sh | sh",
  } as NekInstallResult);

  render(<InstallNekDialog open onOpenChange={vi.fn()} host={host} />, {
    wrapper: env.wrapper,
  });
  fireEvent.click(screen.getByRole("button", { name: "更新 nek" }));

  const alert = await screen.findByRole("alert");
  expect(within(alert).getByText("远程下载失败")).toBeTruthy();
  expect(screen.getByText("curl -fsSL https://example.test/install.sh | sh")).toBeTruthy();
});

it("shows a visible cancel action while a remote install is streaming", async () => {
  const env = createNekTestEnv();
  const host = env.host.hosts[0]!;
  let finish!: (value: NekInstallResult) => void;
  vi.spyOn(env.host as unknown as INekSettingsHostApi, "installNek").mockImplementation(
    () =>
      new Promise<NekInstallResult>((resolve) => {
        finish = resolve;
      }),
  );
  const cancel = vi.spyOn(env.host, "cancelInstall").mockResolvedValue();

  render(<InstallNekDialog open onOpenChange={vi.fn()} host={host} />, {
    wrapper: env.wrapper,
  });
  fireEvent.click(screen.getByRole("button", { name: "更新 nek" }));
  const cancelButton = await screen.findByRole("button", { name: "取消安装" });
  fireEvent.click(cancelButton);
  await waitFor(() => expect(cancel).toHaveBeenCalledWith(host.connectionId));
  finish({
    ok: false,
    cancelled: true,
    message: "安装已取消",
    manualCommand: "nek update",
  });
});
