import { randomUUID, createHash } from "node:crypto";
import mongoose from "mongoose";
const schema = new mongoose.Schema({
  key: { type: String, unique: true, required: true },
  employeeId: { type: String, required: true, index: true },
  contentType: { type: String, required: true },
  sha256: { type: String, required: true },
  bytes: { type: Buffer, required: true }
}, { timestamps: true });
const Receipt = mongoose.models.Receipt || mongoose.model("Receipt", schema);
export function detectType(bytes) {
  if (bytes.subarray(0, 3).equals(Buffer.from([255,216,255]))) return "image/jpeg";
  if (bytes.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10]))) return "image/png";
  if (bytes.subarray(0, 5).toString() === "%PDF-") return "application/pdf";
  return null;
}
export async function saveReceipt(employeeId, bytes) {
  if (!Buffer.isBuffer(bytes) || !bytes.length || bytes.length > 10 * 1024 * 1024) throw new Error("Invalid receipt size");
  const contentType = detectType(bytes);
  if (!contentType) throw new Error("Unsupported receipt file");
  const receipt = await Receipt.create({ key: randomUUID(), employeeId, contentType, bytes,
    sha256: createHash("sha256").update(bytes).digest("hex") });
  return { receiptKey: receipt.key, contentType };
}
export const findOwnedReceipt = (key, employeeId) => Receipt.exists({ key, employeeId });
export const initializeReceiptStorage = () => Receipt.init();
export const getReceipt = key => Receipt.findOne({ key });
