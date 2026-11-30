import "dotenv/config";
import http from "node:http";
import express from "express";
import cors from "cors";
import helmet from "helmet";
import { rateLimit } from "express-rate-limit";
import { Server } from "socket.io";
import { createAuthMiddleware, createApiRouter } from "./routes.js";
import { verifyToken } from "./auth.js";
import { initializeDatabase, pool } from "./db.js";
import { attachSignaling } from "./socket.js";

const required = ["DATABASE_URL", "JWT_SECRET"];
for (const name of required) {
  if (!process.env[name]) throw new Error(`${name} must be configured.`);
}
if (process.env.JWT_SECRET.length < 32) {
  throw new Error("JWT_SECRET must be at least 32 characters.");
}
if (!process.env.SARVAM_API_KEY) {
  console.warn("SARVAM_API_KEY is not set; starting without speech transcription and translation.");
}

await initializeDatabase();

const app = express();
const httpServer = http.createServer(app);
const io = new Server(httpServer, {
  cors: { origin: "*", methods: ["GET", "POST"] },
  maxHttpBufferSize: 1e6,
});

app.disable("x-powered-by");
app.use(helmet());
app.use(cors());
app.use(express.json({ limit: "16kb" }));

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 30,
  standardHeaders: "draft-7",
  legacyHeaders: false,
});
app.use("/api/auth", authLimiter);
app.use("/api", createAuthMiddleware(verifyToken));

const signaling = attachSignaling(io);
app.use("/api", createApiRouter(signaling));

app.get("/health", (_req, res) => res.json({ status: "ok" }));
app.use((error, _req, res, _next) => {
  console.error("Request failed:", error);
  res.status(500).json({ message: "An unexpected server error occurred." });
});

const port = Number(process.env.PORT ?? 4000);
httpServer.listen(port, "0.0.0.0", () => {
  console.log(`Vaanee signaling/API server listening on port ${port}`);
});

async function shutdown() {
  io.close();
  httpServer.close();
  await pool.end();
}

process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
