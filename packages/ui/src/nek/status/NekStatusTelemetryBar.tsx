import { BotIcon, ListChecksIcon, ListIcon, type LucideIcon } from "lucide-react";
import { cn } from "@/components/lib/utils.js";
import { useZCodeIntl } from "@/i18n/IntlProvider.js";
import type { NekStatusActions } from "@/nek/statusFeed/statusActions.js";
import { NekCompactionBannerView } from "./NekCompactionBannerView.js";
import { NekContextEntry } from "./NekContextEntry.js";
import { NekRetryBannerView } from "./NekRetryBannerView.js";
import type { StatusDrawerControl, StatusDrawerKind } from "./statusDrawer.js";
import { StatusMetricButton } from "./StatusMetricButton.js";
import { compactionFailure, isCompacting } from "./useCompactionController.js";
import type { NekSessionStatus } from "./types.js";

export function countSubagents(status: NekSessionStatus): number {
  const knownIds = new Set(status.subagents.order);
  const historicalCount = (status.historyChildren?.items ?? []).filter(
    (item) => !knownIds.has(item.id),
  ).length;
  return status.subagents.order.length + historicalCount;
}

function todoCounts(status: NekSessionStatus): { completed: number; total: number } {
  return {
    completed: status.todos.filter((todo) => todo.status === "completed").length,
    total: status.todos.filter((todo) => todo.status !== "cancelled").length,
  };
}

/** 同一行还要放什么：平时没有；`notice` 是重试或失败提示，`progress` 是压缩进度。 */
type MetricCompany = "none" | "notice" | "progress" | "both";

/**
 * 宽度不够时名称先让位，只留图标和数字，全称由悬停提示补全。
 * 提示在窄栏里另起一行，指标不必再缩；压缩进度始终留在这一行，窄栏正是要缩的时候。
 */
const METRIC_CLASS: Record<MetricCompany, { icon: string; label: string; count: string }> = {
  none: { icon: "hidden @sm/dock:block", label: "", count: "hidden" },
  notice: {
    icon: "hidden @sm/dock:block",
    label: "@xl/dock:hidden @4xl/dock:inline",
    count: "hidden @xl/dock:inline @4xl/dock:hidden",
  },
  progress: { icon: "", label: "hidden @lg/dock:inline", count: "@lg/dock:hidden" },
  both: { icon: "", label: "hidden @4xl/dock:inline", count: "@4xl/dock:hidden" },
};

function metricCompany(hasNotice: boolean, compacting: boolean): MetricCompany {
  if (hasNotice) return compacting ? "both" : "notice";
  return compacting ? "progress" : "none";
}

function CountMetric({
  company,
  count,
  drawer,
  icon: Icon,
  kind,
  label,
}: {
  company: MetricCompany;
  count: string;
  drawer: StatusDrawerControl;
  icon: LucideIcon;
  kind: StatusDrawerKind;
  label: string;
}) {
  const classes = METRIC_CLASS[company];
  return (
    <StatusMetricButton drawer={drawer} kind={kind} label={label}>
      <Icon aria-hidden="true" className={cn("size-3.5 shrink-0", classes.icon)} />
      <span className={cn("min-w-0 truncate", classes.label)}>{label}</span>
      <span className={classes.count}>{count}</span>
    </StatusMetricButton>
  );
}

interface NekStatusTelemetryBarProps {
  drawer: StatusDrawerControl;
  sessionKey: string;
  status: NekSessionStatus;
  statusActions: NekStatusActions;
}

/** 托盘的常驻条：指标、瞬态提示、上下文占用与压缩都在这一行里。 */
export function NekStatusTelemetryBar({
  drawer,
  sessionKey,
  status,
  statusActions,
}: NekStatusTelemetryBarProps) {
  const { intl } = useZCodeIntl();
  const { completed, total } = todoCounts(status);
  const queueCount = status.queue.steering.length + status.queue.followUp.length;
  const subagentCount = countSubagents(status);
  const hasNotice = status.retry !== null || compactionFailure(status) !== undefined;
  const company = metricCompany(hasNotice, isCompacting(status));

  return (
    <section
      data-status-view="telemetry-bar"
      role="group"
      aria-label={intl.formatMessage({ id: "nek.status.dock.label" })}
      className="flex min-h-8 min-w-0 flex-wrap items-center gap-0.5 px-1.5 py-1 @xl/dock:flex-nowrap"
    >
      {status.todos.length > 0 ? (
        <CountMetric
          company={company}
          count={`${completed}/${total}`}
          drawer={drawer}
          icon={ListChecksIcon}
          kind="todo"
          label={intl.formatMessage({ id: "nek.status.dock.todo" }, { completed, total })}
        />
      ) : null}
      {subagentCount > 0 ? (
        <CountMetric
          company={company}
          count={String(subagentCount)}
          drawer={drawer}
          icon={BotIcon}
          kind="subagent"
          label={intl.formatMessage({ id: "nek.status.dock.subagents" }, { count: subagentCount })}
        />
      ) : null}
      {queueCount > 0 ? (
        <CountMetric
          company={company}
          count={String(queueCount)}
          drawer={drawer}
          icon={ListIcon}
          kind="queue"
          label={intl.formatMessage({ id: "nek.status.dock.queue" }, { count: queueCount })}
        />
      ) : null}
      <NekRetryBannerView
        drawer={drawer}
        sessionKey={sessionKey}
        abortRetry={statusActions.abortRetry}
        abort={statusActions.abort}
      />
      <NekCompactionBannerView
        drawer={drawer}
        sessionKey={sessionKey}
        abortCompaction={statusActions.abortCompaction}
        compact={statusActions.compact}
      />
      <NekContextEntry
        condensed={hasNotice}
        drawer={drawer}
        sessionKey={sessionKey}
        compact={statusActions.compact}
        abortCompaction={statusActions.abortCompaction}
      />
    </section>
  );
}
