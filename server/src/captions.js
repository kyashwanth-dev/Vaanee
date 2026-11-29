import {
  StartStreamTranscriptionCommand,
  TranscribeStreamingClient,
} from "@aws-sdk/client-transcribe-streaming";
import { TranslateClient, TranslateTextCommand } from "@aws-sdk/client-translate";
import { SUPPORTED_LANGUAGES } from "./languages.js";

const SAMPLE_RATE = 16_000;
const MAX_AUDIO_CHUNK_BYTES = 8_192;
const MAX_AUDIO_BYTES_PER_SECOND = 65_536;

export function createCaptionService(io, calls) {
  const region = process.env.AWS_REGION ?? process.env.AWS_DEFAULT_REGION;
  const endpoint = process.env.AWS_ENDPOINT_URL;
  const clientConfig = { region, ...(endpoint ? { endpoint } : {}) };
  const transcribe = new TranscribeStreamingClient(clientConfig);
  const translate = new TranslateClient(clientConfig);
  const sessions = new Map();
  const failedSessions = new Set();

  function reportFailure(socket, callId, error) {
    console.error("AWS live captions failed:", error);
    socket.emit("captions:error", {
      callId,
      message: "Live captions are unavailable. Check the server's AWS region and credentials.",
    });
  }

  function endCall(callId) {
    for (const [key, session] of sessions) {
      if (session.callId === callId) {
        session.active = false;
        session.queue.end();
        sessions.delete(key);
      }
    }
    for (const key of failedSessions) {
      if (key.startsWith(`${callId}:`)) failedSessions.delete(key);
    }
  }

  function attachSocket(socket) {
    socket.on("captions:audio", (payload) => {
      const { callId, audio } = payload ?? {};
      if (
        typeof callId !== "string"
        || !(audio instanceof Uint8Array)
        || audio.byteLength === 0
        || audio.byteLength > MAX_AUDIO_CHUNK_BYTES
        || audio.byteLength % 2 !== 0
      ) {
        return;
      }

      const peerSocketId = calls.peerFor(callId, socket.id);
      const call = calls.get(callId);
      if (!peerSocketId || !call) return;

      const isCaller = call.callerSocketId === socket.id;
      const language = isCaller ? call.callerLanguage : call.targetLanguage;
      const targetLanguage = isCaller ? call.targetLanguage : call.callerLanguage;
      const speakerName = isCaller ? call.callerName : call.targetName;
      const sessionKey = `${callId}:${socket.id}`;
      if (failedSessions.has(sessionKey)) return;
      let session = sessions.get(sessionKey);

      if (!session) {
        if (!region) {
          failedSessions.add(sessionKey);
          reportFailure(socket, callId, new Error("AWS_REGION is not configured."));
          return;
        }
        if (!SUPPORTED_LANGUAGES[language] || !SUPPORTED_LANGUAGES[targetLanguage]) {
          failedSessions.add(sessionKey);
          reportFailure(socket, callId, new Error("Unsupported caption language."));
          return;
        }
        session = {
          callId,
          queue: createAudioQueue(),
          active: true,
          windowStartedAt: Date.now(),
          windowBytes: 0,
        };
        sessions.set(sessionKey, session);
        void transcribeSession({
          session,
          socket,
          io,
          peerSocketId,
          language,
          targetLanguage,
          speakerName,
          transcribe,
          translate,
        }).catch((error) => {
          if (session.active) {
            session.active = false;
            session.queue.end();
            failedSessions.add(sessionKey);
            reportFailure(socket, callId, error);
          }
        }).finally(() => {
          session.active = false;
          if (sessions.get(sessionKey) === session) sessions.delete(sessionKey);
        });
      }

      if (!session.active) return;
      const now = Date.now();
      if (now - session.windowStartedAt >= 1_000) {
        session.windowStartedAt = now;
        session.windowBytes = 0;
      }
      session.windowBytes += audio.byteLength;
      if (session.windowBytes > MAX_AUDIO_BYTES_PER_SECOND) {
        session.active = false;
        session.queue.end();
        sessions.delete(sessionKey);
        failedSessions.add(sessionKey);
        socket.emit("captions:error", {
          callId,
          message: "Live captions stopped because the audio stream exceeded its limit.",
        });
        return;
      }
      session.queue.push(new Uint8Array(audio));
    });
  }

  return { attachSocket, endCall };
}

async function transcribeSession({
  session,
  socket,
  io,
  peerSocketId,
  language,
  targetLanguage,
  speakerName,
  transcribe,
  translate,
}) {
  const response = await transcribe.send(new StartStreamTranscriptionCommand({
    LanguageCode: language,
    MediaEncoding: "pcm",
    MediaSampleRateHertz: SAMPLE_RATE,
    AudioStream: session.queue,
  }));
  for await (const event of response.TranscriptResultStream ?? []) {
    for (const result of event.TranscriptEvent?.Transcript?.Results ?? []) {
      if (result.IsPartial) continue;
      const text = result.Alternatives?.[0]?.Transcript?.trim();
      if (!text || !session.active) continue;

      const sourceCode = SUPPORTED_LANGUAGES[language].translateCode;
      const targetCode = SUPPORTED_LANGUAGES[targetLanguage].translateCode;
      const translatedText = sourceCode === targetCode
        ? text
        : (await translate.send(new TranslateTextCommand({
          Text: text,
          SourceLanguageCode: sourceCode,
          TargetLanguageCode: targetCode,
        }))).TranslatedText;

      if (session.active) {
        io.to(peerSocketId).emit("captions:line", {
          callId: session.callId,
          speakerName,
          text: translatedText,
        });
      }
    }
  }
}

function createAudioQueue() {
  const chunks = [];
  const waiters = [];
  let ended = false;

  return {
    push(chunk) {
      const waiter = waiters.shift();
      if (waiter) waiter(chunk);
      else chunks.push(chunk);
    },
    end() {
      ended = true;
      while (waiters.length) waiters.shift()(null);
    },
    async *[Symbol.asyncIterator]() {
      while (true) {
        const chunk = chunks.length
          ? chunks.shift()
          : ended
            ? null
            : await new Promise((resolve) => waiters.push(resolve));
        if (chunk === null) return;
        yield { AudioEvent: { AudioChunk: chunk } };
      }
    },
  };
}
