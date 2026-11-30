
import dotenv from "dotenv";
import { z } from "zod";

dotenv.config();

const envSchema = z.object({
    PORT: z.coerce.number().default(5000),
    BIND_HOST: z.string().min(1).optional(),
    MAIL_ENABLED: z.enum(["true", "false"]).default("true"),
    TRUST_PROXY_HOPS: z.coerce.number().int().min(0).max(1).default(0),

    MONGO_URI: z.string().min(1, "MONGO_URI is required"),
    DATABASE_URL: z.string().min(1, "DATABASE_URL is required"),
    REDIS_URL: z.string().min(1, "REDIS_URL is required"),

    JWT_SECRET: z.string().min(32, "JWT_SECRET must be at least 32 characters"),
    INTERNAL_API_TOKEN: z.string().min(32, "INTERNAL_API_TOKEN must be at least 32 characters"),
    JWT_EXPIRES_IN: z.string().default("1d"),

    EMAIL_USER: z.string().email("Valid EMAIL_USER is required"),
    EMAIL_PASS: z.string().min(1, "EMAIL_PASS is required"),
    FRONTEND_URL: z.string().url("Valid FRONTEND_URL is required")
});

const result = envSchema.safeParse(process.env);

if (!result.success) {
    console.error("Invalid environment variables:");
    console.error(result.error.flatten().fieldErrors);
    process.exit(1);
}

const env = result.data;

export default env;
