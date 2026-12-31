import {
  ArrowRightIcon,
  CheckCircle2Icon,
  CircleIcon,
  ExternalLinkIcon,
  XIcon,
} from "lucide-react";
import { cn } from "@/components/lib/utils.js";
import { useZCodeIntl } from "@/i18n/IntlProvider.js";
import { useTodoPanelController, type TodoPanelControllerProps } from "./useTodoPanelController.js";
import { StatusActionButton, statusMessageText } from "./viewPrimitives.js";
import { overflowTitle } from "@/lib/visibleText.js";

export type NekTodoPanelViewProps = TodoPanelControllerProps;

type TodoStatus = "pending" | "in_progress" | "completed" | "cancelled";

/**
 * 14px 状态图标：与 ZCodium `PlanStatusIcon` / todo 工具卡保持同一尺寸与配色。
 * 不带 `size-*` 时 Lucide 会退回 24px 默认尺寸，比行内文字大一圈。
 */
function todoStatusIcon(status: TodoStatus) {
  const className = "mt-0.5 size-3.5 shrink-0";
  switch (status) {
    case "pending":
      return (
        <CircleIcon aria-hidden="true" className={cn(className, "text-foreground-subtlest")} />
      );
    case "in_progress":
      return <ArrowRightIcon aria-hidden="true" className={cn(className, "text-foreground")} />;
    case "completed":
      return <CheckCircle2Icon aria-hidden="true" className={cn(className, "text-success")} />;
    case "cancelled":
      return <XIcon aria-hidden="true" className={cn(className, "text-foreground-subtlest")} />;
  }
}

function todoTextClass(status: TodoStatus): string {
  switch (status) {
    case "completed":
      return "text-foreground-subtlest line-through";
    case "cancelled":
      return "text-foreground-subtlest";
    default:
      return "text-foreground";
  }
}

export function NekTodoPanelView(props: NekTodoPanelViewProps) {
  const { intl } = useZCodeIntl();
  const { view, actions, jump, onKeyDown } = useTodoPanelController(props);
  if (!view.visible) return null;
  const summary = statusMessageText(intl, view.summary);
  const openPlanLabel = intl.formatMessage({ id: "nek.status.todo.openPlan" });
  return (
    <section data-status-view="todo-panel" onKeyDown={onKeyDown}>
      <div className="flex min-h-6 items-center gap-2 pl-1.5">
        <h3 className="min-w-0 flex-1 truncate text-ui-sm tabular-nums text-foreground-subtle">
          {summary}
        </h3>
        <StatusActionButton action={actions.openPlan} actionId="openPlan" label={openPlanLabel}>
          <ExternalLinkIcon aria-hidden="true" />
        </StatusActionButton>
      </div>
      <ul className="mt-0.5">
        {view.items.map((item) => {
          const changed = view.recentlyChanged.includes(item.id);
          const content = (
            <>
              {todoStatusIcon(item.status)}
              <span
                {...overflowTitle(item.content)}
                className={cn(
                  "line-clamp-2 min-w-0 flex-1 break-words text-left text-ui-base leading-5",
                  todoTextClass(item.status),
                )}
              >
                {item.content}
              </span>
              {/* 图标形状与删除线已区分状态，文字只留给读屏，避免每行重复一列标签。 */}
              <span className="sr-only">{intl.formatMessage({ id: item.statusId })}</span>
            </>
          );
          const rowClass = cn(
            "flex min-w-0 items-start gap-2 rounded-md px-1.5 py-1 text-ui-base transition-colors",
            item.jumpable ? "hover:bg-hover" : null,
            changed ? "bg-selected/40" : null,
          );
          return (
            <li key={item.id} data-todo-status={item.status} className={rowClass}>
              {item.jumpable ? (
                <button
                  type="button"
                  className="flex min-w-0 flex-1 items-start gap-2 rounded-sm text-left outline-none focus-visible:ring-2 focus-visible:ring-input-border-focused/30"
                  onClick={() => jump(item.id)}
                >
                  {content}
                </button>
              ) : (
                <div className="flex min-w-0 flex-1 items-start gap-2">{content}</div>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
