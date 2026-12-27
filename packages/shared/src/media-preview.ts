/** Assistant/workspace media preview formats shared by renderer and Host. */
export type MediaPreviewKind = "audio" | "video";

/** Hard cap for inline media payloads. Streaming preview paths have their own bounded policy. */
export const MEDIA_PREVIEW_HARD_MAX_BYTES = 8 * 1024 * 1024;
export const MEDIA_PREVIEW_TOO_LARGE_ERROR_CODE = "MEDIA_PREVIEW_TOO_LARGE" as const;

export interface MediaPreviewTooLargeDetails {
  totalBytes: number;
  maxBytes: number;
}

export interface MediaPreviewTooLargeErrorShape {
  code: typeof MEDIA_PREVIEW_TOO_LARGE_ERROR_CODE;
  details: MediaPreviewTooLargeDetails;
}

/**
 * Stable, RPC-safe discriminator for inline media preview limits.
 * Do not make UI copy depend on the transport error message: RPC may preserve only
 * the structured error fields and the message can vary between host versions.
 */
export function isMediaPreviewTooLargeError(
  error: unknown,
): error is MediaPreviewTooLargeErrorShape {
  if (typeof error !== "object" || error === null) {
    return false;
  }

  const record = error as Record<string, unknown>;
  if (record.code !== MEDIA_PREVIEW_TOO_LARGE_ERROR_CODE) {
    return false;
  }

  const details = record.details;
  if (typeof details !== "object" || details === null) {
    return false;
  }

  const detailRecord = details as Record<string, unknown>;
  return (
    Number.isFinite(detailRecord.totalBytes) &&
    Number.isFinite(detailRecord.maxBytes) &&
    Number(detailRecord.totalBytes) >= 0 &&
    Number(detailRecord.maxBytes) > 0
  );
}

export function createMediaPreviewTooLargeError(
  details: MediaPreviewTooLargeDetails,
): Error & MediaPreviewTooLargeErrorShape {
  const error = new Error("Media preview exceeds the configured size limit") as Error &
    MediaPreviewTooLargeErrorShape;
  error.name = "MediaPreviewTooLargeError";
  error.code = MEDIA_PREVIEW_TOO_LARGE_ERROR_CODE;
  error.details = {
    totalBytes: Math.max(0, Math.trunc(details.totalBytes)),
    maxBytes: Math.max(1, Math.trunc(details.maxBytes)),
  };
  return error;
}

export interface MediaPreviewFormat {
  extension: string;
  kind: MediaPreviewKind;
  mediaType: string;
}

export const MEDIA_PREVIEW_FORMATS: readonly MediaPreviewFormat[] = [
  { extension: ".mp4", kind: "video", mediaType: "video/mp4" },
  { extension: ".mov", kind: "video", mediaType: "video/quicktime" },
  { extension: ".webm", kind: "video", mediaType: "video/webm" },
  { extension: ".m4v", kind: "video", mediaType: "video/x-m4v" },
  { extension: ".mp3", kind: "audio", mediaType: "audio/mpeg" },
  { extension: ".wav", kind: "audio", mediaType: "audio/wav" },
  { extension: ".m4a", kind: "audio", mediaType: "audio/mp4" },
  { extension: ".ogg", kind: "audio", mediaType: "audio/ogg" },
  { extension: ".opus", kind: "audio", mediaType: "audio/opus" },
  { extension: ".flac", kind: "audio", mediaType: "audio/flac" },
  { extension: ".weba", kind: "audio", mediaType: "audio/webm" },
];

export function getMediaPreviewFormat(path: string): MediaPreviewFormat | null {
  const normalizedPath = path.replace(/\\/g, "/").toLowerCase();
  return MEDIA_PREVIEW_FORMATS.find(({ extension }) => normalizedPath.endsWith(extension)) ?? null;
}
