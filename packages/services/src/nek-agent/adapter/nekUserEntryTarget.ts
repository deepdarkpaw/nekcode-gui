import type { NekHistoryPage } from "@zcode/shared/nek-protocol";
import type { ConversationSnapshot, UserInputRow } from "@zcode/shared/zcode-protocol-v4";
import { historyRowId } from "../projection/nekHistoryIdentity.js";
import type { NekAgentService } from "../service/nekAgentService.js";
import { asRecord } from "./frameHelpers.js";
import type { NekSessionBinding, NekSessionCommandEnvelope } from "./types.js";

type UserEntryAction = "canFork" | "canEdit";

/** 命令指向的那条已落盘用户消息；`row` 只在它仍处于当前窗口时存在。 */
interface NekUserEntryTarget {
  entryId: string;
  row?: UserInputRow;
}

function isExactUser(
  page: NekHistoryPage,
  entryId: string,
  rowId: unknown,
  observedEntries: number | undefined,
): boolean {
  const user = page.turns.find((turn) => turn.userEntryId === entryId)?.header;
  return (
    page.view === "target" &&
    user?.role === "user" &&
    user.id === entryId &&
    historyRowId(user.position, 1) === rowId &&
    (observedEntries === undefined || user.position < observedEntries)
  );
}

/**
 * Resolve only the exact persisted user row; never guess from assistant text or timestamps.
 * Rows outside the live window are verified against the bounded history page that owns them.
 */
export async function resolveUserEntry(
  service: NekAgentService,
  binding: NekSessionBinding,
  envelope: NekSessionCommandEnvelope,
  snapshot: ConversationSnapshot,
  action: UserEntryAction,
): Promise<NekUserEntryTarget | undefined> {
  const target = asRecord(asRecord(envelope.payload)?.target);
  const entity = typeof target?.entityId === "string" ? target.entityId : "";
  const entryId = /^entry:(.+):user$/u.exec(entity)?.[1];
  if (!entryId) return undefined;
  const row = snapshot.rows.window.find(
    (item) => item.rowId === target?.rowId && item.entityId === entity,
  );
  if (row)
    return row.kind === "userInput" && row.actions?.[action] === true
      ? { entryId, row }
      : undefined;
  if (!snapshot.history || snapshot.rows.window.some((item) => item.entityId === entity))
    return undefined;
  const authorized = await service.runHistoryRead(
    binding.sessionKey,
    undefined,
    async (history) => {
      const page = await history.read({
        type: "read_history_page",
        view: "target",
        aroundEntryId: entryId,
        turnLimit: 1,
      });
      return isExactUser(page, entryId, target?.rowId, history.observedEntries);
    },
  );
  return authorized ? { entryId } : undefined;
}
