// @vitest-environment happy-dom
import {
  $createParagraphNode,
  $createTextNode,
  $getRoot,
  $nodesOfType,
  createEditor,
} from "lexical";
import { expect, it } from "vitest";
import { $getPromptMarkdown, MissingPasteSource } from "@/mentions/promptSerialization.js";
import { FoldedPasteNode, insertFoldedPaste } from "./FoldedPasteNode.js";
import { clearFoldedPastes } from "@/v4/composer/largePaste.js";

it("inserts at the selection and restores just that chip after serializing a draft", () => {
  const scope = "test-card";
  const editor = createEditor({
    nodes: [FoldedPasteNode],
    onError(e) {
      throw e;
    },
  });
  const makeLabel = () => "Paste #1";
  const original = "Paste #1\n".repeat(300);
  const draftText = "Paste #1 before|after";
  const read = () => editor.getEditorState().read(() => $getPromptMarkdown($getRoot(), true));
  try {
    editor.update(
      () => {
        const node = $createTextNode(draftText);
        $getRoot().append($createParagraphNode().append(node));
        const at = draftText.indexOf("|");
        node.select(at, at + 1);
      },
      { discrete: true },
    );
    expect(insertFoldedPaste(editor, scope, original, makeLabel)).toBe(true);
    expect(read()).toBe(`Paste #1 before${original}after`);
    const json = JSON.stringify(editor.getEditorState().toJSON());
    expect(json).not.toContain(original.slice(0, 100));
    editor.setEditorState(editor.parseEditorState(json));
    expect(read()).toBe(`Paste #1 before${original}after`);
    clearFoldedPastes(scope);
    expect(read).toThrow(MissingPasteSource);
    editor.update(
      () => {
        $nodesOfType(FoldedPasteNode)[0]!.remove();
      },
      { discrete: true },
    );
    expect(read()).toBe("Paste #1 beforeafter");
  } finally {
    clearFoldedPastes(scope);
  }
});
