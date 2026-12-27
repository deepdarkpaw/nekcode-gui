/**
 * `nek update --check` 的稳定适配层。
 *
 * nek 的检查契约是退出码 0（无更新）、2（有更新）、1（检查失败），同时输出
 * Current / Target / 状态三行。这里保留有界文本，只接受完整的成功报告，避免把
 * 网络失败、非 git 安装或未知输出伪装成“已是最新”。
 */
import type { NekUpdateCheck } from "@zcode/shared/nek-protocol";

export const MAX_NEK_UPDATE_OUTPUT_BYTES = 64 * 1024;

function tailOutput(output: string): string {
  const bounded = output.slice(-MAX_NEK_UPDATE_OUTPUT_BYTES).trim();
  return bounded.length > 2_048 ? `${bounded.slice(-2_048)}…` : bounded;
}

function extractLine(output: string, pattern: RegExp): string | undefined {
  for (const line of output.split(/\r?\n/u).reverse()) {
    const match = pattern.exec(line.trim());
    if (match?.[1]) return match[1].trim();
  }
  return undefined;
}

/** 解析 `nek update --check`，仅允许 CLI 明确报告成功状态。 */
export function parseNekUpdateCheckOutput(
  output: string,
  exitCode: number | null,
  detectedVersion: string,
): NekUpdateCheck {
  const bounded = output.slice(-MAX_NEK_UPDATE_OUTPUT_BYTES);
  if (exitCode !== 0 && exitCode !== 2) {
    const detail = tailOutput(bounded);
    throw new Error(
      `nek update --check 无法完成（退出码 ${exitCode ?? "无"}）${detail ? `：${detail}` : ""}`,
    );
  }

  const current = extractLine(bounded, /^Current:\s*(.+)$/u) ?? detectedVersion;
  const noStableTags = /no nek-v\* stable tags found/iu.test(bounded);
  if (noStableTags) {
    if (exitCode !== 0) throw new Error("nek update --check 返回了无效的 stable 通道结果");
    return {
      current,
      latest: current,
      updateAvailable: false,
      message: "stable 通道尚无 nek-v* 发布标签；可切换到 dev 通道后重试。",
    };
  }

  const latest = extractLine(bounded, /^Target(?:\s*\([^)]*\))?:\s*(.+)$/u);
  const updateAvailable = /update available\.?/iu.test(bounded);
  const upToDate = /already up to date\.?/iu.test(bounded);
  if (updateAvailable && upToDate) {
    throw new Error("nek update --check 同时报告了有更新和已是最新");
  }
  if (
    !latest ||
    (!updateAvailable && !upToDate) ||
    (updateAvailable && !upToDate && exitCode !== 2)
  ) {
    const detail = tailOutput(bounded);
    throw new Error(`nek update --check 返回了无法识别的成功结果${detail ? `：${detail}` : ""}`);
  }
  if (exitCode === 2 && !updateAvailable) {
    throw new Error("nek update --check 退出码为 2，但没有报告可用更新");
  }
  if (exitCode === 0 && updateAvailable) {
    throw new Error("nek update --check 报告了更新，但退出码为 0");
  }
  return { current, latest, updateAvailable };
}
