import { useCallback, type RefObject } from "react";
import type {
  AttachmentRef,
  CommandAck,
  ConversationRowTarget,
  ConversationSnapshot,
} from "@zcode/shared/zcode-protocol-v4";
import { useZCodeIntl } from "@/i18n/IntlProvider.js";
import type { ZCodeUiError } from "@/lib/zcodeUiError.js";
import type { ComposerSubmissionConfig } from "./composer/composerSubmissionConfig.js";

/** 服务端在回退之前就拒绝的原因；此时原消息和行内编辑框都还在。 */
const REJECTION_MESSAGE_IDS: Readonly<Record<string, string>> = {
  "guard.editWhileQueued": "nek.conversation.editWhileQueued",
  "guard.editWhileCompacting": "nek.conversation.editWhileCompacting",
  "guard.logEpochMismatch": "nek.conversation.editStale",
  "guard.editUserMessageOnly": "nek.conversation.editStale",
};

/** 编辑一条已发送的消息：回到它之前并重新生成；失败时正文总有去处（编辑框或输入框）。 */
export function useConversationEdit({
  sessionId,
  snapshotRef,
  dispatch,
  readSubmission,
  onResent,
  onNotSent,
  onError,
}: {
  sessionId: string | null;
  snapshotRef: RefObject<ConversationSnapshot | null>;
  dispatch: (
    type: "editUserQuery",
    payload: Record<string, unknown>,
    sessionId: string,
    revision: number,
    logEpoch: string,
  ) => Promise<CommandAck>;
  /** 输入框当前的模型与模式；重新生成与直接发送使用同一份选择。 */
  readSubmission: () => ComposerSubmissionConfig | null;
  onResent: () => void;
  /** 已经回退但没能发出：原消息行已不存在，把正文交还输入框。 */
  onNotSent: (text: string, attachments: readonly AttachmentRef[]) => void;
  onError: (error: ZCodeUiError | null) => void;
}) {
  const { intl } = useZCodeIntl();
  return useCallback(
    async (
      target: ConversationRowTarget,
      newText: string,
      attachments: readonly AttachmentRef[] = [],
      workspaceMode: "preserve" | "rewind" = "preserve",
    ): Promise<CommandAck | false> => {
      const snapshot = snapshotRef.current;
      if (!sessionId || !snapshot) return false;
      const fail = (messageId: string, detail: string) =>
        onError({
          code: "EDIT_FAILED",
          message: intl.formatMessage({ id: messageId }),
          detail,
          taskId: sessionId,
        });
      try {
        const ack = await dispatch(
          "editUserQuery",
          // 附件始终提交完整列表：缺省会被理解为“沿用原附件”。
          { target, newText, workspaceMode, attachments: [...attachments], ...readSubmission() },
          sessionId,
          snapshot.revision,
          snapshot.logEpoch,
        );
        if (ack.status !== "accepted" && ack.status !== "duplicate") {
          const reason = ack.reasonCode ?? ack.status;
          fail(
            REJECTION_MESSAGE_IDS[reason] ?? "nek.conversation.editFailed",
            ack.message ?? reason,
          );
          return false;
        }
        if (ack.result?.type === "editUserQuery" && ack.result.reasonCode) {
          onNotSent(newText, attachments);
          fail("nek.conversation.editNotSent", ack.message ?? ack.result.reasonCode);
          return ack;
        }
        onError(null);
        onResent();
        return ack;
      } catch (error) {
        fail("nek.conversation.editFailed", error instanceof Error ? error.message : String(error));
        return false;
      }
    },
    [dispatch, intl, onError, onNotSent, onResent, readSubmission, sessionId, snapshotRef],
  );
}
