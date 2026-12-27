import { AlertTriangleIcon, CircleAlertIcon, GaugeIcon } from "lucide-react";
import { useId, type ComponentProps, type ReactNode } from "react";
import { cn } from "../lib/utils.js";
import { Fold, FoldContent, FoldTrigger } from "./fold.js";

export type StateCalloutKind = "limit" | "caution" | "error";

const stateCalloutClasses: Record<
  StateCalloutKind,
  { surface: string; rail: string; icon: string }
> = {
  limit: {
    surface: "border-state-limit-border bg-state-limit-surface",
    rail: "bg-state-limit-accent",
    icon: "text-state-limit-foreground",
  },
  caution: {
    surface: "border-state-caution-border bg-state-caution-surface",
    rail: "bg-state-caution-accent",
    icon: "text-state-caution-foreground",
  },
  error: {
    surface: "border-state-error-border bg-state-error-surface",
    rail: "bg-state-error-accent",
    icon: "text-state-error-foreground",
  },
};

function defaultStateIcon(kind: StateCalloutKind) {
  const className = "size-4 shrink-0";
  switch (kind) {
    case "limit":
      return <GaugeIcon aria-hidden="true" className={className} />;
    case "caution":
      return <AlertTriangleIcon aria-hidden="true" className={className} />;
    case "error":
      return <CircleAlertIcon aria-hidden="true" className={className} />;
  }
}

export interface StateCalloutProps extends Omit<ComponentProps<"section">, "title"> {
  /** Semantic state used for the surface, border, accent rail, and icon color. */
  kind: StateCalloutKind;
  title: ReactNode;
  description?: ReactNode;
  icon?: ReactNode;
  actions?: ReactNode;
  /** Optional folded content, such as an original provider or transport error. */
  details?: ReactNode;
  detailsLabel?: ReactNode;
  detailsOpen?: boolean;
  detailsDefaultOpen?: boolean;
  onDetailsOpenChange?: (open: boolean) => void;
}

/** Shared semantic feedback surface for limits, cautions, and errors. */
export function StateCallout({
  kind,
  title,
  description,
  icon,
  actions,
  details,
  detailsLabel,
  detailsOpen,
  detailsDefaultOpen = false,
  onDetailsOpenChange,
  className,
  role: roleProp,
  "aria-label": ariaLabel,
  "aria-labelledby": ariaLabelledBy,
  "aria-describedby": ariaDescribedBy,
  "aria-live": ariaLive,
  ...sectionProps
}: StateCalloutProps) {
  const titleId = useId();
  const descriptionId = useId();
  const styles = stateCalloutClasses[kind];
  const role = roleProp ?? (kind === "error" ? "alert" : "status");
  const hasDetails = details !== undefined && details !== null;
  const resolvedDetailsLabel = detailsLabel ?? title;

  return (
    <section
      {...sectionProps}
      data-slot="state-callout"
      data-state-kind={kind}
      role={role}
      aria-label={ariaLabel}
      aria-labelledby={ariaLabel ? undefined : (ariaLabelledBy ?? titleId)}
      aria-describedby={ariaDescribedBy ?? (description ? descriptionId : undefined)}
      aria-live={ariaLive ?? (role === "alert" ? "assertive" : "polite")}
      className={cn(
        "relative flex min-w-0 items-start gap-3 overflow-hidden rounded-xl border px-3 py-2.5 text-ui-base",
        styles.surface,
        className,
      )}
    >
      <span
        aria-hidden="true"
        className={cn("absolute inset-y-2 left-0 w-0.5 rounded-r-sm", styles.rail)}
      />
      <span aria-hidden="true" className={cn("mt-0.5 flex size-4 shrink-0", styles.icon)}>
        {icon ?? defaultStateIcon(kind)}
      </span>
      <div className="min-w-0 flex-1">
        <div
          id={titleId}
          data-slot="state-callout-title"
          className="min-w-0 break-words text-ui-base font-medium text-foreground"
        >
          {title}
        </div>
        {description ? (
          <div
            id={descriptionId}
            data-slot="state-callout-description"
            className="mt-0.5 min-w-0 break-words text-ui-sm text-foreground-subtle"
          >
            {description}
          </div>
        ) : null}
        {actions ? (
          <div
            data-slot="state-callout-actions"
            className="mt-2 flex min-w-0 flex-wrap items-center gap-2"
          >
            {actions}
          </div>
        ) : null}
        {hasDetails ? (
          <Fold
            open={detailsOpen}
            defaultOpen={detailsDefaultOpen}
            onOpenChange={onDetailsOpenChange}
            className="mt-2 min-w-0"
          >
            <FoldTrigger className="text-ui-sm text-foreground-subtle">
              {resolvedDetailsLabel}
            </FoldTrigger>
            <FoldContent className="pt-1">{details}</FoldContent>
          </Fold>
        ) : null}
      </div>
    </section>
  );
}
