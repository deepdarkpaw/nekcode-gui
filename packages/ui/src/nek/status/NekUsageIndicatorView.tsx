import { useZCodeIntl } from "@/i18n/IntlProvider.js";
import {
  useUsageIndicatorController,
  type UsageIndicatorControllerProps,
} from "./useUsageIndicatorController.js";
import { statusMessageText } from "./viewPrimitives.js";

export type NekUsageIndicatorViewProps = UsageIndicatorControllerProps;

/** 用量详情：平铺在状态托盘里。占用摘要与压缩入口在下方常驻条，这里只列累计用量。 */
export function NekUsageIndicatorView(props: NekUsageIndicatorViewProps) {
  const { intl } = useZCodeIntl();
  const { view } = useUsageIndicatorController(props);
  if (view.state !== "ready") return null;
  const contextSummary =
    view.context.percent === null
      ? intl.formatMessage({ id: view.context.hintId })
      : statusMessageText(intl, view.context.summary);
  const rows = [
    { id: "nek.status.usage.input", value: view.tokens.input },
    { id: "nek.status.usage.output", value: view.tokens.output },
    { id: "nek.status.usage.cacheRead", value: view.tokens.cacheRead },
    { id: "nek.status.usage.cacheWrite", value: view.tokens.cacheWrite },
    { id: "nek.status.usage.total", value: view.tokens.total },
    { id: "nek.status.usage.cost", value: view.tokens.cost },
  ];
  // Every message_end marks usage stale until getNekSessionStats answers (~one frame later).
  // Dimming at once made the numbers blink on each send, so dim only once they have stayed
  // stale past the 1 s refresh throttle (e.g. a failed refresh), and brighten back at once.
  return (
    <section
      data-status-view="usage-indicator"
      data-stale={view.stale ? "true" : "false"}
      className={`px-1.5 transition-opacity ${view.stale ? "opacity-70 delay-2000" : ""}`}
    >
      <div className="flex min-h-6 items-center justify-between gap-2 text-ui-sm text-foreground-subtle">
        <h3>{intl.formatMessage({ id: "nek.status.usage.totals" })}</h3>
        {/* 宽度足够时常驻条已经写出 tokens / 窗口，这里不重复。 */}
        <p className="tabular-nums @lg/dock:hidden">{contextSummary}</p>
      </div>
      <dl className="mt-0.5 mb-1 grid grid-cols-2 gap-x-6 gap-y-1 text-ui-sm @md/dock:grid-cols-3">
        {rows.map((row) => (
          <div key={row.id} className="flex min-w-0 items-baseline justify-between gap-2">
            <dt className="truncate text-foreground-subtle">
              {intl.formatMessage({ id: row.id })}
            </dt>
            <dd className="shrink-0 tabular-nums text-foreground">{row.value}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
