// What may be uploaded to a Logistics record. The type is read from the bytes; the name and the declared type are the
// uploader's word and only ever checked against it.
import { IMAGE_MIME, imageKindFromBytes } from "@/lib/imageSniff";

export const FILE_BUCKET = "logistics-files";
export const FILE_MAX_BYTES = 8 * 1024 * 1024;
export const FILE_OBJECTS = { delivery: "deliveries", goods_receipt: "goods_receipts", stock_count: "stock_counts" } as const;
export type FileObject = keyof typeof FILE_OBJECTS;
export const FILE_KINDS = ["pod_photo", "pod_signature", "damage_photo", "attachment"] as const;
export type FileKind = (typeof FILE_KINDS)[number];

export function sniffUpload(bytes: Uint8Array, name: string): { mime: string; ext: string } | { error: string } {
  if (bytes.length === 0) return { error: "The file is empty" };
  if (bytes.length > FILE_MAX_BYTES) return { error: "The file is larger than 8 MB" };
  const image = imageKindFromBytes(bytes);
  const pdf = bytes.length > 4 && String.fromCharCode(...bytes.slice(0, 5)) === "%PDF-";
  if (!image && !pdf) return { error: "Only PNG, JPEG, WebP and PDF files can be added" };
  if (pdf !== /\.pdf$/i.test(name) && /\.[a-z0-9]{2,5}$/i.test(name)) return { error: "The file does not match its name" };
  return image ? { mime: IMAGE_MIME[image], ext: image === "jpeg" ? "jpg" : image } : { mime: "application/pdf", ext: "pdf" };
}
