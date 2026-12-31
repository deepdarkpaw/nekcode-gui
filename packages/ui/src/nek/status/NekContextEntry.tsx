import { cn } from "@/components/lib/utils.js";
import { useZCodeIntl } from "@/i18n/IntlProvider.js";
import type { ContextLevel } from "./format.js";
import type { StatusDrawerControl } from "./statusDrawer.js";
import { StatusMetricButton } from "./StatusMetricButton.js";
import { useCompactionController } from "./useCompactionController.js";
import { useUsageIndicatorController } from "./useUsageIndicatorController.js";
import {
  StatusActionButton,
  contextMeterClass,
  contextTextClass,
  renderStatusMessage,
  statusMessageText,
} from "./viewPrimitives.js";

/** 占用条：正常为中性色，接近上限才用警告色和危险色；压缩中改为中性色扫动，不沿用占用等级的颜色。 */
function ContextMeter({
  percent,
  level,
  compacting,
}: {
  percent: number;
  level: ContextLevel;
  compacting: boolean;
}) {
  return (
    <span
      aria-hidden="true"
      className="hidden h-1 w-12 shrink-0 overflow-hidden rounded-full bg-selected @sm/dock:block"
    >
      <span
        className={cn(
          "block h-full rounded-full",
          contextMeterClass(compacting ? "neutral" : level),
          compacting && "context-meter-compacting",
        )}
        style={{ width: compacting ? "50%" : `${Math.min(100, Math.max(0, percent))}%` }}
      />
    </span>
  );
}

interface NekContextEntryProps {
  /** 同一行还有提示要显示时，先收起名称与 tokens 明细，把宽度让给提示。 */
  condensed: boolean;
  drawer: StatusDrawerControl;
  sessionKey: string;
  compact: () => Promise<void>;
  abortCompaction: () => Promise<void>;
}

/**
 * 上下文占用与压缩。压缩进度原位替换读数，「压缩」原位换成「取消」：
 * 开始、进行、结束都在同一行里，托盘高度不变。失败由 `NekCompactionBannerView` 说明。
 */
export function NekContextEntry({
  condensed,
  drawer,
  sessionKey,
  compact,
  abortCompaction,
}: NekContextEntryProps) {
  const { intl } = useZCodeIntl();
  const { view: usage, actions } = useUsageIndicatorController({ sessionKey, onCompact: compact });
  const compaction = useCompactionController({ sessionKey, abortCompaction, compact });
  const compacting = compaction.view.phase === "running";
  const ready = usage.state === "ready";
  if (!ready && !compacting) return null;

  const contextLabel = intl.formatMessage({ id: "nek.status.dock.context" });
  const compactingReason = renderStatusMessage(intl, compaction.view.message);
  const automatic = compaction.view.reason === "threshold" || compaction.view.reason === "overflow";
  const compactingLabel = intl.formatMessage({
    id: automatic ? "nek.status.usage.compactingAuto" : "nek.status.usage.compacting",
  });
  const context = ready ? usage.context : undefined;
  const summary = !context
    ? ""
    : context.percent === null
      ? intl.formatMessage({ id: context.labelId })
      : statusMessageText(intl, context.summary);
  const hint = compacting
    ? automatic
      ? compactingReason
      : undefined
    : context?.percent === null
      ? intl.formatMessage({ id: context.hintId })
      : undefined;
  const collapsible = condensed ? "@xl/dock:hidden @4xl/dock:inline" : undefined;
  const showMeter = compacting || (context !== undefined && context.percent !== null);

  const reading = (
    <>
      <span className={cn("shrink-0", collapsible, compacting && "hidden @sm/dock:inline")}>
        {contextLabel}
      </span>
      {showMeter ? (
        <ContextMeter
          percent={context?.percent ?? 0}
          level={ready ? usage.level : "neutral"}
          compacting={compacting}
        />
      ) : null}
      {/* 读数与进度占同样的最小宽度：切换状态、秒数进位时，左边的名称和占用条不会跟着挪动。 */}
      <span className={cn("flex min-w-0 gap-1.5", showMeter && !condensed && "@lg/dock:min-w-28")}>
        {compacting ? (
          <>
            <span className="truncate text-foreground">{compactingLabel}</span>
            {compaction.view.elapsed ? <span>{compaction.view.elapsed}</span> : null}
          </>
        ) : context && context.percent !== null ? (
          <>
            <span className={contextTextClass(ready ? usage.level : "neutral")}>
              {context.percent}%
            </span>
            <span className={cn("hidden", condensed ? "@4xl/dock:inline" : "@lg/dock:inline")}>
              {context.tokens} / {context.window}
            </span>
          </>
        ) : (
          <span className="truncate">{summary}</span>
        )}
      </span>
    </>
  );

  return (
    <div className="ml-auto flex min-w-0 items-center">
      {ready ? (
        <StatusMetricButton
          drawer={drawer}
          kind="usage"
          label={
            compacting
              ? `${contextLabel} ${compactingLabel}`
              : intl.formatMessage({ id: "nek.status.dock.usage" }, { summary })
          }
          hint={hint}
        >
          {reading}
        </StatusMetricButton>
      ) : (
        <span className="flex min-w-0 items-center gap-1.5 px-2 text-ui-sm tabular-nums text-foreground-subtle">
          {reading}
        </span>
      )}
      {/* 两个按钮必须各有 key：「压缩」的 Promise 要等整次压缩结束，实例被复用的话，
          它的等待状态会带到「取消」上，整个过程都点不了取消。 */}
      {compacting ? (
        <StatusActionButton
          key="cancel"
          action={{ ...compaction.actions.cancelCompaction, visible: true }}
          actionId="cancelCompaction"
          label={intl.formatMessage({ id: "common.cancel" })}
          ariaLabel={intl.formatMessage({ id: "nek.status.compaction.cancel" })}
          errorPlacement="tooltip"
          ignoreDoubleClick
        />
      ) : compaction.view.phase === "failed" ? null : (
        <StatusActionButton
          key="compact"
          action={actions.compact}
          actionId="compact"
          label={intl.formatMessage({ id: "nek.status.usage.compactShort" })}
          ariaLabel={intl.formatMessage({ id: "nek.status.usage.compact" })}
          errorPlacement="external"
        />
      )}
      <span role="status" className="sr-only">
        {compacting ? compactingReason : null}
      </span>
    </div>
  );
}
