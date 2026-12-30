import { useState } from "react";
import { ChevronDownIcon, LoaderCircleIcon, ZapIcon } from "lucide-react";
import { ControlHintTooltip } from "@/ControlHintTooltip.js";
import { Button } from "@/components/ui/button.js";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
  DropdownMenuSeparator,
} from "@/components/ui/dropdown-menu.js";
import { toast } from "@/components/ui/toast.js";
import { useZCodeIntl } from "@/i18n/IntlProvider.js";
import { isCoarseTouchDevice } from "@/lib/pickerFocus.js";
import { toNekConfigApiError } from "@/settings/nek/api/nekErrors.js";

/** Fast is a premium preference for one exact provider/model pair, not another reasoning level. */
export function FastModeMenu({
  enabled,
  disabled,
  open,
  onOpenChange,
  onSave,
  focusSelector,
}: {
  enabled: boolean;
  disabled: boolean;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSave: (enabled: boolean) => Promise<void>;
  focusSelector: string;
}) {
  const { intl } = useZCodeIntl();
  const [saving, setSaving] = useState(false);
  const label = intl.formatMessage({ id: "chat.toolbar.speed.label" });
  const standard = intl.formatMessage({ id: "chat.toolbar.speed.standard" });
  const current = enabled ? "Fast" : standard;
  const currentTitle = intl.formatMessage(
    { id: "chat.toolbar.currentValue" },
    { label, value: current },
  );
  const save = async (next: boolean) => {
    if (saving || disabled || enabled === next) return;
    setSaving(true);
    try {
      await onSave(next);
    } catch (error) {
      toast(
        intl.formatMessage(
          { id: "chat.toolbar.speed.failed" },
          { reason: toNekConfigApiError(error).message },
        ),
        { variant: "warning", dismissible: true, durationMs: 0 },
      );
    } finally {
      setSaving(false);
    }
  };
  return (
    <DropdownMenu open={open} onOpenChange={onOpenChange}>
      <ControlHintTooltip title={currentTitle} label={current} open={open ? false : undefined}>
        <DropdownMenuTrigger asChild>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={disabled || saving}
            aria-busy={saving}
            aria-label={currentTitle}
            data-composer-collapse-priority="2"
            className="group/speed h-7 shrink-0 gap-1 rounded-lg px-1.5 text-ui-base data-[composer-compact=true]:size-7 data-[composer-compact=true]:p-0"
          >
            {saving ? (
              <LoaderCircleIcon className="size-4 animate-spin" />
            ) : (
              <ZapIcon className={enabled ? "size-4 fill-current text-brand" : "size-4"} />
            )}
            <span className="group-data-[composer-compact=true]/speed:hidden">{current}</span>
            <ChevronDownIcon className="size-3.5 text-foreground-subtle group-data-[composer-compact=true]/speed:hidden" />
          </Button>
        </DropdownMenuTrigger>
      </ControlHintTooltip>
      <DropdownMenuContent
        side="top"
        align="end"
        sideOffset={4}
        className="w-56"
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          if (!isCoarseTouchDevice()) document.querySelector<HTMLElement>(focusSelector)?.focus();
        }}
      >
        <DropdownMenuRadioGroup
          aria-label={label}
          value={enabled ? "fast" : "standard"}
          onValueChange={(value) => void save(value === "fast")}
        >
          <DropdownMenuRadioItem value="standard">{standard}</DropdownMenuRadioItem>
          <DropdownMenuRadioItem value="fast">Fast</DropdownMenuRadioItem>
        </DropdownMenuRadioGroup>
        <DropdownMenuSeparator />
        <p className="px-2 py-1 text-ui-sm text-foreground-subtle">
          {intl.formatMessage({ id: "chat.toolbar.speed.cost" })}
        </p>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
