import { createContext, useContext, useLayoutEffect, useState } from "react";
import type { ChatComposerAttachment } from "@/lib/chatAttachments.js";
import { MessageAction, MessageActions } from "@/components/ai-elements/message.js";
import { ConversationUserInputBody } from "./ConversationUserInputBody.js";
import { LocalWorkingStatus } from "./ConversationWorkDivider.js";
import { turnContentClass } from "./conversationLayout.js";
import { ConversationUserInputContent } from "./ConversationUserInputContent.js";

export const userInputBubbleClass =
  "flex max-w-full flex-col gap-2 rounded-xl rounded-tr-xs border border-border bg-surface px-4 py-3 text-ui-base text-foreground @min-[624px]/conversation:max-w-xl";

export interface LocalUserInput {
  text: string;
  attachments: readonly ChatComposerAttachment[];
  /** The real user row is visible but its work header has not arrived yet. */
  echoedTurnId?: string;
}

/** Pane-local visual handoff only: no row ID, history entry, command replay or persistence. */
export const LocalUserInputSink = createContext<((value: LocalUserInput | null) => void) | null>(
  null,
);

export function useLocalUserInput(input: LocalUserInput | null) {
  const publish = useContext(LocalUserInputSink);
  useLayoutEffect(() => {
    if (!publish || !input) return;
    publish(input);
    return () => publish(null);
  }, [publish, input]);
}

function LocalAttachment({ item }: { item: ChatComposerAttachment }) {
  const [url, setUrl] = useState<string>();
  useLayoutEffect(() => {
    if (!item.mimeType.startsWith("image/") || !item.file) return;
    // Own this preview URL: the composer releases its URL as soon as the host accepts the input.
    const src = URL.createObjectURL(item.file);
    setUrl(src);
    return () => URL.revokeObjectURL(src);
  }, [item]);
  return url ? (
    <img
      src={url}
      alt={item.filename}
      className="size-20 rounded-xl border border-border object-cover"
    />
  ) : (
    <span className="max-w-full truncate rounded-lg border border-border px-2 py-1 text-ui-caption text-foreground-subtle">
      {item.filename}
    </span>
  );
}

export function LocalUserInputBubble({ input }: { input: LocalUserInput }) {
  return (
    <div data-local-user-input="true" className="group/user-row flex flex-col items-end">
      {input.attachments.length > 0 && (
        <div className="mb-2 flex max-w-xl flex-wrap justify-end gap-2">
          {input.attachments.map((item) => (
            <LocalAttachment key={item.id} item={item} />
          ))}
        </div>
      )}
      {input.text && (
        <div data-v4-user-input-bubble="true" className={userInputBubbleClass}>
          <ConversationUserInputBody contentText={input.text}>
            <ConversationUserInputContent text={input.text} />
          </ConversationUserInputBody>
        </div>
      )}
      <MessageActions aria-hidden="true" className="invisible mt-1">
        <MessageAction disabled />
      </MessageActions>
    </div>
  );
}

export function LocalUserInputView({ input }: { input: LocalUserInput }) {
  if (input.echoedTurnId) return null;
  return (
    <section className={turnContentClass()}>
      <LocalUserInputBubble input={input} />
      <LocalWorkingStatus />
    </section>
  );
}
