import type { ReactNode } from "react";
import { BotIcon, GaugeIcon, ListChecksIcon, ListIcon } from "lucide-react";
import { Button } from "@/components/ui/button.js";
import { useZCodeIntl } from "@/i18n/IntlProvider.js";
import { useUsageIndicatorController } from "./useUsageIndicatorController.js";
import { statusMessageText, StatusActionButton } from "./viewPrimitives.js";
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

interface StatusMetricButtonProps {
  active: boolean;
  drawerId: string;
  icon: ReactNode;
  kind: StatusDrawerKind;
  label: string;
  onClick: (kind: StatusDrawerKind) => void;
  setRef: (element: HTMLButtonElement | null) => void;
}

function StatusMetricButton({
  active,
  drawerId,
  icon,
  kind,
  label,
  onClick,
  setRef,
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
      className="min-w-0 max-w-full shrink rounded-md px-2 text-ui-sm text-foreground"
      onClick={() => onClick(kind)}
    >
      {icon}
      <span className="min-w-0 truncate">{label}</span>
    </Button>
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
  const contextSummary =
    view.context.percent === null
      ? intl.formatMessage({ id: view.context.hintId })
      : statusMessageText(intl, view.context.summary);
  const label = intl.formatMessage({ id: "nek.status.dock.usage" }, { summary: contextSummary });
  const compactLabel = intl.formatMessage({ id: "nek.status.usage.compact" });
  return (
    <>
      <StatusMetricButton
        active={active}
        drawerId={drawerId}
        icon={<GaugeIcon aria-hidden="true" className="size-3.5 shrink-0" />}
        kind="usage"
        label={label}
        onClick={onToggleDrawer}
        setRef={setRef}
      />
      <StatusActionButton
        action={actions.compact}
        actionId="compact"
        label={compactLabel}
        variant="ghost"
        size="xs"
        className="shrink-0"
      />
    </>
  );
}

export interface NekStatusTelemetryBarProps {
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
      className="flex min-w-0 flex-wrap items-center gap-1 rounded-xl border border-card-border bg-surface px-2 py-1.5"
    >
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1">
        {status.todos.length > 0 ? (
          <StatusMetricButton
            active={activeDrawer === "todo"}
            drawerId={drawerId}
            icon={<ListChecksIcon aria-hidden="true" className="size-3.5 shrink-0" />}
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
            icon={<BotIcon aria-hidden="true" className="size-3.5 shrink-0" />}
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
            icon={<ListIcon aria-hidden="true" className="size-3.5 shrink-0" />}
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
      </div>
    </section>
  );
}
