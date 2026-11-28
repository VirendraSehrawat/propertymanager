// @vitest-environment jsdom
/** §4.2: phone photos are shrunk before upload; anything else goes up unchanged. */
import { describe, it, expect, vi, afterEach } from "vitest";
import { compressImage, fitWithin, jpegName, shouldCompress, MIN_COMPRESS_BYTES } from "@/lib/imageCompress";

const fileOf = (bytes: number, type: string, name = "IMG_1.png") => new File([new Uint8Array(bytes)], name, { type });

describe("fitWithin", () => {
    it("scales the long side down to the limit and keeps the ratio", () => {
        expect(fitWithin(4000, 3000, 1600)).toEqual({ width: 1600, height: 1200 });
        expect(fitWithin(3000, 4000, 1600)).toEqual({ width: 1200, height: 1600 });
    });
    it("never upscales", () => {
        expect(fitWithin(800, 600, 1600)).toEqual({ width: 800, height: 600 });
    });
});

describe("shouldCompress / jpegName", () => {
    it("only compresses large JPEG / PNG / WebP photos", () => {
        expect(shouldCompress({ type: "image/jpeg", size: MIN_COMPRESS_BYTES + 1 })).toBe(true);
        expect(shouldCompress({ type: "image/png", size: 5_000_000 })).toBe(true);
        expect(shouldCompress({ type: "image/jpeg", size: MIN_COMPRESS_BYTES })).toBe(false);
        expect(shouldCompress({ type: "application/pdf", size: 5_000_000 })).toBe(false);
        expect(shouldCompress({ type: "image/heic", size: 5_000_000 })).toBe(false);
        expect(shouldCompress({ type: "video/mp4", size: 5_000_000 })).toBe(false);
    });
    it("renames to .jpg", () => {
        expect(jpegName("receipt.PNG")).toBe("receipt.jpg");
        expect(jpegName("bill.final.webp")).toBe("bill.final.jpg");
        expect(jpegName("noext")).toBe("noext.jpg");
    });
});

describe("compressImage", () => {
    const realCreate = globalThis.createImageBitmap;
    afterEach(() => {
        globalThis.createImageBitmap = realCreate;
        vi.restoreAllMocks();
    });

    function stubCanvas(blobSize: number) {
        const drawImage = vi.fn();
        const ctx = { fillStyle: "", fillRect: vi.fn(), drawImage };
        vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(ctx as unknown as CanvasRenderingContext2D);
        const toBlob = vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation(function (cb: BlobCallback) {
            cb(new Blob([new Uint8Array(blobSize)], { type: "image/jpeg" }));
        });
        return { drawImage, toBlob };
    }

    it("returns a smaller 1600 px JPEG for a big photo", async () => {
        globalThis.createImageBitmap = vi.fn(async () => ({ width: 4000, height: 3000, close: vi.fn() })) as unknown as typeof createImageBitmap;
        const { drawImage, toBlob } = stubCanvas(250_000);
        const out = await compressImage(fileOf(4_000_000, "image/png"));
        expect(out.type).toBe("image/jpeg");
        expect(out.name).toBe("IMG_1.jpg");
        expect(out.size).toBe(250_000);
        expect(drawImage).toHaveBeenCalledWith(expect.anything(), 0, 0, 1600, 1200);
        expect(toBlob).toHaveBeenCalledWith(expect.any(Function), "image/jpeg", 0.7);
    });

    it("keeps the original when the result wouldn't be smaller", async () => {
        globalThis.createImageBitmap = vi.fn(async () => ({ width: 1000, height: 800, close: vi.fn() })) as unknown as typeof createImageBitmap;
        stubCanvas(600_000);
        const f = fileOf(500_000, "image/jpeg");
        expect(await compressImage(f)).toBe(f);
    });

    it("uploads the original when the photo can't be decoded (never throws)", async () => {
        globalThis.createImageBitmap = vi.fn(async () => { throw new Error("cannot decode"); }) as unknown as typeof createImageBitmap;
        const f = fileOf(4_000_000, "image/jpeg");
        expect(await compressImage(f)).toBe(f);
    });

    it("leaves PDFs and small images alone", async () => {
        globalThis.createImageBitmap = vi.fn() as unknown as typeof createImageBitmap;
        const pdf = fileOf(4_000_000, "application/pdf", "bill.pdf");
        const small = fileOf(1000, "image/jpeg");
        expect(await compressImage(pdf)).toBe(pdf);
        expect(await compressImage(small)).toBe(small);
        expect(globalThis.createImageBitmap).not.toHaveBeenCalled();
    });
});
