import type { NekBashResult } from "@zcode/shared/nek-protocol";
import type { ConversationRow, ToolCallRow } from "@zcode/shared/zcode-protocol-v4";
import {
  buildToolCallRow,
  toolResultDisplay,
  toolResultText,
  type NekRowIdentity,
} from "./nekRows.js";

/** An aborted shell has partial output and may have no exit code; live and replay must agree. */
export function bashResultRow(
  identity: NekRowIdentity,
  command: string,
  result: NekBashResult,
  endedAt: number,
  existing?: ToolCallRow,
): ToolCallRow {
  const failed = !result.cancelled && result.exitCode !== undefined && result.exitCode !== 0;
  return buildToolCallRow(identity, {
    toolCallId: identity.entityId,
    toolName: "bash",
    status: result.cancelled ? "cancelled" : failed ? "error" : "success",
    inputText: existing?.inputText || command,
    input: { command },
    output: {
      text: result.output,
      display: {
        kind: "bash_output",
        output: result.output.slice(0, 150_000),
        truncated: result.truncated,
        ...(result.fullOutputPath ? { outputPath: result.fullOutputPath } : {}),
      },
    },
    ...(failed ? { error: { code: "exit_code", message: `exit ${result.exitCode}` } } : {}),
    ...(existing?.startedAt === undefined ? {} : { startedAt: existing.startedAt }),
    endedAt,
  });
}

/** 结果只更新执行字段；同一工具行的输入、归属、时间与 response 身份不重新构造。 */
export function mergeToolResultRow(
  identity: NekRowIdentity,
  existing: ConversationRow | undefined,
  args: {
    toolCallId: string;
    toolName: string;
    result: unknown;
    isError: boolean;
    endedAt: number;
  },
): ToolCallRow {
  const row =
    existing?.kind === "toolCall"
      ? existing
      : buildToolCallRow(identity, {
          toolCallId: args.toolCallId,
          toolName: args.toolName,
          status: "inputStreaming",
        });
  const text = toolResultText(args.result);
  return {
    ...row,
    toolName: args.toolName,
    status: args.isError ? "error" : "success",
    output: { text, display: toolResultDisplay(args.toolName, args.result, text, row.input) },
    error: args.isError ? { code: "tool_error", message: text.slice(0, 2000) } : undefined,
    endedAt: args.endedAt,
  };
}
