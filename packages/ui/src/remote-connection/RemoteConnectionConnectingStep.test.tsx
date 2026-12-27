// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ComponentProps } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { TooltipProvider } from "@/components/ui/tooltip.js";
import { ZCodeIntlProvider } from "@/i18n/IntlProvider.js";
import { installDomPolyfills } from "@/settings/nek/test/nekTestUtils.js";
import { RemoteConnectionConnectingStep } from "./RemoteConnectionConnectingStep.js";

installDomPolyfills();
afterEach(cleanup);

function renderStep(
  overrides: Partial<ComponentProps<typeof RemoteConnectionConnectingStep>> = {},
) {
  return render(
    <ZCodeIntlProvider initialLocale="zh-CN">
      <TooltipProvider>
        <RemoteConnectionConnectingStep
          logs={[]}
          errorMessage=""
          loading={false}
          onBack={vi.fn()}
          onRetry={vi.fn()}
          {...overrides}
        />
      </TooltipProvider>
    </ZCodeIntlProvider>,
  );
}

it("shows an explicit remote nek install branch after gui-server connection", () => {
  const onInstall = vi.fn();
  const onProbe = vi.fn();
  renderStep({
    remoteNek: { state: "not_installed" },
    remoteNekHost: "dev-box",
    onInstallRemoteNek: onInstall,
    onProbeRemoteNek: onProbe,
  });

  expect(screen.getByText("dev-box 尚未安装 nek")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "安装 nek" }));
  fireEvent.click(screen.getByRole("button", { name: "重新检测 nek" }));
  expect(onInstall).toHaveBeenCalledOnce();
  expect(onProbe).toHaveBeenCalledOnce();
});

it("keeps a failed install visible and exposes cancellation while streaming", () => {
  const onCancel = vi.fn();
  renderStep({
    remoteNek: { state: "incompatible", version: "0.1.0", message: "协议版本过旧" },
    remoteNekHost: "dev-box",
    remoteNekOperation: "installing",
    remoteNekError: "下载失败",
    onCancelRemoteNek: onCancel,
  });

  expect(screen.getByText("下载失败")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "取消安装" }));
  expect(onCancel).toHaveBeenCalledOnce();
});
