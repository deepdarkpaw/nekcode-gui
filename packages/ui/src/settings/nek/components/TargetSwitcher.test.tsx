// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, expect, it } from "vitest";
import { TooltipProvider } from "@/components/ui/tooltip.js";
import { ZCodeIntlProvider } from "@/i18n/IntlProvider.js";
import { createNekTestEnv, installDomPolyfills } from "../test/nekTestUtils.js";
import { NekSettingsProvider, useNekTargetSelection } from "../api/NekSettingsContext.js";
import { TargetSwitcher } from "./TargetSwitcher.js";

installDomPolyfills();
afterEach(() => {
  cleanup();
  useNekTargetSelection.setState({ target: { kind: "local" } });
});

it("localizes the local target and distinguishes the active workspace from saved hosts", async () => {
  const env = createNekTestEnv();
  const workspace = {
    target: { kind: "remote", connectionId: env.host.hosts[0]!.connectionId } as const,
    hostname: "10.0.0.5",
    label: "dev-box",
    connected: true,
    nek: env.host.hosts[0]!.nek,
  };
  const wrapper = ({ children }: { children: ReactNode }) => (
    <ZCodeIntlProvider initialLocale="zh-CN">
      <TooltipProvider>
        <NekSettingsProvider
          apis={{ config: env.config, host: env.host, isMock: true }}
          selection={{
            target: workspace.target,
            projectTarget: workspace.target,
            workspaceInfo: workspace,
            fixedTarget: false,
            setTarget: () => undefined,
          }}
        >
          {children}
        </NekSettingsProvider>
      </TooltipProvider>
    </ZCodeIntlProvider>
  );

  render(<TargetSwitcher />, { wrapper });
  const trigger = await screen.findByRole("button", { name: /dev-box/ });
  expect(trigger).toBeTruthy();
  fireEvent.pointerDown(trigger, { button: 0 });

  await waitFor(() => {
    expect(screen.getByText("当前工作区连接（临时目标）")).toBeTruthy();
    expect(screen.getAllByText("已保存主机").length).toBeGreaterThan(0);
    expect(screen.getByText("本机")).toBeTruthy();
  });
  expect(within(screen.getByRole("menu")).getAllByText("dev-box")).toHaveLength(1);
});
