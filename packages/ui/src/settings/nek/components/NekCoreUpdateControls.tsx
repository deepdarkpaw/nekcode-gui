import { useEffect, useRef, useState } from "react";
import type {
  NekConfigTarget,
  NekConfigTargetInfo,
  NekUpdateCheck,
} from "@zcode/shared/nek-protocol";
import { DownloadIcon, RefreshCwIcon } from "lucide-react";
import { AsyncButton } from "@/components/ui/async-button.js";
import { useZCodeIntl } from "@/i18n/IntlProvider.js";
import { getErrorMessage } from "@/lib/errorMessage.js";
import { useNekHostApi } from "../api/NekSettingsContext.js";

const MAX_LOG_LINES = 300;

type NekState = NekConfigTargetInfo["nek"];

/** Core update controls shared by the local and remote host cards. */
export function NekCoreUpdateControls({
  target,
  nek,
  ensureConnected,
  refreshTargets,
}: {
  target: NekConfigTarget;
  nek: NekState;
  ensureConnected?: () => Promise<void>;
  refreshTargets?: () => Promise<void>;
}) {
  const { intl } = useZCodeIntl();
  const t = (id: string, values?: Record<string, string | number>) =>
    intl.formatMessage({ id }, values);
  const api = useNekHostApi();
  const [check, setCheck] = useState<NekUpdateCheck | null>(null);
  const [logs, setLogs] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [updating, setUpdating] = useState(false);
  const logRef = useRef<HTMLPreElement>(null);

  const targetKey = target.kind === "local" ? "local" : `remote:${target.connectionId}`;
  useEffect(() => {
    setCheck(null);
    setLogs([]);
    setError(null);
  }, [targetKey]);

  useEffect(() => {
    logRef.current?.scrollTo({ top: logRef.current.scrollHeight });
  }, [logs]);

  const canCheck = nek.state === "ready" || nek.state === "incompatible";
  const checkUpdate = async () => {
    setError(null);
    try {
      await ensureConnected?.();
      setCheck(await api.checkNekUpdate(target));
    } catch (cause) {
      const message = getErrorMessage(cause);
      setError(message);
      throw cause;
    }
  };

  const runUpdate = async () => {
    setError(null);
    setLogs([]);
    setUpdating(true);
    try {
      await ensureConnected?.();
      const result = await api.runNekUpdate(target, (line) =>
        setLogs((current) => [...current, line].slice(-MAX_LOG_LINES)),
      );
      // The backend re-probes after the update and returns that detected version. Keep it visible
      // instead of clearing the result and accidentally showing the pre-update card state.
      setCheck({ current: result.version, latest: result.version, updateAvailable: false });
      await refreshTargets?.();
    } catch (cause) {
      const message = getErrorMessage(cause);
      setError(message);
      throw cause;
    } finally {
      setUpdating(false);
    }
  };

  const cancelUpdate = async () => {
    try {
      if (target.kind === "remote") await api.cancelInstall(target.connectionId);
      else await api.cancelLocalInstall();
    } catch (cause) {
      const message = getErrorMessage(cause);
      setError(message);
      throw cause;
    }
  };

  return (
    <div className="flex min-w-0 flex-col gap-2">
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <AsyncButton
          variant="outline"
          size="sm"
          icon={<RefreshCwIcon />}
          disabled={!canCheck || updating}
          disabledReason={t("settings.nek.about.nekMissing")}
          successFeedback="none"
          onClick={checkUpdate}
        >
          {t("settings.nek.hosts.runtime.checkCore")}
        </AsyncButton>
        {check?.updateAvailable ? (
          <AsyncButton size="sm" icon={<DownloadIcon />} disabled={updating} onClick={runUpdate}>
            {t("settings.nek.hosts.runtime.updateCore", { version: check.latest })}
          </AsyncButton>
        ) : null}
        {updating ? (
          <AsyncButton variant="secondary" size="sm" successFeedback="none" onClick={cancelUpdate}>
            {t("settings.nek.hosts.runtime.cancelCoreUpdate")}
          </AsyncButton>
        ) : null}
      </div>
      {check ? (
        <p role="status" className="text-ui-xs text-foreground-subtle">
          {check.message ??
            t(
              check.updateAvailable
                ? "settings.nek.about.updateAvailable"
                : "settings.nek.about.upToDate",
              { current: check.current, latest: check.latest },
            )}
        </p>
      ) : null}
      {error ? (
        <p role="alert" className="text-ui-xs text-destructive">
          {error}
        </p>
      ) : null}
      {logs.length > 0 ? (
        <pre
          ref={logRef}
          aria-label={t("settings.nek.hosts.runtime.updateLog")}
          aria-live="polite"
          className="max-h-28 min-w-0 overflow-y-auto rounded-lg bg-surface p-2 font-mono text-ui-xs"
        >
          {logs.join("\n")}
        </pre>
      ) : null}
    </div>
  );
}
