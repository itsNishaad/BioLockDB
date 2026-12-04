import express from "express";
import cors from "cors";
import { config } from "./config.js";
import { assertRestrictedRole, pool } from "./db.js";
import { HttpError, fromDatabaseError } from "./lib/errors.js";
import accessRoutes from "./routes/access.js";
import adminRoutes from "./routes/admin.js";
import authRoutes from "./routes/auth.js";
import dashboardRoutes from "./routes/dashboard.js";
import recordRoutes from "./routes/records.js";
import userRoutes from "./routes/users.js";
import webauthnRoutes from "./routes/webauthn.js";

const app = express();
app.disable("x-powered-by");
app.use(cors({ origin: config.frontendOrigin, allowedHeaders: ["Content-Type", "Authorization", "X-Biometric-Authorization"] }));
app.use(express.json({ limit: "32kb" }));
app.use((_req, res, next) => {
  // API responses can contain protected data; never cache them.
  res.set({
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "no-referrer",
  });
  next();
});

app.get("/api/health", async (_req, res) => {
  try {
    await pool.query("SELECT 1");
    res.json({ status: "ok", service: "BioLockDB API", database: "connected" });
  } catch {
    res.status(503).json({ status: "error", service: "BioLockDB API", database: "unavailable" });
  }
});

app.use("/api/auth", authRoutes);
app.use("/api/dashboard", dashboardRoutes);
app.use("/api/records", recordRoutes);
app.use("/api/access", accessRoutes);
app.use("/api/webauthn", webauthnRoutes);
app.use("/api/users", userRoutes);
app.use("/api/admin", adminRoutes);

app.use("/api", (_req, _res, next) => next(new HttpError(404, "Endpoint not found.")));

// eslint-disable-next-line no-unused-vars
app.use((err, _req, res, _next) => {
  if (err?.type === "entity.parse.failed") err = new HttpError(400, "The request body is not valid JSON.");
  if (err?.type === "entity.too.large") err = new HttpError(413, "The request body is too large.");
  const mapped = err instanceof HttpError ? err : fromDatabaseError(err);
  if (!mapped) {
    console.error(err);
    return res.status(500).json({
      error: config.production ? "Unexpected server error." : `Unexpected server error: ${err.message}`,
    });
  }
  if (mapped.status >= 500) console.error(err);
  if (mapped.retryAfter) res.set("Retry-After", String(mapped.retryAfter));
  res.status(mapped.status).json({ error: mapped.message, ...(mapped.code ? { code: mapped.code } : {}) });
});

const role = await assertRestrictedRole();
app.listen(config.port, () => console.log(`BioLockDB API listening on ${config.port} (database role: ${role})`));
