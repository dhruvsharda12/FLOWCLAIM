import { Router } from "express";
import multer from "multer";
import authMiddleware from "../../middleware/authMiddleware.js";
import { saveReceipt } from "../../integrations/s3/storage.js";
const router = Router();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 10 * 1024 * 1024, files: 1, fields: 0 } });
router.use(authMiddleware);
router.post("/upload", upload.single("file"), async (req, res) => {
  if (req.user.role !== "employee") return res.status(403).json({ message: "Employee role required" });
  if (!req.file) return res.status(400).json({ message: "Receipt file required" });
  try {
    const data = await saveReceipt(req.user.employeeId, req.file.buffer);
    return res.status(201).json({ success: true, data });
  } catch (err) {
    if (["Invalid receipt size", "Unsupported receipt file"].includes(err.message)) return res.status(400).json({ message: err.message });
    return res.status(503).json({ message: "Receipt storage unavailable" });
  }
});
router.use((err, req, res, next) => {
  if (err instanceof multer.MulterError) return res.status(400).json({ message: "Invalid upload or file exceeds size limit" });
  next(err);
});
export default router;
