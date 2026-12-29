import { memo } from "react";
import { Button } from "@/components/ui/button.js";
import { StateCallout } from "@/components/ui/state-callout.js";
import { useZCodeIntl } from "@/i18n/IntlProvider.js";
import type { PendingCommandEntry } from "@/v4/pendingCommandRegistry.js";

interface PendingCommandRecoveryBannerProps {
  entry: PendingCommandEntry;
  onResend?: () => void;
  onDismiss: () => void;
}

/** 明确被 restart 丢弃的 startNow 输入只提供显式用户决策，组件本身不自动重放。 */
export const PendingCommandRecoveryBanner = memo(function PendingCommandRecoveryBanner({
  entry,
  onResend,
  onDismiss,
}: PendingCommandRecoveryBannerProps) {
  const { intl } = useZCodeIntl();
  const hasReplayPayload = entry.replay.kind === "input";
  return (
    <StateCallout
      kind="caution"
      className="mb-3"
      title={intl.formatMessage({ id: "chat.pendingCommand.discarded" })}
      actions={
        <>
          <Button type="button" variant="ghost" size="sm" onClick={onDismiss}>
            {intl.formatMessage({ id: "chat.pendingCommand.dismiss" })}
          </Button>
          {hasReplayPayload && onResend ? (
            <Button type="button" variant="outline" size="sm" onClick={onResend}>
              {intl.formatMessage({ id: "chat.pendingCommand.resend" })}
            </Button>
          ) : null}
        </>
      }
    />
  );
});
