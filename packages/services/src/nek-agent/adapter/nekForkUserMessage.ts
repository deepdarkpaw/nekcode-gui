import type { CommandAck } from "@zcode/shared/zcode-protocol-v4";
import type { NekCommandContext } from "./nekAgentServiceAdapterCommands.js";
import type { NekSessionBinding, NekSessionCommandEnvelope, NekWorkspaceTarget } from "./types.js";
import { acceptedCommand, rejectedCommand } from "./frameHelpers.js";
import { resolveUserEntry } from "./nekUserEntryTarget.js";

/** Open a new session that ends right before one persisted user message. */
export async function forkUserMessage(
  context: NekCommandContext,
  target: NekWorkspaceTarget,
  binding: NekSessionBinding,
  envelope: NekSessionCommandEnvelope,
): Promise<CommandAck> {
  const snapshot = context.service.conversationSnapshot(binding.sessionKey);
  const reject = (reasonCode: string): CommandAck =>
    rejectedCommand(envelope, snapshot.revision, "stale", reasonCode);
  if (envelope.baseLogEpoch !== snapshot.logEpoch) return reject("guard.logEpochMismatch");
  if (envelope.baseRevision !== snapshot.revision) return reject("guard.revisionMismatch");
  const user = await resolveUserEntry(context.service, binding, envelope, snapshot, "canFork");
  if (!user) return reject("guard.forkUserMessageOnly");
  const current = context.service.conversationSnapshot(binding.sessionKey);
  if (current.logEpoch !== snapshot.logEpoch || current.revision !== snapshot.revision)
    return reject("guard.revisionMismatch");
  const result = await context.service.forkSession({
    sessionKey: binding.sessionKey,
    entryId: user.entryId,
  });
  if (result.cancelled)
    return rejectedCommand(envelope, snapshot.revision, "noop", "guard.forkCancelled");
  context.removeBinding(target, binding.sessionId);
  context.bindSession(target, result.session);
  return acceptedCommand(envelope, snapshot.revision, {
    type: "forkUserMessage",
    sessionId: result.session.sessionId,
    text: result.text,
  });
}
