import { Terminal } from "lucide-react";

/** 首屏消息尚未就绪时的状态标记；位置由 timeline 的可用阅读区域决定。 */
export function SessionHistoryLoading({ label }: { label: string }) {
  return (
    <div role="status" className="flex flex-col items-center gap-3 text-center">
      <span aria-hidden="true" className="relative grid size-10 place-items-center">
        <span className="absolute inset-0 rounded-full border-2 border-brand/15 border-t-brand motion-safe:animate-[spin_1.4s_linear_infinite]" />
        <Terminal className="size-4 text-foreground-subtle" />
      </span>
      <span className="text-ui-caption text-foreground-subtle">{label}</span>
    </div>
  );
}
