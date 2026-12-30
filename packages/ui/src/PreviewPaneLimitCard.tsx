import { FileWarningIcon, CopyIcon, ExternalLinkIcon } from "lucide-react";
import { Button } from "@/components/ui/button.js";
import { cn } from "@/components/lib/utils.js";
import { formatBytes } from "@/lib/displayFormat.js";
import { overflowTitle } from "@/lib/visibleText.js";

interface PreviewPaneLimitCardProps {
  fileName: string;
  totalBytes: number;
  reason: string;
  copyPathLabel: string;
  openExternalLabel?: string;
  onCopyPath?: () => void;
  onOpenExternal?: () => void;
  className?: string;
}

/** Neutral, actionable state for previews that intentionally stop at a bounded limit. */
export function PreviewPaneLimitCard({
  fileName,
  totalBytes,
  reason,
  copyPathLabel,
  openExternalLabel,
  onCopyPath,
  onOpenExternal,
  className,
}: PreviewPaneLimitCardProps) {
  return (
    <div
      className={cn(
        "m-4 flex max-w-xl flex-col gap-3 rounded-xl border border-border bg-card p-4 text-foreground",
        className,
      )}
      role="status"
    >
      <div className="flex min-w-0 items-start gap-3">
        <FileWarningIcon
          aria-hidden="true"
          className="mt-0.5 size-5 shrink-0 text-foreground-subtle"
        />
        <div className="min-w-0 flex-1">
          <p className="truncate text-ui-base font-medium" {...overflowTitle(fileName)}>
            {fileName}
          </p>
          <p className="mt-1 text-ui-sm text-foreground-subtle">{reason}</p>
          <p className="mt-1 text-ui-sm tabular-nums text-foreground-subtlest">
            {formatBytes(totalBytes)}
          </p>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {onCopyPath ? (
          <Button type="button" size="sm" variant="outline" onClick={onCopyPath}>
            <CopyIcon className="size-3.5" aria-hidden="true" />
            {copyPathLabel}
          </Button>
        ) : null}
        {onOpenExternal && openExternalLabel ? (
          <Button type="button" size="sm" variant="ghost" onClick={onOpenExternal}>
            <ExternalLinkIcon className="size-3.5" aria-hidden="true" />
            {openExternalLabel}
          </Button>
        ) : null}
      </div>
    </div>
  );
}
