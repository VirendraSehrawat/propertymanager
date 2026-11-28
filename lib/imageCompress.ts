/**
 * Shrink phone photos in the browser before upload (§4.2 of
 * `docs/EMPLOYEE_WORKFLOW_IMPROVEMENTS.md`). A 12 MP receipt photo is 3–6 MB;
 * at 1600 px / JPEG 0.7 it is ~200–400 KB and still readable, which matters on
 * mobile data. Anything that can't be decoded (PDF, HEIC on most browsers,
 * video) or wouldn't get smaller is uploaded unchanged.
 */

export const MAX_DIMENSION = 1600;
export const JPEG_QUALITY = 0.7;
/** Files at or below this size are already small enough. */
export const MIN_COMPRESS_BYTES = 300 * 1024;

const COMPRESSIBLE = /^image\/(jpeg|jpg|png|webp)$/i;

/** Size that fits inside `max` × `max`, keeping the aspect ratio; never upscales. */
export function fitWithin(width: number, height: number, max = MAX_DIMENSION): { width: number; height: number } {
    if (width <= max && height <= max) return { width, height };
    const scale = max / Math.max(width, height);
    return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

export function shouldCompress(file: { type: string; size: number }): boolean {
    return COMPRESSIBLE.test(file.type) && file.size > MIN_COMPRESS_BYTES;
}

/** `receipt.png` → `receipt.jpg` */
export function jpegName(name: string): string {
    const base = name.replace(/\.[^./\\]+$/, "");
    return `${base || "photo"}.jpg`;
}

/**
 * Returns a smaller JPEG copy of `file`, or `file` itself when it can't or
 * needn't be compressed. Never throws: a failed compression just uploads the original.
 */
export async function compressImage(file: File, opts: { maxDimension?: number; quality?: number } = {}): Promise<File> {
    if (!shouldCompress(file)) return file;
    if (typeof document === "undefined" || typeof createImageBitmap !== "function") return file;
    try {
        const bitmap = await createImageBitmap(file);
        const { width, height } = fitWithin(bitmap.width, bitmap.height, opts.maxDimension ?? MAX_DIMENSION);
        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext("2d");
        if (!ctx) { bitmap.close?.(); return file; }
        // JPEG has no transparency: paint white first so transparent PNGs don't turn black.
        ctx.fillStyle = "#fff";
        ctx.fillRect(0, 0, width, height);
        ctx.drawImage(bitmap, 0, 0, width, height);
        bitmap.close?.();
        const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, "image/jpeg", opts.quality ?? JPEG_QUALITY));
        if (!blob || blob.size >= file.size) return file;
        return new File([blob], jpegName(file.name), { type: "image/jpeg", lastModified: file.lastModified });
    } catch {
        return file;
    }
}
