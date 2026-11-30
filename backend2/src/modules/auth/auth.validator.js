
import { z } from "zod";

export const registerSchema = z.object({
  name: z.string().trim().min(2, "Name must contain at least 2 characters").max(255),
  email: z.string().trim().email("Enter a valid email"),
  password: z.string().min(8, "Password must contain at least 8 characters").refine(v=>Buffer.byteLength(v,"utf8")<=72,"Password must be at most 72 UTF-8 bytes"),
  employeeId: z.string().trim().min(1, "Employee ID is required").max(64),
  department: z.string().trim().max(100).optional().default("General")
});

export const loginSchema = z.object({
  email: z.string().trim().email("Enter a valid email"),
  password: z.string().min(1, "Password is required")
});

export const forgotPasswordSchema = z.object({
  email: z.string().trim().email("Enter a valid email")
});

export const resetPasswordSchema = z.object({
  password: z.string().min(8, "New password must contain at least 8 characters").refine(v=>Buffer.byteLength(v,"utf8")<=72,"Password must be at most 72 UTF-8 bytes")
});
