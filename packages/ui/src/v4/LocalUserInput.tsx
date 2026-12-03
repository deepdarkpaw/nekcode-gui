import { createContext, useContext, useLayoutEffect, useState } from "react";
import type { ChatComposerAttachment } from "@/lib/chatAttachments.js";
import { ConversationUserInputContent } from "./ConversationUserInputContent.js";

export const userInputBubbleClass =
  "flex max-w-full flex-col gap-2 rounded-xl rounded-tr-xs border border-border bg-surface px-4 py-3 text-ui-base text-foreground @min-[624px]/conversation:max-w-xl";

export interface LocalUserInput {
  text: string;
  attachments: readonly ChatComposerAttachment[];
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

export function LocalUserInputView({ input }: { input: LocalUserInput }) {
  return (
    <div
      data-local-user-input="true"
      className="flex flex-col items-end gap-2 px-4 py-3 @md/conversation:px-6"
    >
      {input.attachments.length > 0 && (
        <div className="flex max-w-full flex-wrap justify-end gap-2">
          {input.attachments.map((item) => (
            <LocalAttachment key={item.id} item={item} />
          ))}
        </div>
      )}
      {input.text && (
        <div className={userInputBubbleClass}>
          <div className="max-h-[120px] overflow-hidden whitespace-pre-wrap break-words">
            <ConversationUserInputContent text={input.text} />
          </div>
        </div>
      )}
    </div>
  );
}
