import type { TimelineMarkerPayload } from "@zcode/shared/zcode-protocol-v4";
import { StateCallout } from "@/components/ui/state-callout.js";
import { useZCodeIntl } from "@/i18n/IntlProvider.js";

export function ConversationModelError({
  marker,
}: {
  marker: Extract<TimelineMarkerPayload, { type: "modelError" }>;
}) {
  const { intl } = useZCodeIntl();
  const model = [marker.provider, marker.model].filter(Boolean).join("/");
  const status =
    marker.statusCode === undefined
      ? intl.formatMessage({ id: "nek.conversation.modelError.status" })
      : `${marker.statusCode}${marker.statusText ? ` ${marker.statusText}` : ""}`;
  const guidance =
    marker.statusCode === 404
      ? intl.formatMessage({ id: "nek.conversation.modelError.notFoundGuidance" })
      : null;

  const title = intl.formatMessage({ id: "nek.conversation.modelError.title" });
  const apiLabel = marker.api
    ? intl.formatMessage({ id: "nek.conversation.modelError.api" }, { api: marker.api })
    : undefined;
  return (
    <StateCallout
      data-model-error="true"
      data-status-code={marker.statusCode}
      kind="error"
      role="alert"
      title={
        <div className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-0.5">
          <span>{title}</span>
          {model ? <span className="min-w-0 truncate font-mono text-ui-sm">{model}</span> : null}
        </div>
      }
      description={
        <div className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-1">
          <span className="text-ui-sm">{status}</span>
          {apiLabel ? <span>{apiLabel}</span> : null}
          {guidance ? <span>{guidance}</span> : null}
        </div>
      }
      detailsLabel={
        <span aria-label={title}>{intl.formatMessage({ id: "chat.error.recoveryDetails" })}</span>
      }
      details={
        marker.rawError ? (
          <pre
            className="max-h-60 overflow-auto select-text whitespace-pre-wrap break-words rounded-lg border border-border bg-surface px-3 py-2 font-mono text-ui-sm text-foreground-subtle"
            data-model-error-raw="true"
          >
            {marker.rawError}
          </pre>
        ) : undefined
      }
    />
  );
}
