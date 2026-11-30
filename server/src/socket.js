import { randomUUID } from "node:crypto";
import { pool } from "./db.js";
import { isValidUserId, normalizeUserId, verifyToken } from "./auth.js";
import { createCallRegistry } from "./callRegistry.js";
import {
  createLiveTranslation,
  SUPPORTED_TRANSLATION_LANGUAGES,
} from "./liveTranslation.js";

export function attachSignaling(io) {
  const userSockets = new Map();
  const calls = createCallRegistry();
  const liveTranslations = new Map();

  const isOnline = (userId) => (userSockets.get(userId)?.size ?? 0) > 0;
  const socketsFor = (userId) => [...(userSockets.get(userId) ?? [])];
  const notifyCallEnd = (call, socketId, reason) => {
    const peerSocketId = call.callerSocketId === socketId ? call.targetSocketId : call.callerSocketId;
    io.to(peerSocketId).emit("call:ended", { callId: call.id, reason });
  };
  const stopTranslation = (socketId, callId) => {
    const active = liveTranslations.get(socketId);
    if (!active || active.callId !== callId) return;
    liveTranslations.delete(socketId);
    active.session.close();
  };
  const stopCallTranslations = (call) => {
    stopTranslation(call.callerSocketId, call.id);
    stopTranslation(call.targetSocketId, call.id);
  };

  io.use(async (socket, next) => {
    let claims;
    try {
      claims = verifyToken(socket.handshake.auth?.token ?? "");
    } catch {
      return next(new Error("unauthorized"));
    }
    try {
      const result = await pool.query(
        "SELECT id, user_id, name FROM users WHERE id = $1",
        [claims.sub],
      );
      if (!result.rowCount) return next(new Error("unauthorized"));
      socket.data.user = result.rows[0];
      return next();
    } catch (error) {
      console.error("Could not authenticate Socket.IO session:", error);
      return next(new Error("authentication_unavailable"));
    }
  });

  io.on("connection", (socket) => {
    const user = socket.data.user;
    const sockets = userSockets.get(user.user_id) ?? new Set();
    const wasOffline = sockets.size === 0;
    sockets.add(socket.id);
    userSockets.set(user.user_id, sockets);
    if (wasOffline) {
      void pool.query("UPDATE users SET last_seen = NULL WHERE id = $1", [user.id])
        .catch((error) => console.error("Could not clear last_seen:", error));
      io.emit("presence:update", { userId: user.user_id, online: true });
    }

    socket.on("call:start", async (payload, acknowledge = () => {}) => {
      const targetUserId = typeof payload?.userId === "string" ? normalizeUserId(payload.userId) : "";
      if (!isValidUserId(targetUserId) || targetUserId === user.user_id) {
        return acknowledge({ success: false, message: "Invalid userId." });
      }
      const targetResult = await pool.query(
        "SELECT id, user_id, name FROM users WHERE user_id = $1",
        [targetUserId],
      ).catch((error) => {
        console.error("Could not look up call target:", error);
        return null;
      });
      if (!targetResult) return acknowledge({ success: false, message: "Could not start call." });
      const target = targetResult.rows[0];
      if (!target) return acknowledge({ success: false, message: "User not found." });
      const targetSocketId = socketsFor(target.user_id)[0];
      if (!targetSocketId) return acknowledge({ success: false, message: "User Offline" });
      if (calls.isBusy(user.user_id) || calls.isBusy(target.user_id)) {
        return acknowledge({ success: false, message: "User is busy." });
      }

      const call = {
        id: randomUUID(),
        callerUserId: user.user_id,
        callerName: user.name,
        callerSocketId: socket.id,
        targetUserId: target.user_id,
        targetSocketId,
      };
      if (!calls.create(call)) return acknowledge({ success: false, message: "User is busy." });

      acknowledge({ success: true, callId: call.id });
      io.to(targetSocketId).emit("call:incoming", {
        type: "incoming_call",
        callId: call.id,
        from: user.user_id,
        callerName: user.name,
      });
    });

    socket.on("call:accept", (payload, acknowledge = () => {}) => {
      const call = calls.accept(payload?.callId, socket.id);
      if (!call) return acknowledge({ success: false, message: "Call is no longer available." });
      io.to(call.callerSocketId).emit("call:accepted", {
        callId: call.id,
        userId: user.user_id,
        name: user.name,
      });
      return acknowledge({ success: true });
    });

    socket.on("call:reject", (payload, acknowledge = () => {}) => {
      const call = calls.reject(payload?.callId, socket.id);
      if (!call) return acknowledge({ success: false, message: "Call is no longer available." });
      io.to(call.callerSocketId).emit("call:rejected", { callId: call.id });
      return acknowledge({ success: true });
    });

    for (const event of ["call:offer", "call:answer", "call:ice-candidate"]) {
      socket.on(event, (payload, acknowledge = () => {}) => {
        const peerSocketId = calls.peerFor(payload?.callId, socket.id);
        if (!peerSocketId || !calls.canSignal(payload?.callId, socket.id, event) || !payload?.data) {
          return acknowledge({ success: false, message: "Invalid call signal." });
        }
        io.to(peerSocketId).emit(event, { callId: payload.callId, data: payload.data });
        return acknowledge({ success: true });
      });
    }

    socket.on("call:end", (payload) => {
      const call = calls.end(payload?.callId, socket.id);
      if (call) {
        stopCallTranslations(call);
        notifyCallEnd(call, socket.id, "hangup");
      }
    });

    socket.on("translation:start", (payload, acknowledge = () => {}) => {
      const { callId, targetLanguage } = payload ?? {};
      if (typeof callId !== "string" || !calls.peerFor(callId, socket.id)) {
        return acknowledge({ success: false, message: "Live translation is only available during an active call." });
      }
      if (!SUPPORTED_TRANSLATION_LANGUAGES.includes(targetLanguage)) {
        return acknowledge({ success: false, message: "Choose a supported translation language." });
      }
      if (!process.env.GEMINI_API_KEY) {
        return acknowledge({ success: false, message: "Gemini Live is not configured on the server." });
      }

      const previousSession = liveTranslations.get(socket.id);
      if (previousSession) stopTranslation(socket.id, previousSession.callId);
      let session;
      try {
        session = createLiveTranslation({
          apiKey: process.env.GEMINI_API_KEY,
          model: process.env.GEMINI_LIVE_MODEL || "gemini-3.8-live",
          targetLanguage,
          onUpdate: (update) => {
            if (liveTranslations.get(socket.id)?.session === session) {
              socket.emit("translation:update", { callId, ...update });
            }
          },
        });
        liveTranslations.set(socket.id, {
          callId,
          session,
          audioWindowStartedAt: Date.now(),
          audioWindowCount: 0,
        });
        return acknowledge({ success: true });
      } catch (error) {
        console.error("Could not start Gemini Live translation:", error);
        return acknowledge({ success: false, message: "Could not start Gemini Live translation." });
      }
    });

    socket.on("translation:audio", (payload) => {
      const active = liveTranslations.get(socket.id);
      const data = payload?.data;
      if (
        !active
        || active.callId !== payload?.callId
        || !calls.peerFor(active.callId, socket.id)
        || typeof data !== "string"
        || data.length > 12_000
        || data.length % 4 !== 0
        || !/^[A-Za-z0-9+/]+={0,2}$/.test(data)
      ) {
        return;
      }
      const now = Date.now();
      if (now - active.audioWindowStartedAt >= 1000) {
        active.audioWindowStartedAt = now;
        active.audioWindowCount = 0;
      }
      if (active.audioWindowCount >= 30) return;
      active.audioWindowCount += 1;
      active.session.sendAudio(data);
    });

    socket.on("translation:stop", (payload) => {
      if (typeof payload?.callId === "string") stopTranslation(socket.id, payload.callId);
    });

    socket.on("translation:send", (payload, acknowledge = () => {}) => {
      const { callId, text, language } = payload ?? {};
      const peerSocketId = calls.peerFor(callId, socket.id);
      if (!peerSocketId) {
        return acknowledge({ success: false, message: "Translation can only be sent during an active call." });
      }
      if (
        typeof text !== "string"
        || !text.trim()
        || text.length > 2000
        || !SUPPORTED_TRANSLATION_LANGUAGES.includes(language)
      ) {
        return acknowledge({ success: false, message: "The translation is invalid or too long to send." });
      }
      io.to(peerSocketId).emit("translation:received", {
        callId,
        text: text.trim(),
        language,
        from: user.name,
      });
      return acknowledge({ success: true });
    });

    socket.on("disconnect", () => {
      for (const call of calls.endForSocket(socket.id)) {
        stopCallTranslations(call);
        notifyCallEnd(call, socket.id, "disconnected");
      }
      const activeTranslation = liveTranslations.get(socket.id);
      if (activeTranslation) stopTranslation(socket.id, activeTranslation.callId);
      const activeSockets = userSockets.get(user.user_id);
      activeSockets?.delete(socket.id);
      if (activeSockets?.size === 0) {
        userSockets.delete(user.user_id);
        void pool.query("UPDATE users SET last_seen = NOW() WHERE id = $1", [user.id])
          .catch((error) => console.error("Could not update last_seen:", error));
        io.emit("presence:update", {
          userId: user.user_id,
          online: false,
          lastSeen: new Date().toISOString(),
        });
      }
    });
  });

  return { isOnline };
}
