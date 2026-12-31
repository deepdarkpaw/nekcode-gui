import { createContext, useContext, type ReactNode } from "react";
import { SquareIcon } from "lucide-react";
import { AsyncButton } from "@/components/ui/async-button.js";
import { useZCodeIntl } from "@/i18n/IntlProvider.js";
import type { TaskChatToolCallTreeNode } from "@/lib/toolCallTree.js";

/**
 * 只停止一次工具调用，回合带着它的结果继续。
 *
 * 由 SessionPane 提供；只读会话或执行端 nek 不支持时缺省，按钮随之不出现。
 * 用 context 而不是逐层传参：命令可能嵌在分组里，中间几层都不关心这个动作。
 */
type StopToolCall = (toolCallId: string) => Promise<void>;

const StopToolCallContext = createContext<StopToolCall | undefined>(undefined);
export const StopToolCallProvider = StopToolCallContext.Provider;

const STOP_ICON = <SquareIcon className="fill-current" aria-hidden="true" />;

/** 摘要行末尾留一个动作位；没有动作时不占宽度，命令结束也不会改变行高。 */
export function CommandSummaryRow({
  action,
  children,
}: {
  action: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="flex w-full min-w-0 items-start gap-2">
      <div className="min-w-0 flex-1">{children}</div>
      {action}
    </div>
  );
}

/** `inline`：收起的摘要行末尾，只有图标；默认：展开的命令框右下角。 */
export function StopCommandButton({
  toolCall,
  inline = false,
}: {
  toolCall: TaskChatToolCallTreeNode["toolCall"];
  inline?: boolean;
}) {
  const { intl } = useZCodeIntl();
  const stop = useContext(StopToolCallContext);
  // 参数还在流式生成（pending）时命令尚未启动，没有可停止的进程。
  if (!stop || toolCall.status !== "in_progress") return null;
  const label = intl.formatMessage({ id: "chat.toolCall.execute.stop" });
  return (
    <AsyncButton
      type="button"
      variant={inline ? "ghost" : "outline"}
      size={inline ? "icon-xs" : "sm"}
      icon={STOP_ICON}
      label={label}
      successFeedback="none"
      data-testid={`tool-call-stop-${toolCall.toolId}`}
      onClick={() => stop(toolCall.toolId)}
    >
      {inline ? null : intl.formatMessage({ id: "chat.toolCall.execute.stop.short" })}
    </AsyncButton>
  );
}
