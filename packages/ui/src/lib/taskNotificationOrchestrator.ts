import type { TaskNotificationPayload } from "@zcode/shared";
import type {
  ConversationSnapshot,
  PendingInteraction,
  SessionLastOutcome,
  SessionSummary,
  UserInputRequestPayload,
} from "@zcode/shared/zcode-protocol-v4";
import type { IntlInstance } from "@/i18n/index.js";
import { getPathLeaf } from "@/lib/path.js";

type FormatMessage = IntlInstance["formatMessage"];

/** Idle historical summaries and locked sessions have a terminal-looking phase but no run outcome. */
function notificationOutcome(session: SessionSummary): SessionLastOutcome | undefined {
  if (!session.sessionEnded) return undefined;
  if (session.phase === "error") return "error";
  if (session.phase === "completedInterrupted") {
    return session.lastOutcome === "completed" ? undefined : session.lastOutcome;
  }
  return session.phase === "completedSuccess" ? session.lastOutcome : undefined;
}

function taskTitleBody(title: string, formatMessage: FormatMessage): string | undefined {
  const trimmedTitle = title.trim();
  return trimmedTitle
    ? formatMessage({ id: "notification.taskWithTitle" }, { title: trimmedTitle })
    : undefined;
}

function terminalPayloadForSession(
  session: SessionSummary,
  outcome: SessionLastOutcome,
  workspacePath: string,
  formatMessage: FormatMessage,
): TaskNotificationPayload {
  const titledBody = taskTitleBody(session.title, formatMessage);
  if (outcome === "completed") {
    return {
      taskId: session.sessionId,
      status: "completed",
      title: formatMessage({ id: "notification.completed" }),
      body:
        titledBody ??
        formatMessage(
          { id: "notification.completedWorkspace" },
          { name: getPathLeaf(workspacePath) },
        ),
    };
  }

  const title = formatMessage({
    id: outcome === "interrupted" ? "notification.interrupted" : "notification.error",
  });
  return { taskId: session.sessionId, status: "failed", title, body: titledBody ?? title };
}

export function collectTerminalTaskNotificationPayloads(params: {
  previousBySessionId: ReadonlyMap<string, SessionSummary>;
  sessions: Iterable<SessionSummary>;
  workspacePath: string;
  formatMessage: FormatMessage;
}): TaskNotificationPayload[] {
  const payloads: TaskNotificationPayload[] = [];
  for (const session of params.sessions) {
    const outcome = notificationOutcome(session);
    if (!outcome) continue;
    const previous = params.previousBySessionId.get(session.sessionId);
    if (!previous || notificationOutcome(previous) === outcome) continue;
    if (!session.lastOutcome && previous.phase !== "running") continue;
    payloads.push(
      terminalPayloadForSession(session, outcome, params.workspacePath, params.formatMessage),
    );
  }
  return payloads;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isPlanApprovalInteraction(payload: UserInputRequestPayload): boolean {
  if (payload.toolName === "ExitPlanMode") {
    return true;
  }
  if (!isPlainRecord(payload.schema)) {
    return false;
  }
  return (
    payload.schema.interaction === "plan_approval" || payload.schema.toolName === "ExitPlanMode"
  );
}

function pendingInteractionPayload(params: {
  snapshot: ConversationSnapshot;
  interaction: PendingInteraction;
  formatMessage: FormatMessage;
}): TaskNotificationPayload | null {
  const { snapshot, interaction, formatMessage } = params;
  const requestId = interaction.interactionId;
  const taskId = snapshot.sessionId;
  const taskTitle = snapshot.meta.title;

  // workspace Hook review 的唯一入口是 Settings；不得把它伪装成
  // elicitation 系统通知。
  if (interaction.payload.kind === "workspaceHookReview") {
    return null;
  }

  if (isPlanApprovalInteraction(interaction.payload)) {
    return {
      taskId,
      status: "elicitation_request",
      requestId,
      title: formatMessage({ id: "notification.planApprovalRequired" }),
      body: formatMessage({ id: "notification.planApprovalBody" }),
    };
  }

  return {
    taskId,
    status: "elicitation_request",
    requestId,
    title: formatMessage({ id: "notification.inputRequired" }),
    body:
      interaction.payload.prompt.trim() ||
      taskTitleBody(taskTitle, formatMessage) ||
      formatMessage({ id: "notification.inputRequired" }),
  };
}

export function collectPendingInteractionNotificationPayloads(params: {
  snapshot: ConversationSnapshot;
  seenRequestIds: ReadonlySet<string>;
  formatMessage: FormatMessage;
}): TaskNotificationPayload[] {
  return params.snapshot.pendingInteractions
    .filter((interaction) => !params.seenRequestIds.has(interaction.interactionId))
    .flatMap((interaction) => {
      const payload = pendingInteractionPayload({
        snapshot: params.snapshot,
        interaction,
        formatMessage: params.formatMessage,
      });
      return payload ? [payload] : [];
    });
}
