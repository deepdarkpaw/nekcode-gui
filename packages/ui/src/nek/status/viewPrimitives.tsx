import type { ReactNode } from "react";
import { cn } from "@/components/lib/utils.js";
import { AsyncButton } from "@/components/ui/async-button.js";
import { useZCodeIntl } from "@/i18n/IntlProvider.js";
import type { StatusActionHandle, StatusMessage } from "./controllerTypes.js";
import type { ContextLevel } from "./format.js";

export function statusMessageText(
  intl: ReturnType<typeof useZCodeIntl>["intl"],
  message: StatusMessage,
): string {
  return intl.formatMessage({ id: message.id }, message.values);
}

export function renderStatusMessage(
  intl: ReturnType<typeof useZCodeIntl>["intl"],
  message: StatusMessage | undefined,
): string | undefined {
  return message ? statusMessageText(intl, message) : undefined;
}

interface StatusActionButtonProps {
  action: StatusActionHandle;
  label: string;
  actionId: string;
  shortcut?: string;
  ariaLabel?: string;
  variant?: "default" | "outline" | "secondary" | "ghost" | "destructive" | "warning" | "link";
  size?: "default" | "xs" | "sm" | "lg";
  /** 只显示图标（children）；`label` 作为 tooltip 与可访问名称。 */
  iconOnly?: boolean;
  /**
   * 失败原因只出现一次：`inline`（默认）写在按钮下方；`external` 由所在行自己显示；
   * `tooltip` 弹在按钮上，用于高度固定、行内放不下的单行条。
   */
  errorPlacement?: "inline" | "external" | "tooltip";
  /** 这个按钮会原位顶替刚点过的按钮：双击的第二下不能落到它上面。 */
  ignoreDoubleClick?: boolean;
  className?: string;
  children?: ReactNode;
}

export function StatusActionButton({
  action,
  label,
  actionId,
  shortcut,
  ariaLabel,
  variant,
  size = "sm",
  iconOnly = false,
  errorPlacement = "inline",
  ignoreDoubleClick = false,
  className,
  children,
}: StatusActionButtonProps) {
  const { intl } = useZCodeIntl();
  if (!action.visible) return null;
  const disabled = !action.enabled || action.pending;
  const disabledReason = renderStatusMessage(intl, action.disabledReason);
  const resolvedVariant = action.primary
    ? "default"
    : (variant ?? (action.destructive ? "destructive" : "ghost"));
  return (
    <span className="inline-flex min-w-0 flex-col items-end gap-1">
      <AsyncButton
        type="button"
        data-status-action={actionId}
        variant={resolvedVariant}
        size={iconOnly ? "icon-sm" : size}
        disabled={disabled}
        disabledReason={disabledReason}
        pending={action.pending}
        error={action.error}
        errorTooltip={errorPlacement === "tooltip"}
        successFeedback="none"
        label={shortcut || iconOnly ? label : undefined}
        shortcut={shortcut}
        aria-label={ariaLabel ?? label}
        data-primary={action.primary || undefined}
        className={cn("rounded-md text-ui-sm", className)}
        icon={children}
        onClick={async (event) => {
          event.stopPropagation();
          if (ignoreDoubleClick && event.detail > 1) return;
          await action.run();
        }}
      >
        {label}
      </AsyncButton>
      {action.error && errorPlacement === "inline" ? (
        <span role="alert" className="text-ui-sm break-words text-destructive">
          {action.error}
        </span>
      ) : null}
    </span>
  );
}

export function statusToneClass(tone: "neutral" | "success" | "danger" | "muted"): string {
  switch (tone) {
    case "success":
      return "bg-success/15 text-success";
    case "danger":
      return "bg-destructive/15 text-destructive";
    case "muted":
      return "bg-surface text-foreground-subtle";
    case "neutral":
      return "bg-surface text-foreground";
  }
}

/** 上下文占用的文字色：正常时用主文字色，数字本身是这一项的重点。 */
export function contextTextClass(level: ContextLevel): string {
  switch (level) {
    case "warning":
      return "text-warning";
    case "danger":
      return "text-destructive";
    case "neutral":
      return "text-foreground";
  }
}

export function contextMeterClass(level: ContextLevel): string {
  switch (level) {
    case "warning":
      return "bg-warning";
    case "danger":
      return "bg-destructive";
    case "neutral":
      return "bg-foreground-subtle";
  }
}
