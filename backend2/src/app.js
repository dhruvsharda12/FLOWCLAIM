import express from "express";
import cors from "cors";
import env from "./config/env.js";
import router from "./routes/index.js";
import internalRouter from "./routes/internal.routes.js";
const app = express();
app.disable("x-powered-by");
app.set("trust proxy", env.TRUST_PROXY_HOPS);
app.use(cors({
  origin: env.FRONTEND_URL
}));
app.use(express.json({
  limit: "1mb"
}));
app.use("/api", router);
app.use("/internal", internalRouter);
app.get("/health", (_req, res) => res.json({
  success: true
}));
app.use((_req, res) => res.status(404).json({
  message: "Route not found"
}));
app.use((err, _req, res, _next) => {
  console.error("API failure:", err.message);
  res.status(500).json({
    message: "Operation failed"
  });
});
export default app;
