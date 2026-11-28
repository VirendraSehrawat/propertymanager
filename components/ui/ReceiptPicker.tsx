"use client";

import { useEffect, useMemo, useRef } from "react";

interface ReceiptPickerProps {
    file: File | null;
    onChange: (file: File | null) => void;
    /** A receipt already saved (editing): shown until replaced. */
    currentUrl?: string;
    /** Allow PDFs from "Choose file" (the camera button is always photo only). */
    allowPdf?: boolean;
    label?: string;
}

const btn = "flex-1 min-h-11 rounded-lg border text-xs font-bold transition";

/**
 * Receipt input for phones (§4.2): **📷 Take photo** opens the rear camera
 * straight away (`capture="environment"`), **🖼 Choose file** opens the
 * gallery / files. Shows a thumbnail of the picked image before saving.
 * Images are shrunk on upload by `useUploadWithProgress`.
 */
export function ReceiptPicker({ file, onChange, currentUrl, allowPdf = true, label = "Receipt photo (optional)" }: ReceiptPickerProps) {
    const cameraRef = useRef<HTMLInputElement>(null);
    const fileRef = useRef<HTMLInputElement>(null);

    const previewUrl = useMemo(
        () => (file && file.type.startsWith("image/") && typeof URL.createObjectURL === "function" ? URL.createObjectURL(file) : null),
        [file],
    );
    useEffect(() => () => { if (previewUrl) URL.revokeObjectURL(previewUrl); }, [previewUrl]);

    const pick = (e: React.ChangeEvent<HTMLInputElement>) => {
        onChange(e.target.files?.[0] || null);
        e.target.value = ""; // picking the same file again still fires onChange
    };

    return (
        <div>
            <p className="block text-xs font-bold text-gray-500 uppercase mb-1">{label}</p>
            <div className="flex gap-2">
                <button type="button" onClick={() => cameraRef.current?.click()} className={`${btn} bg-amber-50 border-amber-200 text-amber-800 hover:bg-amber-100`}>📷 Take photo</button>
                <button type="button" onClick={() => fileRef.current?.click()} className={`${btn} bg-gray-50 border-gray-200 text-gray-700 hover:bg-gray-100`}>🖼 Choose file</button>
            </div>
            <input ref={cameraRef} data-testid="receipt-camera" type="file" accept="image/*" capture="environment" onChange={pick} className="hidden" />
            <input ref={fileRef} data-testid="receipt-file" type="file" accept={allowPdf ? "image/*,.pdf,application/pdf" : "image/*"} onChange={pick} className="hidden" />

            {file ? (
                <div className="mt-2 flex items-center gap-2 bg-gray-50 border border-gray-200 rounded-lg p-2">
                    {previewUrl
                        // eslint-disable-next-line @next/next/no-img-element -- local blob: preview, nothing for next/image to optimise
                        ? <img src={previewUrl} alt="Receipt preview" className="w-14 h-14 object-cover rounded border border-gray-200" />
                        : <span className="w-14 h-14 flex items-center justify-center rounded border border-gray-200 bg-white text-xl">📄</span>}
                    <span className="text-[11px] text-gray-600 truncate flex-1">{file.name}</span>
                    <button type="button" onClick={() => onChange(null)} className="text-xs text-red-600 hover:text-red-800 font-bold px-2 min-h-11">✕ Remove</button>
                </div>
            ) : currentUrl ? (
                <p className="mt-2 text-[11px] text-gray-600">
                    Current: <a href={currentUrl} target="_blank" rel="noopener noreferrer" className="text-blue-600 hover:underline">📎 Receipt</a> — pick a new one to replace it.
                </p>
            ) : null}
        </div>
    );
}
