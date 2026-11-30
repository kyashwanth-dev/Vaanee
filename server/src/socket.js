import { randomUUID } from "node:crypto";
import { pool } from "./db.js";
import { isValidUserId, normalizeUserId, verifyToken } from "./auth.js";
import { createCallRegistry } from "./callRegistry.js";
import { SPEECH_LANGUAGES } from "./routes.js";
import { createSarvamService } from "./sarvam.js";

const MAX_AUDIO_BYTES = 900_000;
const MIN_AUDIO_INTERVAL_MS = 5000;
const AUDIO_MIME_TYPES = new Set(["audio/webm", "audio/mp4", "audio/ogg", "audio/wav"]);

export function attachSignaling(io, { processAudio = createSarvamService() } = {}) {
  const userSockets = new Map();
  const socketUsers = new Map();
  const calls = createCallRegistry();
  const processingSockets = new Set();
  const lastAudioAt = new Map();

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
        "SELECT id, user_id, name, default_language FROM users WHERE id = $1",
        [claims.sub],
      );
      if (!result.rowCount) return next(new Error("unauthorized"));
      if (!SPEECH_LANGUAGES.includes(result.rows[0].default_language)) {
        result.rows[0].default_language = "en-IN";
      }
      socket.data.user = result.rows[0];
      return next();
    } catch (error) {
      console.error("Could not authenticate Socket.IO session:", error);
      return next(new Error("authentication_unavailable"));
    }
  });

  io.on("connection", (socket) => {
    const user = socket.data.user;
    socketUsers.set(socket.id, user);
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
        notifyCallEnd(call, socket.id, "hangup");
      }
    });

    socket.on("speech:language:update", (payload, acknowledge = () => {}) => {
      if (!SPEECH_LANGUAGES.includes(payload?.language)) {
        return acknowledge({ success: false, message: "Choose a supported speech language." });
      }
      user.default_language = payload.language;
      return acknowledge({ success: true });
    });

    socket.on("speech:audio", async (payload, acknowledge = () => {}) => {
      const { callId, audio, mimeType } = payload ?? {};
      const peerSocketId = calls.peerFor(callId, socket.id);
      if (!peerSocketId) {
        return acknowledge({ success: false, message: "Speech can only be processed during an active call." });
      }
      const audioBuffer = Buffer.isBuffer(audio)
        ? audio
        : audio instanceof Uint8Array
          ? Buffer.from(audio)
          : null;
      if (
        !audioBuffer?.length
        || audioBuffer.length > MAX_AUDIO_BYTES
        || typeof mimeType !== "string"
        || !AUDIO_MIME_TYPES.has(mimeType.split(";")[0].toLowerCase())
      ) {
        return acknowledge({ success: false, message: "The audio clip is invalid or too large." });
      }
      if (!SPEECH_LANGUAGES.includes(user.default_language)) {
        return acknowledge({ success: false, message: "Choose a supported speech language." });
      }
      const peerUser = socketUsers.get(peerSocketId);
      if (!peerUser || !SPEECH_LANGUAGES.includes(peerUser.default_language)) {
        return acknowledge({ success: false, message: "The other caller's speech language is unavailable." });
      }
      if (processingSockets.has(socket.id)) {
        return acknowledge({ success: false, message: "A speech clip is already being processed." });
      }
      const lastProcessedAt = lastAudioAt.get(socket.id) ?? 0;
      if (Date.now() - lastProcessedAt < MIN_AUDIO_INTERVAL_MS) {
        return acknowledge({ success: false, message: "Please wait before sending another speech clip." });
      }

      processingSockets.add(socket.id);
      lastAudioAt.set(socket.id, Date.now());
      try {
        const result = await processAudio({
          audio: audioBuffer,
          mimeType,
          sourceLanguage: user.default_language,
          targetLanguage: peerUser.default_language,
        });
        if (calls.peerFor(callId, socket.id) !== peerSocketId || !socketUsers.has(peerSocketId)) {
          return acknowledge({ success: false, message: "The call ended before speech processing finished." });
        }
        if (result?.text) {
          io.to(peerSocketId).emit("speech:received", {
            callId,
            text: result.text,
            language: peerUser.default_language,
            sourceLanguage: result.sourceLanguage ?? user.default_language,
            from: user.name,
          });
        }
        return acknowledge({ success: true, transcribed: Boolean(result?.text) });
      } catch (error) {
        console.error("Sarvam speech processing failed:", error);
        return acknowledge({ success: false, message: speechProcessingErrorMessage(error) });
      } finally {
        processingSockets.delete(socket.id);
      }
    });

    socket.on("disconnect", () => {
      socketUsers.delete(socket.id);
      processingSockets.delete(socket.id);
      lastAudioAt.delete(socket.id);
      for (const call of calls.endForSocket(socket.id)) {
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

export function speechProcessingErrorMessage(error) {
  const message = error instanceof Error ? error.message : "";
  if (message === "SARVAM_API_KEY is not configured.") {
    return "Sarvam is not configured on the server. Set SARVAM_API_KEY in the app environment.";
  }
  if (/request failed with status (401|403)\./.test(message)) {
    return "Sarvam rejected the API key. Check SARVAM_API_KEY and your Sarvam subscription.";
  }
  if (/request failed with status 429\./.test(message)) {
    return "Sarvam is rate-limiting requests. Please wait and try again.";
  }
  if (/request failed with status (400|413|415|422)\./.test(message)) {
    const operation = message.startsWith("Translation")
      ? "translation"
      : "transcription";
    const detail = sarvamProviderErrorDetail(message);
    return detail
      ? `Sarvam rejected the ${operation} request: ${detail}`
      : `Sarvam rejected the ${operation} request. Check the server logs for details.`;
  }
  if (/request failed with status 5\d\d\./.test(message)) {
    return "Sarvam's speech service is temporarily unavailable. Please try again shortly.";
  }
  return "Could not transcribe or translate this clip. Try again.";
}

function sarvamProviderErrorDetail(message) {
  const providerResponse = message.match(/Provider response: (.*)$/s)?.[1];
  if (!providerResponse) return "";

  let detail = providerResponse;
  try {
    const body = JSON.parse(providerResponse);
    detail = body?.error?.message ?? body?.message ?? body?.detail ?? "";
  } catch {
    detail = providerResponse;
  }
  return typeof detail === "string"
    ? detail.replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, 300)
    : "";
}
