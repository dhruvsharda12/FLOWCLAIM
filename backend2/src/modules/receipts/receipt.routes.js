import { Router } from "express";
import multer from "multer";
import authMiddleware from "../../middleware/authMiddleware.js";
import { saveReceipt, getReceipt } from "../../integrations/s3/storage.js";
import Claim from "../claims/claim.model.js";
import pool from "../../config/postgresql.js";
const router = Router();
const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 10 * 1024 * 1024,
    files: 1,
    fields: 0
  }
});
router.use(authMiddleware);
router.get("/:key", async (req, res) => {
  const receipt = await getReceipt(req.params.key);
  if (!receipt) return res.sendStatus(404);
  let allowed = receipt.employeeId === req.user.employeeId;
  if (!allowed && req.user.role === "manager") {
    const q = await pool.query("SELECT 1 FROM users WHERE employee_id=$1 AND manager_employee_id=$2 AND is_active=true", [receipt.employeeId, req.user.employeeId]);
    const c = await Claim.exists({
      receiptKey: req.params.key,
      employeeId: receipt.employeeId,
      status: {
        $in: ["NEEDS_REVIEW", "POSSIBLE_DUPLICATE"]
      }
    });
    allowed = !!q.rowCount && !!c;
  }
  if (!allowed) return res.sendStatus(404);
  res.set({
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    "Content-Disposition": "attachment"
  });
  res.type(receipt.contentType).send(Buffer.from(receipt.bytes));
});
router.post("/upload", upload.single("file"), async (req, res) => {
  if (req.user.role !== "employee") return res.status(403).json({
    message: "Employee role required"
  });
  if (!req.file) return res.status(400).json({
    message: "Receipt file required"
  });
  try {
    const data = await saveReceipt(req.user.employeeId, req.file.buffer);
    return res.status(201).json({
      success: true,
      data
    });
  } catch (err) {
    if (["Invalid receipt size", "Unsupported receipt file"].includes(err.message)) return res.status(400).json({
      message: err.message
    });
    return res.status(503).json({
      message: "Receipt storage unavailable"
    });
  }
});
router.use((err, req, res, next) => {
  if (err instanceof multer.MulterError) return res.status(400).json({
    message: "Invalid upload or file exceeds size limit"
  });
  next(err);
});
export default router;
