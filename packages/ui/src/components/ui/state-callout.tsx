import { AlertTriangleIcon, CircleAlertIcon, GaugeIcon } from "lucide-react";
import { useId, type ComponentProps, type ReactNode } from "react";
import { cn } from "../lib/utils.js";
import { Fold, FoldContent, FoldTrigger } from "./fold.js";

export type StateCalloutKind = "limit" | "caution" | "error";

/**
 * `inline`：图标 + 正文 + 右侧操作，窄容器里操作自动换到正文下方。
 * `centered`：整块区域没有其他内容时的居中说明，不画底色和边框。
 */
type StateCalloutLayout = "inline" | "centered";

const stateCalloutClasses: Record<StateCalloutKind, { surface: string; icon: string }> = {
  limit: {
    surface: "border-state-limit-border bg-state-limit-surface",
    icon: "text-state-limit-accent",
  },
  caution: {
    surface: "border-state-caution-border bg-state-caution-surface",
    icon: "text-state-caution-accent",
  },
  error: {
    surface: "border-state-error-border bg-state-error-surface",
    icon: "text-state-error-accent",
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
  /** Semantic state; only the icon carries the full color, the surface stays near neutral. */
  kind: StateCalloutKind;
  layout?: StateCalloutLayout;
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
  layout = "inline",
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
  const centered = layout === "centered";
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
        "flex min-w-0 text-ui-base",
        centered
          ? "flex-col items-center justify-center gap-2 p-4 text-center"
          : cn("items-start gap-2.5 rounded-xl border px-3 py-2", styles.surface),
        className,
      )}
    >
      <span
        aria-hidden="true"
        className={cn("flex size-4 shrink-0", !centered && "mt-1", styles.icon)}
      >
        {icon ?? defaultStateIcon(kind)}
      </span>
      <div className={cn("min-w-0", centered ? "max-w-full" : "flex-1")}>
        <div
          className={cn(
            "flex min-w-0",
            centered ? "flex-col items-center gap-3" : "flex-wrap items-start gap-x-3 gap-y-2",
          )}
        >
          <div className={cn("min-w-0", !centered && "flex-1 basis-56")}>
            <div
              id={titleId}
              data-slot="state-callout-title"
              className="min-w-0 text-ui-base leading-6 font-medium break-words text-foreground"
            >
              {title}
            </div>
            {description ? (
              <div
                id={descriptionId}
                data-slot="state-callout-description"
                className="min-w-0 text-ui-sm break-words text-foreground-subtle"
              >
                {description}
              </div>
            ) : null}
          </div>
          {actions ? (
            <div
              data-slot="state-callout-actions"
              className="flex min-w-0 flex-wrap items-center gap-1"
            >
              {actions}
            </div>
          ) : null}
        </div>
        {hasDetails ? (
          <Fold
            open={detailsOpen}
            defaultOpen={detailsDefaultOpen}
            onOpenChange={onDetailsOpenChange}
            className="mt-1.5 min-w-0"
          >
            <FoldTrigger
              chevron="end"
              className="gap-1 text-ui-sm text-foreground-subtle transition-colors hover:text-foreground"
            >
              {resolvedDetailsLabel}
            </FoldTrigger>
            <FoldContent className="pt-1.5 text-left">{details}</FoldContent>
          </Fold>
        ) : null}
      </div>
    </section>
  );
}
