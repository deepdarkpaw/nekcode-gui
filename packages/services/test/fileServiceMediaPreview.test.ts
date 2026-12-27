import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { isMediaPreviewTooLargeError, MEDIA_PREVIEW_HARD_MAX_BYTES } from "@zcode/shared";
import type { IFileService } from "../src/file/file.js";
import { createFileService } from "../src/file/fileService.js";
import { createMediaPreviewService } from "../src/media-preview/mediaPreview.js";

const TMP_ROOT = fileURLToPath(new URL("../../../.tmp/", import.meta.url));

test("readMediaPreview returns bounded payload metadata", async () => {
  await mkdir(TMP_ROOT, { recursive: true });
  const rootPath = await mkdtemp(join(TMP_ROOT, "media-preview-"));
  const filePath = join(rootPath, "sample.png");
  try {
    await writeFile(filePath, Buffer.from("preview"));
    const preview = await createFileService().readMediaPreview({
      path: filePath,
      maxBytes: 64,
    });

    assert.equal(preview.totalBytes, 7);
    assert.equal(preview.dataBase64, Buffer.from("preview").toString("base64"));
    assert.equal(preview.mediaType, "image/png");
  } finally {
    await rm(rootPath, { recursive: true, force: true });
  }
});

test("readMediaPreview reports a stable structured limit error", async () => {
  await mkdir(TMP_ROOT, { recursive: true });
  const rootPath = await mkdtemp(join(TMP_ROOT, "media-preview-limit-"));
  const filePath = join(rootPath, "large.mp4");
  try {
    await writeFile(filePath, Buffer.alloc(16, 1));
    await assert.rejects(
      createFileService().readMediaPreview({ path: filePath, maxBytes: 8 }),
      (error: unknown) => {
        assert.equal(isMediaPreviewTooLargeError(error), true);
        if (!isMediaPreviewTooLargeError(error)) return false;
        assert.deepEqual(error.details, { totalBytes: 16, maxBytes: 8 });
        assert.ok(!(error instanceof Error) || !error.message.includes(filePath));
        return true;
      },
    );
  } finally {
    await rm(rootPath, { recursive: true, force: true });
  }
});

test("media preview preparation keeps the same structured limit contract", async () => {
  const filePath = "/workspace/large.mp4";
  const fileService = {
    stat: async () => ({ path: filePath, type: "file" as const, size: 16 }),
    readMediaPreview: async () => {
      throw new Error("readMediaPreview should not be called after the stat limit check");
    },
  } as unknown as IFileService;
  const mediaPreviewService = createMediaPreviewService({
    fileService,
    inlineMaxBytes: 8,
  });

  await assert.rejects(
    mediaPreviewService.prepare({ path: filePath, expectedKind: "video" }),
    (error: unknown) => {
      assert.equal(isMediaPreviewTooLargeError(error), true);
      if (!isMediaPreviewTooLargeError(error)) return false;
      assert.deepEqual(error.details, { totalBytes: 16, maxBytes: 8 });
      return true;
    },
  );
});

test("readMediaPreview clamps caller limits to the hard inline cap", async () => {
  await mkdir(TMP_ROOT, { recursive: true });
  const rootPath = await mkdtemp(join(TMP_ROOT, "media-preview-hard-cap-"));
  const filePath = join(rootPath, "large.webm");
  try {
    await writeFile(filePath, Buffer.alloc(MEDIA_PREVIEW_HARD_MAX_BYTES + 1, 1));
    await assert.rejects(
      createFileService().readMediaPreview({ path: filePath, maxBytes: Number.MAX_SAFE_INTEGER }),
      (error: unknown) => {
        assert.equal(isMediaPreviewTooLargeError(error), true);
        if (!isMediaPreviewTooLargeError(error)) return false;
        assert.equal(error.details.maxBytes, MEDIA_PREVIEW_HARD_MAX_BYTES);
        assert.equal(error.details.totalBytes, MEDIA_PREVIEW_HARD_MAX_BYTES + 1);
        return true;
      },
    );
  } finally {
    await rm(rootPath, { recursive: true, force: true });
  }
});
