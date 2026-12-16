/**
 * 模型相关控件：模型下拉（按服务商分组）、思考等级下拉与徽标。
 */
import { useId } from "react";
import { nekModelFastSupport, nekSupportsFastMode } from "@zcode/shared/nek-protocol";
import { TriangleAlertIcon } from "lucide-react";
import type { NekCatalogModel, NekThinkingLevel } from "@zcode/shared/nek-protocol";
import type { AnthropicThinkingMode } from "../lib/thinkingLevels.js";
import { Field } from "./Field.js";
import { Segmented } from "./inputs.js";
import { Switch } from "@/components/ui/switch.js";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select.js";
import { cn } from "@/components/lib/utils.js";
import { useZCodeIntl } from "@/i18n/IntlProvider.js";
import { formatModelRef, groupModelsByProvider } from "../lib/modelRef.js";

export const UNSET_VALUE = "__nek_unset__";

export function ModelSwitchRow({
  label,
  hint,
  checked,
  onChange,
}: {
  label: string;
  hint?: string;
  checked: boolean;
  onChange: (value: boolean) => void;
}) {
  return (
    <label className="flex items-center justify-between gap-4">
      <span className="flex flex-col">
        <span className="text-ui-sm font-medium">{label}</span>
        {hint ? <span className="text-ui-sm text-foreground-subtle">{hint}</span> : null}
      </span>
      <Switch checked={checked} onCheckedChange={onChange} />
    </label>
  );
}

/** 模型下拉；`unsetLabel` 提供"跟随主模型 / 继承"之类的空选项。值不在列表中时仍显示原值（标注缺失）。 */
export function ModelSelect({
  id,
  value,
  models,
  onChange,
  unsetLabel,
  disabled,
  invalid,
  className,
  ariaLabel,
}: {
  id?: string;
  value: string | undefined;
  models: readonly Pick<NekCatalogModel, "provider" | "id" | "name">[];
  onChange: (value: string | undefined) => void;
  unsetLabel?: string;
  disabled?: boolean;
  invalid?: boolean;
  className?: string;
  ariaLabel?: string;
}) {
  const { intl } = useZCodeIntl();
  const groups = groupModelsByProvider(models);
  const known = value
    ? models.some((model) => formatModelRef(model.provider, model.id) === value)
    : true;
  return (
    <Select
      value={value ?? (unsetLabel ? UNSET_VALUE : undefined)}
      disabled={disabled}
      onValueChange={(next) => onChange(next === UNSET_VALUE ? undefined : next)}
    >
      <SelectTrigger
        id={id}
        aria-label={ariaLabel}
        aria-invalid={invalid || !known || undefined}
        className={cn("w-72 min-w-0", className)}
      >
        <SelectValue
          placeholder={intl.formatMessage({ id: "settings.nek.model.selectPlaceholder" })}
        />
      </SelectTrigger>
      <SelectContent>
        {unsetLabel ? (
          <>
            <SelectItem value={UNSET_VALUE}>{unsetLabel}</SelectItem>
            <SelectSeparator />
          </>
        ) : null}
        {!known && value ? (
          <SelectItem value={value}>
            <span className="font-mono">{value}</span>
            <span className="ml-2 text-destructive">
              {intl.formatMessage({ id: "settings.nek.model.missing" })}
            </span>
          </SelectItem>
        ) : null}
        {groups.map((group) => (
          <SelectGroup key={group.provider}>
            <SelectLabel>{group.provider}</SelectLabel>
            {group.models.map((model) => (
              <SelectItem key={model.id} value={formatModelRef(model.provider, model.id)}>
                <span className="truncate">{model.name || model.id}</span>
                {model.name && model.name !== model.id ? (
                  <span className="ml-2 font-mono text-ui-xs text-foreground-subtlest">
                    {model.id}
                  </span>
                ) : null}
              </SelectItem>
            ))}
          </SelectGroup>
        ))}
      </SelectContent>
    </Select>
  );
}

export function thinkingLevelLabel(
  intl: { formatMessage: (d: { id: string }) => string },
  level: NekThinkingLevel,
) {
  return intl.formatMessage({ id: `settings.nek.thinking.${level}` });
}

/** 思考等级下拉；`unsetLabel` 提供"跟随默认"空选项。 */
export function ThinkingLevelSelect({
  id,
  value,
  levels,
  onChange,
  unsetLabel,
  disabled,
  invalid,
  ariaLabel,
}: {
  id?: string;
  value: NekThinkingLevel | undefined;
  levels: readonly NekThinkingLevel[];
  onChange: (value: NekThinkingLevel | undefined) => void;
  unsetLabel?: string;
  disabled?: boolean;
  invalid?: boolean;
  ariaLabel?: string;
}) {
  const { intl } = useZCodeIntl();
  const unsupported = value !== undefined && !levels.includes(value);
  return (
    <Select
      value={value ?? (unsetLabel ? UNSET_VALUE : undefined)}
      disabled={disabled}
      onValueChange={(next) =>
        onChange(next === UNSET_VALUE ? undefined : (next as NekThinkingLevel))
      }
    >
      <SelectTrigger
        id={id}
        aria-label={ariaLabel}
        aria-invalid={invalid || unsupported || undefined}
        className="w-44"
      >
        <SelectValue
          placeholder={intl.formatMessage({ id: "settings.nek.thinking.placeholder" })}
        />
      </SelectTrigger>
      <SelectContent>
        {unsetLabel ? <SelectItem value={UNSET_VALUE}>{unsetLabel}</SelectItem> : null}
        {unsupported && value ? (
          <SelectItem value={value}>
            {thinkingLevelLabel(intl, value)} ·{" "}
            {intl.formatMessage({ id: "settings.nek.thinking.unsupported" })}
          </SelectItem>
        ) : null}
        {levels.map((level) => (
          <SelectItem key={level} value={level}>
            {thinkingLevelLabel(intl, level)}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

/** 展示模型实际发送的思考参数，区分旧配置和本次保存后的效果。 */
export function AnthropicThinkingField({
  mode,
  managed,
  needsRepair,
  onChange,
}: {
  mode: AnthropicThinkingMode;
  managed?: boolean;
  needsRepair?: boolean;
  onChange: (mode: AnthropicThinkingMode) => void;
}) {
  const { intl } = useZCodeIntl();
  const t = (id: string) => intl.formatMessage({ id });
  const id = useId();
  const label = t("settings.nek.modelEditor.thinkingMode");
  const hint = managed
    ? "settings.nek.modelEditor.managedEffortHint"
    : mode === "effort"
      ? "settings.nek.modelEditor.effortHint"
      : "settings.nek.modelEditor.budgetHint";
  return (
    <Field label={label} htmlFor={managed ? undefined : id}>
      {!managed ? (
        <Segmented
          id={id}
          ariaLabel={label}
          value={mode}
          options={[
            { value: "effort", label: t("settings.nek.modelEditor.effort") },
            { value: "budget", label: t("settings.nek.modelEditor.budget") },
          ]}
          onChange={onChange}
        />
      ) : null}
      <p role="status" className="text-ui-sm text-foreground-subtle">
        {t(hint)}
      </p>
      {needsRepair && mode === "effort" ? (
        <p className="flex items-start gap-1.5 text-ui-sm text-foreground">
          <TriangleAlertIcon aria-hidden="true" className="mt-0.5 size-3.5 shrink-0 text-warning" />
          {t("settings.nek.modelEditor.repairEffort")}
        </p>
      ) : null}
    </Field>
  );
}

/** 网关可以声明 Fast 能力。实际付费选择是单独的全局模型偏好。 */
export function FastModeField({
  api,
  modelId,
  version,
  providerCompat,
  override,
  enabled,
  onChange,
}: {
  api: string;
  modelId: string;
  version?: string;
  providerCompat?: Record<string, unknown>;
  override: "auto" | "yes" | "no";
  enabled: boolean;
  onChange: (patch: { fastSupport?: "auto" | "yes" | "no"; fastMode?: boolean }) => void;
}) {
  const { intl } = useZCodeIntl();
  const t = (id: string) => intl.formatMessage({ id });
  const id = useId();
  const detected = nekModelFastSupport(api, modelId, providerCompat);
  if (detected === undefined) return null;
  if (!nekSupportsFastMode(version))
    return <p className="text-ui-sm text-foreground-subtle">{t("settings.nek.fast.upgrade")}</p>;
  const support = override === "auto" ? detected : override === "yes";
  return (
    <div className="flex flex-col gap-2">
      <Field
        label={t("settings.nek.fast.support")}
        htmlFor={id}
        hint={support ? undefined : t("settings.nek.fast.gateway")}
      >
        <Segmented<"auto" | "yes" | "no">
          id={id}
          ariaLabel={t("settings.nek.fast.support")}
          value={override}
          options={[
            { value: "auto", label: t("settings.nek.fast.auto") },
            { value: "yes", label: t("settings.nek.fast.yes") },
            { value: "no", label: t("settings.nek.fast.no") },
          ]}
          onChange={(fastSupport) =>
            onChange({
              fastSupport,
              ...(fastSupport === "no" || (fastSupport === "auto" && !detected)
                ? { fastMode: false }
                : {}),
            })
          }
        />
      </Field>
      {support ? (
        <Field
          label={t("chat.toolbar.speed.label")}
          htmlFor={`${id}-speed`}
          hint={t("chat.toolbar.speed.cost")}
        >
          <Segmented
            id={`${id}-speed`}
            ariaLabel={t("chat.toolbar.speed.label")}
            value={enabled ? "fast" : "standard"}
            options={[
              { value: "standard", label: t("chat.toolbar.speed.standard") },
              { value: "fast", label: "Fast" },
            ]}
            onChange={(value) => onChange({ fastMode: value === "fast" })}
          />
        </Field>
      ) : null}
    </div>
  );
}

export function ThinkingLevelBadges({ levels }: { levels: readonly NekThinkingLevel[] }) {
  const { intl } = useZCodeIntl();
  if (levels.length === 0) {
    return <span className="text-ui-sm text-foreground-subtlest">—</span>;
  }
  return (
    <span className="flex flex-wrap gap-1">
      {levels.map((level) => (
        <span
          key={level}
          className="rounded-sm bg-tag px-1.5 text-ui-xs leading-5 text-foreground-subtle"
        >
          {thinkingLevelLabel(intl, level)}
        </span>
      ))}
    </span>
  );
}
