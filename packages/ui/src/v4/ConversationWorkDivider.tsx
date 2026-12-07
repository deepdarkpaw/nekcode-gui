import type { ReactNode } from "react";
import { useZCodeIntl } from "@/i18n/IntlProvider.js";

/** Identical geometry before and after the host publishes the actual turn. */
export function ConversationWorkDivider({ children }: { children: ReactNode }) {
  return (
    <div
      data-conversation-work-divider="true"
      className="flex w-full border-b border-[var(--color-border)]/50 pb-2 text-ui-base text-foreground-subtle"
    >
      {children}
    </div>
  );
}

/** Click feedback only. Elapsed time and the interactive history belong to the confirmed turn. */
export function LocalWorkingStatus() {
  const { intl } = useZCodeIntl();
  return (
    <div data-local-working="true" className="flex flex-col gap-5">
      <ConversationWorkDivider>
        <span role="status">{intl.formatMessage({ id: "chat.history.working" })}</span>
      </ConversationWorkDivider>
      <div aria-hidden="true" className="min-h-5" />
    </div>
  );
}
