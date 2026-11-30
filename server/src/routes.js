import { Router } from "express";
import { pool } from "./db.js";
import {
  createToken,
  hashPassword,
  isValidUserId,
  normalizeUserId,
  verifyPassword,
} from "./auth.js";

export const SPEECH_LANGUAGES = [
  "en-IN",
  "hi-IN",
  "ta-IN",
  "te-IN",
  "ml-IN",
  "kn-IN",
  "bn-IN",
  "mr-IN",
  "gu-IN",
  "pa-IN",
  "or-IN",
  "en-US",
  "es-ES",
  "fr-FR",
  "de-DE",
  "it-IT",
  "ja-JP",
  "ko-KR",
  "pt-BR",
  "ru-RU",
  "zh-CN",
];

export function createApiRouter({ isOnline }) {
  const router = Router();

  router.post("/auth/register", async (req, res, next) => {
    try {
      const { userId, name, password } = req.body ?? {};
      if (!isValidUserId(userId)) {
        return res.status(400).json({ message: "userId must start with @ and contain 4–31 letters, numbers, or underscores." });
      }
      if (typeof name !== "string" || name.trim().length < 1 || name.trim().length > 80) {
        return res.status(400).json({ message: "Name must be between 1 and 80 characters." });
      }
      if (typeof password !== "string" || password.length < 10 || password.length > 128) {
        return res.status(400).json({ message: "Password must be between 10 and 128 characters." });
      }

      const normalizedId = normalizeUserId(userId);
      const passwordHash = await hashPassword(password);
      const result = await pool.query(
        `INSERT INTO users (user_id, name, password_hash)
         VALUES ($1, $2, $3)
         RETURNING id, user_id, name, default_language`,
        [normalizedId, name.trim(), passwordHash],
      );
      const user = result.rows[0];
      return res.status(201).json({ token: createToken(user), user: publicUser(user, false) });
    } catch (error) {
      if (error.code === "23505") {
        return res.status(409).json({ message: "That userId is already registered." });
      }
      return next(error);
    }
  });

  router.post("/auth/login", async (req, res, next) => {
    try {
      const { userId, password } = req.body ?? {};
      if (!isValidUserId(userId) || typeof password !== "string") {
        return res.status(400).json({ message: "Enter a valid userId and password." });
      }
      const result = await pool.query(
        "SELECT id, user_id, name, password_hash, default_language FROM users WHERE user_id = $1",
        [normalizeUserId(userId)],
      );
      const user = result.rows[0];
      if (!user || !(await verifyPassword(password, user.password_hash))) {
        return res.status(401).json({ message: "Incorrect userId or password." });
      }
      return res.json({
        token: createToken(user),
        user: publicUser(user, isOnline(user.user_id)),
      });
    } catch (error) {
      return next(error);
    }
  });

  router.get("/me", authenticate, (req, res) => {
    res.json({ user: publicUser(req.user, isOnline(req.user.user_id)) });
  });

  router.patch("/me", authenticate, async (req, res, next) => {
    try {
      const { defaultLanguage } = req.body ?? {};
      if (!SPEECH_LANGUAGES.includes(defaultLanguage)) {
        return res.status(400).json({ message: "Choose a supported speech language." });
      }
      const result = await pool.query(
        "UPDATE users SET default_language = $1 WHERE id = $2 RETURNING id, user_id, name, default_language",
        [defaultLanguage, req.user.id],
      );
      return res.json({ user: publicUser(result.rows[0], isOnline(req.user.user_id)) });
    } catch (error) {
      return next(error);
    }
  });

  router.get("/users/search", authenticate, async (req, res, next) => {
    try {
      const query = typeof req.query.q === "string" ? req.query.q.trim().toLowerCase() : "";
      if (query.length < 2 || query.length > 32) {
        return res.status(400).json({ message: "Search query must be between 2 and 32 characters." });
      }
      const result = await pool.query(
        `SELECT user_id, name FROM users
         WHERE user_id LIKE $1 AND id <> $2
         ORDER BY user_id
         LIMIT 20`,
        [`%${escapeLike(query)}%`, req.user.id],
      );
      return res.json({
        users: result.rows.map((user) => ({
          userId: user.user_id,
          name: user.name,
          online: isOnline(user.user_id),
        })),
      });
    } catch (error) {
      return next(error);
    }
  });

  router.get("/contacts", authenticate, async (req, res, next) => {
    try {
      const result = await pool.query(
        `SELECT u.user_id, u.name, u.last_seen
         FROM contacts c
         JOIN users u ON u.id = c.contact_id
         WHERE c.owner_id = $1
         ORDER BY u.name`,
        [req.user.id],
      );
      return res.json({
        contacts: result.rows.map((contact) => ({
          userId: contact.user_id,
          name: contact.name,
          online: isOnline(contact.user_id),
          lastSeen: contact.last_seen,
        })),
      });
    } catch (error) {
      return next(error);
    }
  });

  router.post("/contacts", authenticate, async (req, res, next) => {
    try {
      const { userId } = req.body ?? {};
      if (!isValidUserId(userId)) {
        return res.status(400).json({ message: "Enter a valid userId." });
      }
      const contact = await pool.query("SELECT id FROM users WHERE user_id = $1", [normalizeUserId(userId)]);
      if (!contact.rowCount) return res.status(404).json({ message: "User not found." });
      if (String(contact.rows[0].id) === String(req.user.id)) {
        return res.status(400).json({ message: "You cannot add yourself as a contact." });
      }
      await pool.query(
        "INSERT INTO contacts (owner_id, contact_id) VALUES ($1, $2) ON CONFLICT DO NOTHING",
        [req.user.id, contact.rows[0].id],
      );
      return res.status(201).json({ success: true });
    } catch (error) {
      return next(error);
    }
  });

  router.delete("/contacts/:userId", authenticate, async (req, res, next) => {
    try {
      if (!isValidUserId(req.params.userId)) {
        return res.status(400).json({ message: "Enter a valid userId." });
      }
      await pool.query(
        `DELETE FROM contacts c USING users u
         WHERE c.owner_id = $1 AND c.contact_id = u.id AND u.user_id = $2`,
        [req.user.id, normalizeUserId(req.params.userId)],
      );
      return res.sendStatus(204);
    } catch (error) {
      return next(error);
    }
  });

  return router;
}

function publicUser(user, online) {
  return {
    userId: user.user_id,
    name: user.name,
    online,
    defaultLanguage: user.default_language ?? "en-IN",
  };
}

function escapeLike(value) {
  return value.replace(/[\\%_]/g, "\\$&");
}

function authenticate(req, res, next) {
  if (!req.authenticatedUser) {
    return res.status(401).json({ message: "Authentication required." });
  }
  req.user = req.authenticatedUser;
  return next();
}

export function createAuthMiddleware(verifyToken) {
  return async (req, res, next) => {
    const authorization = req.get("authorization") ?? "";
    const token = authorization.startsWith("Bearer ") ? authorization.slice(7) : "";
    if (!token) return next();

    let claims;
    try {
      claims = verifyToken(token);
    } catch {
      return res.status(401).json({ message: "Session is invalid or expired. Please sign in again." });
    }

    try {
      const result = await pool.query(
        "SELECT id, user_id, name, default_language FROM users WHERE id = $1",
        [claims.sub],
      );
      req.authenticatedUser = result.rows[0] ?? null;
      return next();
    } catch (error) {
      return next(error);
    }
  };
}
