import { XIcon } from "lucide-react";
import { useZCodeIntl } from "@/i18n/IntlProvider.js";
import type { StatusDrawerControl } from "./statusDrawer.js";
import { StatusNotice } from "./StatusNotice.js";
import {
  useRetryBannerController,
  type RetryBannerControllerProps,
} from "./useRetryBannerController.js";
import { StatusActionButton, statusMessageText } from "./viewPrimitives.js";

export interface NekRetryBannerViewProps extends RetryBannerControllerProps {
  drawer: StatusDrawerControl;
}

export function NekRetryBannerView({ drawer, ...props }: NekRetryBannerViewProps) {
  const { intl } = useZCodeIntl();
  const { view, actions } = useRetryBannerController(props);
  if (!view.visible || !view.message) return null;
  const message = statusMessageText(intl, view.message);
  const title =
    view.kind === "summarization"
      ? `${intl.formatMessage({ id: "nek.status.retry.summarizationPrefix" })}${message}`
      : message;
  const tone =
    view.phase === "failed" ? "error" : view.phase === "waiting" ? "waiting" : "progress";
  return (
    <StatusNotice
      view="retry-banner"
      tone={tone}
      title={title}
      summary={view.errorSummary}
      detail={view.errorDetail ? { kind: "retry", drawer } : undefined}
      actions={
        <>
          <StatusActionButton
            action={actions.cancelRetry}
            actionId="cancelRetry"
            label={intl.formatMessage({ id: "nek.status.retry.cancel" })}
            errorPlacement="tooltip"
          />
          <StatusActionButton
            action={actions.dismiss}
            actionId="dismiss"
            label={intl.formatMessage({ id: "nek.status.retry.dismiss" })}
            iconOnly
          >
            <XIcon aria-hidden="true" />
          </StatusActionButton>
        </>
      }
    />
  );
}
