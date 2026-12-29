import { useCallback } from "react";
import { useZCodeIntl } from "@/i18n/IntlProvider.js";
import { describeAsyncError } from "@/lib/asyncAction.js";
import { runSessionCompact } from "./store.js";

/** 用量条的"压缩"与失败提示的"重试"共用同一次请求登记，结果都写回 `compactRequest`。 */
export function useCompactSession(
  sessionKey: string,
  compact: () => Promise<void>,
): () => Promise<void> {
  const { intl } = useZCodeIntl();
  return useCallback(
    () =>
      runSessionCompact(sessionKey, compact, (error) =>
        describeAsyncError(error, intl.formatMessage({ id: "ui.asyncAction.failed" })),
      ),
    [compact, intl, sessionKey],
  );
}
