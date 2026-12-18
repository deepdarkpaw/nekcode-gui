// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { CopyToHostDialog } from "./CopyToHostDialog.js";
import { createNekTestEnv, installDomPolyfills, type NekTestEnv } from "../../test/nekTestUtils.js";
import { MOCK_PROJECT_CWD, MOCK_REMOTE_CONNECTED } from "../../api/mock/mockSeed.js";

let env: NekTestEnv;

beforeEach(() => {
  installDomPolyfills();
  env = createNekTestEnv();
});
afterEach(() => cleanup());

const TARGET = { kind: "remote", connectionId: MOCK_REMOTE_CONNECTED } as const;

function renderDialog() {
  const onOpenChange = vi.fn();
  render(
    <CopyToHostDialog open onOpenChange={onOpenChange} target={TARGET} hostLabel="dev-box" />,
    { wrapper: env.wrapper },
  );
  return { onOpenChange };
}

describe("CopyToHostDialog", () => {
  it("shows per-item results and retries the failed items", async () => {
    env.config.failCopyItem("provider:deepseek", "disk full");
    renderDialog();
    const dialog = await screen.findByRole("dialog");
    await within(dialog).findByText(/DeepSeek/);
    await act(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: /预览 \d+ 项/ }));
    });
    const copyButton = await within(dialog).findByRole("button", { name: /复制 \d+ 项/ });
    await act(async () => {
      fireEvent.click(copyButton);
    });

    // 逐项结果：失败项给出原因，其他项照常完成。
    expect(await within(dialog).findByText("disk full")).toBeDefined();
    expect(within(dialog).getByText("失败")).toBeDefined();
    expect(
      env.config.machines
        .get(`remote:${MOCK_REMOTE_CONNECTED}`)
        ?.models.value.some((provider) => provider.id === "deepseek"),
    ).toBe(false);

    // 重试后该项成功写入目标机器，失败计数归零。
    await act(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: "重试复制" }));
    });
    const summary = await within(dialog).findByText(/失败 0 项/);
    expect(summary.textContent).toContain("失败 0 项");
    expect(
      env.config.machines
        .get(`remote:${MOCK_REMOTE_CONNECTED}`)
        ?.models.value.some((provider) => provider.id === "deepseek"),
    ).toBe(true);
  });

  it("shows the terminal scope and can remove only the global filter on confirmation", async () => {
    delete env.config.machines.get("local")!.settings.value.enabledModels;
    const remote = env.config.machines.get(`remote:${MOCK_REMOTE_CONNECTED}`)!;
    const previous = { ...remote.settings.value };
    remote.settings.value.enabledModels = ["openrouter/*"];
    renderDialog();
    await screen.findByText(/DeepSeek/);
    fireEvent.click(screen.getByRole("button", { name: /预览 \d+ 项/ }));
    expect(await screen.findByText(/目标目录：\/home\/dev\/\.nek\/agent/)).toBeDefined();
    expect(screen.getByText(/保留远端全局默认模型：openrouter/)).toBeDefined();
    expect(screen.getByText(/终端 \/model.*Tab/)).toBeDefined();
    const keep = screen.getByRole("radio", { name: "保留范围" });
    expect(keep.getAttribute("aria-checked")).toBe("true");
    fireEvent.click(screen.getByRole("radio", { name: "使用全部模型" }));
    expect(screen.getByText(/将清除远端全局循环范围/)).toBeDefined();
    expect(remote.settings.value.enabledModels).toEqual(["openrouter/*"]);
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /复制 \d+ 项/ }));
    });
    expect(remote.settings.value).toEqual(previous);
  });

  it("reports a skipped scope and refreshes conflicts when going back after copying", async () => {
    delete env.config.machines.get("local")!.settings.value.enabledModels;
    const remote = env.config.machines.get(`remote:${MOCK_REMOTE_CONNECTED}`)!;
    remote.settings.value.enabledModels = ["openrouter/*"];
    const { onOpenChange } = renderDialog();
    await screen.findByText(/DeepSeek/);
    fireEvent.click(screen.getByRole("button", { name: /预览 \d+ 项/ }));
    fireEvent.click(await screen.findByRole("button", { name: /复制 \d+ 项/ }));
    expect(await screen.findByText("已跳过")).toBeDefined();
    expect(onOpenChange).not.toHaveBeenCalled();
    expect(remote.settings.value.enabledModels).toEqual(["openrouter/*"]);
    fireEvent.click(screen.getByRole("button", { name: "返回修改" }));
    fireEvent.click(screen.getByRole("button", { name: /预览 \d+ 项/ }));
    expect(
      (await screen.findByRole("button", { name: "复制 0 项" })).hasAttribute("disabled"),
    ).toBe(true);
  });

  it("previews defaults according to overwrite vs skip and keeps the trusted project warning", async () => {
    const key = `remote:${MOCK_REMOTE_CONNECTED}`;
    const projectEnvironmentKey = env.config.machines.get(key)!.info.remoteEnvironmentKey;
    env = createNekTestEnv({ projectEnvironmentKey });
    delete env.config.machines.get("local")!.settings.value.enabledModels;
    const remote = env.config.machines.get(key)!;
    remote.settings.value.enabledModels = ["openrouter/*"];
    const project = await env.config.readSettings(TARGET, "project", MOCK_PROJECT_CWD);
    await env.config.patchSettings(
      TARGET,
      "project",
      { enabledModels: ["openrouter/*"] },
      { ...project, cwd: MOCK_PROJECT_CWD },
    );
    await env.config.setProjectTrust(TARGET, MOCK_PROJECT_CWD, true);
    renderDialog();
    fireEvent.click(await screen.findByRole("checkbox", { name: "默认模型与循环范围" }));
    fireEvent.click(screen.getByRole("button", { name: /预览 \d+ 项/ }));
    expect(await screen.findByText(/保留远端全局默认模型：openrouter/)).toBeDefined();
    expect(screen.queryByRole("radio", { name: "使用全部模型" })).toBeNull();
    fireEvent.click(screen.getByRole("radio", { name: "覆盖" }));
    expect(screen.getByText(/使用本机的全局默认模型：deepseek\/deepseek-chat/)).toBeDefined();
    expect(screen.getByText(/将清除远端全局循环范围/)).toBeDefined();
    expect(screen.getByText(/当前项目的 .nek\/settings.json/)).toBeDefined();
  });

  it("shows portability warnings for values that depend on the local machine", async () => {
    const preview = env.config.previewCopy;
    vi.spyOn(env.config, "previewCopy").mockImplementation(async (...args) => {
      const result = await preview(...args);
      return {
        items: result.items.map((item, index) =>
          index === 0
            ? {
                ...item,
                warnings: [
                  { kind: "env", names: ["OPENAI_KEY", "TEAM_ID"] },
                  { kind: "windowsPath" },
                ],
              }
            : item,
        ),
      };
    });
    renderDialog();
    const dialog = await screen.findByRole("dialog");
    await within(dialog).findByText(/DeepSeek/);
    await act(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: /预览 \d+ 项/ }));
    });
    expect(await within(dialog).findByText(/引用了环境变量 OPENAI_KEY, TEAM_ID/)).toBeDefined();
    expect(within(dialog).getByText(/包含 Windows 路径或程序/)).toBeDefined();
  });
});
