import { XIcon } from "lucide-react";
import { useZCodeIntl } from "@/i18n/IntlProvider.js";
import { StatusNotice } from "./StatusNotice.js";
import {
  useCompactionController,
  type CompactionControllerProps,
} from "./useCompactionController.js";
import { StatusActionButton, renderStatusMessage } from "./viewPrimitives.js";

export type NekCompactionBannerViewProps = CompactionControllerProps;

export function NekCompactionBannerView(props: NekCompactionBannerViewProps) {
  const { intl } = useZCodeIntl();
  const { view, actions } = useCompactionController(props);
  if (!view.visible) return null;
  const failed = view.phase === "failed";
  return (
    <StatusNotice
      view="compaction-banner"
      tone={failed ? "error" : "progress"}
      title={
        renderStatusMessage(intl, view.message) ??
        intl.formatMessage({ id: "chat.contextCompaction.failed" })
      }
      elapsed={view.elapsed}
      summary={view.errorSummary}
      detail={view.error}
      actionError={actions.cancelCompaction.error}
      actions={
        <>
          <StatusActionButton
            action={actions.cancelCompaction}
            actionId="cancelCompaction"
            label={intl.formatMessage({ id: "common.cancel" })}
            ariaLabel={intl.formatMessage({ id: "nek.status.compaction.cancel" })}
            errorPlacement="external"
          />
          <StatusActionButton
            action={actions.retry}
            actionId="retryCompaction"
            label={intl.formatMessage({ id: "chat.contextCompaction.retry" })}
          />
          <StatusActionButton
            action={actions.dismiss}
            actionId="dismiss"
            label={intl.formatMessage({ id: "common.close" })}
            iconOnly
          >
            <XIcon aria-hidden="true" />
          </StatusActionButton>
        </>
      }
    />
  );
}
