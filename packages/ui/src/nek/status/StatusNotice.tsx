import type { ReactNode } from "react";
import { CircleAlertIcon, CopyIcon, LoaderCircleIcon, RotateCwIcon } from "lucide-react";
import { AsyncButton } from "@/components/ui/async-button.js";
import { Fold, FoldContent, FoldTrigger } from "@/components/ui/fold.js";
import { useZCodeIntl } from "@/i18n/IntlProvider.js";

/** `progress` 是正常进行中，不用警告色；只有等待重试与失败才带语义色，且只染图标。 */
type StatusNoticeTone = "progress" | "waiting" | "error";

function toneIcon(tone: StatusNoticeTone) {
  switch (tone) {
    case "progress":
      return (
        <LoaderCircleIcon
          aria-hidden="true"
          className="size-4 shrink-0 animate-spin text-foreground-subtle motion-reduce:animate-none"
        />
      );
    case "waiting":
      return (
        <RotateCwIcon aria-hidden="true" className="size-4 shrink-0 text-state-caution-accent" />
      );
    case "error":
      return (
        <CircleAlertIcon aria-hidden="true" className="size-4 shrink-0 text-state-error-accent" />
      );
  }
}

interface StatusNoticeProps {
  view: string;
  tone: StatusNoticeTone;
  title: string;
  /** 已用时长等每秒变化的短值；不进读屏播报，避免逐秒朗读。 */
  elapsed?: string;
  /** 一行原因摘要，放不下就截断；完整内容在 `detail`。 */
  summary?: string;
  /** 原始报错全文，折叠在"详情"里。 */
  detail?: string;
  /** 本行操作自身的失败原因，单独占一行，不再弹 tooltip。 */
  actionError?: string;
  actions?: ReactNode;
}

/** 状态托盘里的一条瞬态状态：一行说清发生了什么和能做什么，原始报错按需展开。 */
export function StatusNotice({
  view,
  tone,
  title,
  elapsed,
  summary,
  detail,
  actionError,
  actions,
}: StatusNoticeProps) {
  const { intl } = useZCodeIntl();
  return (
    <Fold
      data-slot="status-notice"
      data-status-view={view}
      data-status-tone={tone}
      role={tone === "error" ? "alert" : "status"}
      className="min-w-0 py-1 pr-1.5 pl-3"
    >
      <div className="flex min-h-7 min-w-0 items-center gap-2">
        {toneIcon(tone)}
        <div className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-2">
          <span className="min-w-0 break-words text-ui-base text-foreground">{title}</span>
          {elapsed ? (
            <span aria-hidden="true" className="text-ui-sm tabular-nums text-foreground-subtle">
              {elapsed}
            </span>
          ) : null}
          {summary ? (
            <span className="min-w-0 flex-1 basis-40 truncate text-ui-sm text-foreground-subtle">
              {summary}
            </span>
          ) : null}
        </div>
        <div className="flex shrink-0 items-center gap-0.5">
          {detail ? (
            <FoldTrigger
              chevron={false}
              className="h-6 shrink-0 rounded-md px-2 text-ui-sm text-foreground-subtle transition-colors hover:bg-hover hover:text-foreground aria-expanded:bg-hover aria-expanded:text-foreground"
            >
              {intl.formatMessage({ id: "nek.status.notice.details" })}
            </FoldTrigger>
          ) : null}
          {actions}
        </div>
      </div>
      {actionError ? (
        <p role="alert" className="pb-1 pl-6 text-ui-sm break-words text-destructive">
          {actionError}
        </p>
      ) : null}
      {detail ? (
        <FoldContent>
          <div className="relative mt-0.5 mr-1.5 mb-1.5 ml-6 rounded-lg bg-surface">
            <pre className="max-h-32 overflow-auto py-2 pr-10 pl-2.5 font-mono text-ui-sm whitespace-pre-wrap break-words text-foreground-subtle select-text">
              {detail}
            </pre>
            <AsyncButton
              type="button"
              variant="ghost"
              size="icon-sm"
              label={intl.formatMessage({ id: "common.copy" })}
              icon={<CopyIcon />}
              className="absolute top-1 right-1 rounded-md text-foreground-subtle"
              onClick={() => navigator.clipboard.writeText(detail)}
            />
          </div>
        </FoldContent>
      ) : null}
    </Fold>
  );
}
