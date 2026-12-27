import { X } from "lucide-react";
import { StateCallout } from "@/components/ui/state-callout.js";
import { useZCodeIntl } from "@/i18n/IntlProvider.js";
import {
  useCompactionController,
  type CompactionControllerProps,
} from "./useCompactionController.js";
import { StatusActionButton, statusMessageText } from "./viewPrimitives.js";

export type NekCompactionBannerViewProps = CompactionControllerProps;

export function NekCompactionBannerView(props: NekCompactionBannerViewProps) {
  const { intl } = useZCodeIntl();
  const { view, actions, onKeyDown } = useCompactionController(props);
  if (!view.visible) return null;
  const message = view.message ? statusMessageText(intl, view.message) : undefined;
  const cancelLabel = intl.formatMessage({ id: "nek.status.compaction.cancel" });
  const dismissLabel = intl.formatMessage({ id: "common.close" });
  const isFailed = view.phase === "failed";
  const title = message ?? view.error ?? intl.formatMessage({ id: "common.loading" });
  const description = [view.elapsed, view.notice ? statusMessageText(intl, view.notice) : null]
    .filter((part): part is string => Boolean(part))
    .join(" · ");
  return (
    <StateCallout
      data-status-view="compaction-banner"
      kind={isFailed ? "error" : "caution"}
      title={title}
      description={description || undefined}
      role={isFailed ? "alert" : "status"}
      onKeyDown={onKeyDown}
      actions={
        <>
          <StatusActionButton
            action={actions.cancelCompaction}
            actionId="cancelCompaction"
            label={cancelLabel}
            variant="ghost"
            size="sm"
          />
          <StatusActionButton
            action={actions.dismiss}
            actionId="dismiss"
            label={dismissLabel}
            variant="ghost"
            size="sm"
          >
            <X aria-hidden="true" className="size-4 shrink-0" />
          </StatusActionButton>
        </>
      }
    />
  );
}
