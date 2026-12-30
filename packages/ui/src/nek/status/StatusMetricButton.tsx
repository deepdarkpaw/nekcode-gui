import { useCallback, type ReactNode } from "react";
import { ControlHintTooltip } from "@/ControlHintTooltip.js";
import { cn } from "@/components/lib/utils.js";
import { Button } from "@/components/ui/button.js";
import type { StatusDrawerControl, StatusDrawerKind } from "./statusDrawer.js";

interface StatusMetricButtonProps {
  drawer: StatusDrawerControl;
  kind: StatusDrawerKind;
  /** 完整文案：可访问名称；界面上没有写全时也作为悬停提示。 */
  label: string;
  /** 界面和 `label` 都没有写出的补充说明，例如自动压缩的原因。 */
  hint?: string;
  className?: string;
  children: ReactNode;
}

/** 常驻条里的一项：点击在托盘抽屉里展开详情。已经写在按钮上的文字不会再弹一份提示。 */
export function StatusMetricButton({
  drawer,
  kind,
  label,
  hint = label,
  className,
  children,
}: StatusMetricButtonProps) {
  const { register } = drawer;
  // ControlHintTooltip 会合并子元素的 ref，身份不稳定会让 Radix 反复卸载再挂载触发器。
  const setRef = useCallback(
    (element: HTMLButtonElement | null) => register(kind, element),
    [kind, register],
  );
  return (
    <ControlHintTooltip title={hint}>
      <Button
        ref={setRef}
        type="button"
        variant="ghost"
        size="sm"
        data-status-metric={kind}
        aria-controls={drawer.id}
        aria-expanded={drawer.active === kind}
        aria-label={label}
        className={cn(
          "max-w-full min-w-0 shrink gap-1.5 rounded-md px-2 text-ui-sm tabular-nums text-foreground-subtle",
          className,
        )}
        onClick={() => drawer.toggle(kind)}
      >
        {children}
      </Button>
    </ControlHintTooltip>
  );
}
