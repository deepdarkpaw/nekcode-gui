import type { ReactNode } from "react";
import { CircleAlertIcon, CopyIcon, LoaderCircleIcon, RotateCwIcon } from "lucide-react";
import { AsyncButton } from "@/components/ui/async-button.js";
import { useZCodeIntl } from "@/i18n/IntlProvider.js";
import type { StatusDrawerControl, StatusDrawerKind } from "./statusDrawer.js";
import { StatusMetricButton } from "./StatusMetricButton.js";

/** `progress` 是正常进行中，不用警告色；只有等待重试与失败才带语义色，且只染图标。 */
type StatusNoticeTone = "progress" | "waiting" | "error";

function toneIcon(tone: StatusNoticeTone) {
  switch (tone) {
    case "progress":
      return (
        <LoaderCircleIcon
          aria-hidden="true"
          className="size-3.5 shrink-0 animate-spin text-foreground-subtle motion-reduce:animate-none"
        />
      );
    case "waiting":
      return (
        <RotateCwIcon aria-hidden="true" className="size-3.5 shrink-0 text-state-caution-accent" />
      );
    case "error":
      return (
        <CircleAlertIcon aria-hidden="true" className="size-3.5 shrink-0 text-state-error-accent" />
      );
  }
}

interface StatusNoticeProps {
  view: string;
  tone: StatusNoticeTone;
  title: string;
  /** 一行原因摘要，只占标题与操作之间剩下的宽度；完整内容在"详情"抽屉里。 */
  summary?: string;
  /** 有原始报错可看时传入：点"详情"在托盘的抽屉里展开。 */
  detail?: { kind: StatusDrawerKind; drawer: StatusDrawerControl };
  actions?: ReactNode;
}

/**
 * 常驻条里的一条瞬态状态，和指标共用同一行，出现与消失都不改变托盘高度。
 * 只有窄到放不下时才换到指标上方单独一行。
 */
export function StatusNotice({ view, tone, title, summary, detail, actions }: StatusNoticeProps) {
  const { intl } = useZCodeIntl();
  const detailLabel = intl.formatMessage({ id: "nek.status.notice.details" });
  return (
    <div
      data-slot="status-notice"
      data-status-view={view}
      data-status-tone={tone}
      role={tone === "error" ? "alert" : "status"}
      className="order-first flex min-h-6 min-w-0 basis-full items-center gap-1.5 pl-2 @xl/dock:order-none @xl/dock:flex-1 @xl/dock:basis-0"
    >
      {toneIcon(tone)}
      <span className="min-w-0 truncate text-ui-sm text-foreground">{title}</span>
      <span className="min-w-0 flex-1 basis-0 truncate text-ui-sm text-foreground-subtle">
        {summary}
      </span>
      <div className="flex shrink-0 items-center">
        {detail ? (
          <StatusMetricButton drawer={detail.drawer} kind={detail.kind} label={detailLabel}>
            {detailLabel}
          </StatusMetricButton>
        ) : null}
        {actions}
      </div>
    </div>
  );
}

/** 抽屉里的原始报错全文，可复制。 */
export function StatusErrorDetail({ text }: { text: string }) {
  const { intl } = useZCodeIntl();
  return (
    <div className="relative">
      <pre className="overflow-x-auto py-1 pr-9 pl-1.5 font-mono text-ui-sm whitespace-pre-wrap break-words text-foreground-subtle select-text">
        {text}
      </pre>
      <AsyncButton
        type="button"
        variant="ghost"
        size="icon-sm"
        label={intl.formatMessage({ id: "common.copy" })}
        icon={<CopyIcon />}
        className="absolute top-0 right-0 rounded-md text-foreground-subtle"
        onClick={() => navigator.clipboard.writeText(text)}
      />
    </div>
  );
}
