import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";

const USER_ID_PATTERN = /^@[a-zA-Z0-9_]{3,30}$/;

export function normalizeUserId(userId) {
  return userId.trim().toLowerCase();
}

export function isValidUserId(userId) {
  return typeof userId === "string" && USER_ID_PATTERN.test(userId.trim());
}

export async function hashPassword(password) {
  return bcrypt.hash(password, 12);
}

export async function verifyPassword(password, passwordHash) {
  return bcrypt.compare(password, passwordHash);
}

export function createToken(user) {
  return jwt.sign(
    { sub: String(user.id), userId: user.user_id },
    process.env.JWT_SECRET,
    { expiresIn: "12h", issuer: "vaanee-api", audience: "vaanee-client" },
  );
}

export function verifyToken(token) {
  return jwt.verify(token, process.env.JWT_SECRET, {
    issuer: "vaanee-api",
    audience: "vaanee-client",
  });
}
