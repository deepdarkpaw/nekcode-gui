import { useState, type ReactElement } from "react";
import { useLexicalComposerContext } from "@lexical/react/LexicalComposerContext";
import { useLexicalEditable } from "@lexical/react/useLexicalEditable";
import {
  $applyNodeReplacement,
  $getNodeByKey,
  $getRoot,
  $getSelection,
  $isRangeSelection,
  $nodesOfType,
  DecoratorNode,
  HISTORY_PUSH_TAG,
  type LexicalEditor,
  type LexicalNode,
  type NodeKey,
  type SerializedLexicalNode,
} from "lexical";
import { ClipboardPenLineIcon } from "lucide-react";
import {
  Attachment,
  AttachmentInfo,
  AttachmentPreview,
  AttachmentRemove,
} from "@/components/ai-elements/attachments.js";
import { Dialog, DialogContent, DialogTitle, DialogTrigger } from "@/components/ui/dialog.js";
import { useZCodeIntl } from "@/i18n/IntlProvider.js";
import {
  foldComposerPaste,
  readFoldedPaste,
  type FoldedPasteRef,
} from "@/v4/composer/largePaste.js";

function FoldedPasteChip({ paste, nodeKey }: { paste: FoldedPasteRef; nodeKey: NodeKey }) {
  const [editor] = useLexicalComposerContext();
  const editable = useLexicalEditable();
  const { intl } = useZCodeIntl();
  const [open, setOpen] = useState(false);
  const title = intl.formatMessage({ id: "chat.attachments.clipboardText" });
  const description = intl.formatMessage(
    { id: "chat.attachments.clipboardText.description" },
    { lineCount: paste.lineCount },
  );
  const missing = intl.formatMessage({ id: "chat.composer.pasteBlock.expired" });
  const text = readFoldedPaste(paste);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <Attachment
        variant="inline"
        data={{
          type: "file",
          id: paste.id,
          filename: title,
          displayName: title,
          description,
          sourceKind: "clipboard-text",
          mediaType: "text/plain",
          url: "",
        }}
        className="inline-flex h-12 w-fit max-w-full gap-2 rounded-lg border-border bg-surface p-1.5 pr-7 align-middle [--attachment-bg:var(--color-surface)] hover:bg-surface-hover focus-within:bg-surface-hover motion-safe:animate-in motion-safe:fade-in-0 motion-safe:duration-150 motion-reduce:transition-none"
        // Native button activation must not bubble to Lexical's Enter-to-send handler.
        onKeyDown={(event) => event.stopPropagation()}
        onRemove={() => {
          editor.update(() => $getNodeByKey(nodeKey)?.remove(), { tag: HISTORY_PUSH_TAG });
          editor.focus();
        }}
      >
        <DialogTrigger asChild>
          <button
            type="button"
            aria-label={`${title} · ${description}`}
            className="inline-flex min-w-0 cursor-pointer items-center gap-2 rounded-md text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-input-border-focused"
          >
            <AttachmentPreview
              className="size-9 rounded-md"
              fallbackIcon={
                <ClipboardPenLineIcon aria-hidden className="size-3.5 text-foreground-subtle" />
              }
            />
            <AttachmentInfo
              className={
                text === undefined
                  ? "max-w-48 text-ui-base text-warning"
                  : "max-w-48 text-ui-base text-foreground"
              }
            />
          </button>
        </DialogTrigger>
        {editable && (
          <AttachmentRemove label={intl.formatMessage({ id: "chat.attachments.remove" })} />
        )}
      </Attachment>
      {open && (
        <DialogContent
          aria-describedby={undefined}
          className="max-w-xl rounded-xl"
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            editor.focus();
          }}
        >
          <DialogTitle>
            {title} · {description}
          </DialogTitle>
          <pre className="max-h-[60vh] select-text overflow-auto whitespace-pre-wrap break-words rounded-lg bg-surface p-3 font-mono text-ui-sm">
            {text ?? missing}
          </pre>
        </DialogContent>
      )}
    </Dialog>
  );
}

type SerializedPaste = SerializedLexicalNode & { paste: FoldedPasteRef };

/** Atomic inline paste. Persist its reference, not the clipboard contents; labels are never prompt syntax. */
export class FoldedPasteNode extends DecoratorNode<ReactElement> {
  __paste: FoldedPasteRef;
  constructor(paste: FoldedPasteRef, key?: NodeKey) {
    super(key);
    this.__paste = paste;
  }
  static getType() {
    return "folded-paste";
  }
  static clone(node: FoldedPasteNode) {
    return new FoldedPasteNode(node.__paste, node.__key);
  }
  static importJSON(node: SerializedPaste) {
    return $applyNodeReplacement(new FoldedPasteNode(node.paste));
  }
  exportJSON(): SerializedPaste {
    return { ...super.exportJSON(), paste: this.__paste };
  }
  isInline() {
    return true;
  }
  createDOM() {
    const el = document.createElement("span");
    el.className = "inline-block max-w-full align-middle";
    el.dataset.foldedPaste = "true";
    return el;
  }
  updateDOM() {
    return false;
  }
  getTextContent() {
    return this.__paste.label;
  }
  getSourceText() {
    return readFoldedPaste(this.__paste);
  }
  decorate() {
    return <FoldedPasteChip paste={this.__paste} nodeKey={this.__key} />;
  }
}

export function $isFoldedPasteNode(node: LexicalNode): node is FoldedPasteNode {
  return node instanceof FoldedPasteNode;
}

/** Replace the current selection, as a normal paste would; Lexical owns deletion, undo and caret position. */
export function insertFoldedPaste(
  editor: LexicalEditor,
  scope: string,
  text: string,
  label: (index: number, lines: number) => string,
): boolean {
  const visible = editor
    .getEditorState()
    .read(() => new Set($nodesOfType(FoldedPasteNode).map((node) => node.__paste.id)));
  const paste = foldComposerPaste(scope, text, visible, label);
  if (!paste) return false;
  editor.update(
    () => {
      const selection = $getSelection();
      const range = $isRangeSelection(selection) ? selection : $getRoot().selectEnd();
      range.insertNodes([$applyNodeReplacement(new FoldedPasteNode(paste))]);
    },
    { discrete: true, tag: HISTORY_PUSH_TAG },
  );
  return true;
}
