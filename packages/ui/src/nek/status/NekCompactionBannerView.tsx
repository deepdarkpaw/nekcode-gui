import { XIcon } from "lucide-react";
import { useZCodeIntl } from "@/i18n/IntlProvider.js";
import type { StatusDrawerControl } from "./statusDrawer.js";
import { StatusNotice } from "./StatusNotice.js";
import {
  useCompactionController,
  type CompactionControllerProps,
} from "./useCompactionController.js";
import { StatusActionButton } from "./viewPrimitives.js";

export interface NekCompactionBannerViewProps extends CompactionControllerProps {
  drawer: StatusDrawerControl;
}

/** 压缩失败的说明与重试。进行中的压缩在 `NekContextEntry` 里原位显示，不另占位置。 */
export function NekCompactionBannerView({ drawer, ...props }: NekCompactionBannerViewProps) {
  const { intl } = useZCodeIntl();
  const { view, actions } = useCompactionController(props);
  if (view.phase !== "failed") return null;
  return (
    <StatusNotice
      view="compaction-banner"
      tone="error"
      title={intl.formatMessage({ id: "chat.contextCompaction.failed" })}
      summary={view.errorSummary}
      detail={{ kind: "compaction", drawer }}
      actions={
        <>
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
