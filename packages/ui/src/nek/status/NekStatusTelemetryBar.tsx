import type { ReactNode } from "react";
import { BotIcon, ListChecksIcon, ListIcon } from "lucide-react";
import { cn } from "@/components/lib/utils.js";
import { ActionTooltip } from "@/components/ui/action-tooltip.js";
import { Button } from "@/components/ui/button.js";
import { useZCodeIntl } from "@/i18n/IntlProvider.js";
import type { ContextLevel } from "./format.js";
import { useUsageIndicatorController } from "./useUsageIndicatorController.js";
import {
  contextMeterClass,
  contextTextClass,
  renderStatusMessage,
  statusMessageText,
} from "./viewPrimitives.js";
import type { NekSessionStatus } from "./types.js";

export type StatusDrawerKind = "todo" | "subagent" | "queue" | "usage";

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

/** 窄栏先让出图标，保证几项指标仍在同一行。 */
const METRIC_ICON_CLASS = "hidden size-3.5 shrink-0 @sm/dock:block";

interface StatusMetricButtonProps {
  active: boolean;
  drawerId: string;
  icon?: ReactNode;
  kind: StatusDrawerKind;
  /** 完整文案：可访问名称与悬停提示；未传 children 时也是可见文字。 */
  label: string;
  onClick: (kind: StatusDrawerKind) => void;
  setRef: (element: HTMLButtonElement | null) => void;
  children?: ReactNode;
}

function StatusMetricButton({
  active,
  drawerId,
  icon,
  kind,
  label,
  onClick,
  setRef,
  children,
}: StatusMetricButtonProps) {
  return (
    <Button
      ref={setRef}
      type="button"
      variant="ghost"
      size="sm"
      data-status-metric={kind}
      aria-controls={drawerId}
      aria-expanded={active}
      aria-label={label}
      title={label}
      className="max-w-full min-w-0 shrink gap-1.5 rounded-md px-2 text-ui-sm tabular-nums text-foreground-subtle"
      onClick={() => onClick(kind)}
    >
      {icon}
      {children ?? <span className="min-w-0 truncate">{label}</span>}
    </Button>
  );
}

/** 上下文占用条：正常为中性色，接近上限才用警告色和危险色。 */
function ContextMeter({ percent, level }: { percent: number; level: ContextLevel }) {
  return (
    <span
      aria-hidden="true"
      className="hidden h-1 w-12 shrink-0 overflow-hidden rounded-full bg-selected @sm/dock:block"
    >
      <span
        className={cn("block h-full rounded-full", contextMeterClass(level))}
        style={{ width: `${Math.min(100, Math.max(0, percent))}%` }}
      />
    </span>
  );
}

interface NekUsageCompactEntryProps {
  active: boolean;
  drawerId: string;
  onCompact: () => Promise<void>;
  onToggleDrawer: (kind: StatusDrawerKind) => void;
  sessionKey: string;
  setRef: (element: HTMLButtonElement | null) => void;
}

function NekUsageCompactEntry({
  active,
  drawerId,
  onCompact,
  onToggleDrawer,
  sessionKey,
  setRef,
}: NekUsageCompactEntryProps) {
  const { intl } = useZCodeIntl();
  const { view, actions } = useUsageIndicatorController({ sessionKey, onCompact });
  if (view.state !== "ready") return null;
  const { context, level } = view;
  const contextSummary =
    context.percent === null
      ? intl.formatMessage({ id: context.hintId })
      : statusMessageText(intl, context.summary);
  const label = intl.formatMessage({ id: "nek.status.dock.usage" }, { summary: contextSummary });
  const compact = actions.compact;
  return (
    <div className="ml-auto flex min-w-0 items-center">
      <StatusMetricButton
        active={active}
        drawerId={drawerId}
        kind="usage"
        label={label}
        onClick={onToggleDrawer}
        setRef={setRef}
      >
        {context.percent === null ? undefined : (
          <>
            <span className="truncate">
              {intl.formatMessage({ id: "nek.status.dock.context" })}
            </span>
            <ContextMeter percent={context.percent} level={level} />
            <span className={contextTextClass(level)}>{context.percent}%</span>
            <span className="hidden @lg/dock:inline">
              {context.tokens} / {context.window}
            </span>
          </>
        )}
      </StatusMetricButton>
      {/* 进度与失败由上方的压缩状态行显示，这里只负责发起，不再叠加 spinner 和错误文字。 */}
      <ActionTooltip
        disabled={!compact.enabled}
        disabledReason={renderStatusMessage(intl, compact.disabledReason)}
      >
        <Button
          type="button"
          variant="ghost"
          size="sm"
          data-status-action="compact"
          aria-label={intl.formatMessage({ id: "nek.status.usage.compact" })}
          disabled={!compact.enabled}
          className="rounded-md text-ui-sm"
          onClick={() => void compact.run()}
        >
          {intl.formatMessage({ id: "nek.status.usage.compactShort" })}
        </Button>
      </ActionTooltip>
    </div>
  );
}

interface NekStatusTelemetryBarProps {
  activeDrawer: StatusDrawerKind | null;
  drawerId: string;
  onToggleDrawer: (kind: StatusDrawerKind) => void;
  registerTrigger: (kind: StatusDrawerKind, element: HTMLButtonElement | null) => void;
  sessionKey: string;
  status: NekSessionStatus;
  compact: () => Promise<void>;
}

export function NekStatusTelemetryBar({
  activeDrawer,
  drawerId,
  onToggleDrawer,
  registerTrigger,
  sessionKey,
  status,
  compact,
}: NekStatusTelemetryBarProps) {
  const { intl } = useZCodeIntl();
  const { completed, total } = todoCounts(status);
  const queueCount = status.queue.steering.length + status.queue.followUp.length;
  const subagentCount = countSubagents(status);
  const todoLabel = intl.formatMessage({ id: "nek.status.dock.todo" }, { completed, total });
  const subagentLabel = intl.formatMessage(
    { id: "nek.status.dock.subagents" },
    { count: subagentCount },
  );
  const queueLabel = intl.formatMessage({ id: "nek.status.dock.queue" }, { count: queueCount });

  return (
    <section
      data-status-view="telemetry-bar"
      role="toolbar"
      aria-label={intl.formatMessage({ id: "nek.status.dock.label" })}
      className="flex min-h-8 min-w-0 flex-wrap items-center gap-0.5 px-1.5 py-1"
    >
      {status.todos.length > 0 ? (
        <StatusMetricButton
          active={activeDrawer === "todo"}
          drawerId={drawerId}
          icon={<ListChecksIcon aria-hidden="true" className={METRIC_ICON_CLASS} />}
          kind="todo"
          label={todoLabel}
          onClick={onToggleDrawer}
          setRef={(element) => registerTrigger("todo", element)}
        />
      ) : null}
      {subagentCount > 0 ? (
        <StatusMetricButton
          active={activeDrawer === "subagent"}
          drawerId={drawerId}
          icon={<BotIcon aria-hidden="true" className={METRIC_ICON_CLASS} />}
          kind="subagent"
          label={subagentLabel}
          onClick={onToggleDrawer}
          setRef={(element) => registerTrigger("subagent", element)}
        />
      ) : null}
      {queueCount > 0 ? (
        <StatusMetricButton
          active={activeDrawer === "queue"}
          drawerId={drawerId}
          icon={<ListIcon aria-hidden="true" className={METRIC_ICON_CLASS} />}
          kind="queue"
          label={queueLabel}
          onClick={onToggleDrawer}
          setRef={(element) => registerTrigger("queue", element)}
        />
      ) : null}
      {status.stats ? (
        <NekUsageCompactEntry
          sessionKey={sessionKey}
          onCompact={compact}
          active={activeDrawer === "usage"}
          drawerId={drawerId}
          onToggleDrawer={onToggleDrawer}
          setRef={(element) => registerTrigger("usage", element)}
        />
      ) : null}
    </section>
  );
}
