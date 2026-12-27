import { X } from "lucide-react";
import { StateCallout } from "@/components/ui/state-callout.js";
import { useZCodeIntl } from "@/i18n/IntlProvider.js";
import {
  useRetryBannerController,
  type RetryBannerControllerProps,
} from "./useRetryBannerController.js";
import { StatusActionButton, statusMessageText } from "./viewPrimitives.js";

export type NekRetryBannerViewProps = RetryBannerControllerProps;

export function NekRetryBannerView(props: NekRetryBannerViewProps) {
  const { intl } = useZCodeIntl();
  const { view, actions, onKeyDown } = useRetryBannerController(props);
  if (!view.visible || !view.message) return null;
  const retryMessage = statusMessageText(intl, view.message);
  const message =
    view.kind === "summarization"
      ? `${intl.formatMessage({ id: "nek.status.retry.summarizationPrefix" })}${retryMessage}`
      : retryMessage;
  const cancelLabel = intl.formatMessage({ id: "nek.status.retry.cancel" });
  const dismissLabel = intl.formatMessage({ id: "nek.status.retry.dismiss" });
  const actionNodes =
    view.phase === "cancelling" ? undefined : (
      <>
        <StatusActionButton
          action={actions.cancelRetry}
          actionId="cancelRetry"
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
    );
  return (
    <StateCallout
      data-status-view="retry-banner"
      kind={view.phase === "failed" ? "error" : "caution"}
      title={message}
      role={view.phase === "failed" ? "alert" : "status"}
      onKeyDown={onKeyDown}
      details={
        view.errorDetail ? (
          <pre className="max-h-32 overflow-auto whitespace-pre-wrap break-words text-ui-sm text-foreground-subtle">
            {view.errorDetail}
          </pre>
        ) : undefined
      }
      detailsLabel={view.errorSummary}
      actions={actionNodes}
    />
  );
}
