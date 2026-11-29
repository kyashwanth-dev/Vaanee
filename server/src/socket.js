import { randomUUID } from "node:crypto";
import { pool } from "./db.js";
import { isValidUserId, normalizeUserId, verifyToken } from "./auth.js";
import { createCallRegistry } from "./callRegistry.js";
import { createCaptionService } from "./captions.js";

export function attachSignaling(io) {
  const userSockets = new Map();
  const calls = createCallRegistry();
  const captions = createCaptionService(io, calls);

  const isOnline = (userId) => (userSockets.get(userId)?.size ?? 0) > 0;
  const socketsFor = (userId) => [...(userSockets.get(userId) ?? [])];
  const notifyCallEnd = (call, socketId, reason) => {
    const peerSocketId = call.callerSocketId === socketId ? call.targetSocketId : call.callerSocketId;
    io.to(peerSocketId).emit("call:ended", { callId: call.id, reason });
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
        "SELECT id, user_id, name, preferred_language FROM users WHERE id = $1",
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
      const lookup = await Promise.all([
        pool.query(
          "SELECT id, user_id, name, preferred_language FROM users WHERE user_id = $1",
          [targetUserId],
        ),
        pool.query("SELECT preferred_language FROM users WHERE id = $1", [user.id]),
      ]).catch((error) => {
        console.error("Could not look up call target:", error);
        return null;
      });
      if (!lookup) return acknowledge({ success: false, message: "Could not start call." });
      const [targetResult, callerResult] = lookup;
      const target = targetResult.rows[0];
      const callerLanguage = callerResult.rows[0]?.preferred_language;
      if (!target) return acknowledge({ success: false, message: "User not found." });
      if (!callerLanguage) return acknowledge({ success: false, message: "Could not start call." });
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
        callerLanguage,
        targetUserId: target.user_id,
        targetName: target.name,
        targetLanguage: target.preferred_language,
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

    captions.attachSocket(socket);

    socket.on("call:end", (payload) => {
      const call = calls.end(payload?.callId, socket.id);
      if (call) {
        captions.endCall(call.id);
        notifyCallEnd(call, socket.id, "hangup");
      }
    });

    socket.on("disconnect", () => {
      for (const call of calls.endForSocket(socket.id)) {
        captions.endCall(call.id);
        notifyCallEnd(call, socket.id, "disconnected");
      }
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
