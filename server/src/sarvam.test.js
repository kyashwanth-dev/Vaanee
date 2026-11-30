import test from "node:test";
import assert from "node:assert/strict";
import { createSarvamService } from "./sarvam.js";

function jsonResponse(body, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
    text: async () => JSON.stringify(body),
  };
}

test("uses Saaras v4 and Mayura to translate an Indic clip through English", async () => {
  const requests = [];
  const processAudio = createSarvamService({
    apiKey: "test-key",
    fetchImpl: async (url, options) => {
      requests.push({ url, options });
      if (url.endsWith("/speech-to-text")) {
        return jsonResponse({ transcript: "வணக்கம்", language_code: "ta-IN" });
      }
      const request = JSON.parse(options.body);
      return jsonResponse({
        translated_text: request.target_language_code === "en-IN" ? "Hello" : "नमस्ते",
      });
    },
  });

  const result = await processAudio({
    audio: Buffer.from("audio"),
    mimeType: "audio/webm",
    sourceLanguage: "ta-IN",
    targetLanguage: "hi-IN",
  });

  assert.deepEqual(result, { text: "नमस्ते", sourceLanguage: "ta-IN" });
  assert.equal(requests.length, 3);
  assert.equal(requests[0].url, "https://api.sarvam.ai/speech-to-text");
  assert.equal(requests[0].options.headers["api-subscription-key"], "test-key");
  assert.equal(requests[0].options.body.get("model"), "saaras:v4");
  assert.equal(requests[0].options.body.get("mode"), "transcribe");
  assert.equal(requests[0].options.body.get("language_code"), "ta-IN");
  assert.equal(requests[0].options.body.get("file").name, "speech.webm");
  assert.deepEqual(
    requests.slice(1).map(({ url, options }) => [url, JSON.parse(options.body).source_language_code, JSON.parse(options.body).target_language_code, JSON.parse(options.body).model]),
    [
      ["https://api.sarvam.ai/translate", "ta-IN", "en-IN", "mayura:v1"],
      ["https://api.sarvam.ai/translate", "en-IN", "hi-IN", "mayura:v1"],
    ],
  );
});

test("does not call Mayura when source and target languages match", async () => {
  let requestCount = 0;
  const processAudio = createSarvamService({
    apiKey: "test-key",
    fetchImpl: async () => {
      requestCount += 1;
      return jsonResponse({ transcript: "नमस्ते", language_code: "hi-IN" });
    },
  });

  const result = await processAudio({
    audio: Buffer.from("audio"),
    mimeType: "audio/webm",
    sourceLanguage: "hi-IN",
    targetLanguage: "hi-IN",
  });

  assert.deepEqual(result, { text: "नमस्ते", sourceLanguage: "hi-IN" });
  assert.equal(requestCount, 1);
});

test("uploads WAV clips with a supported filename and content type", async () => {
  let uploadedFile;
  const processAudio = createSarvamService({
    apiKey: "test-key",
    fetchImpl: async (url, options) => {
      uploadedFile = options.body.get("file");
      return jsonResponse({ transcript: "", language_code: "en-IN" });
    },
  });

  await processAudio({
    audio: Buffer.from("wav audio"),
    mimeType: "audio/wav",
    sourceLanguage: "en-IN",
    targetLanguage: "hi-IN",
  });

  assert.equal(uploadedFile.name, "speech.wav");
  assert.equal(uploadedFile.type, "audio/wav");
});

test("uses Sarvam's supported Odia language code", async () => {
  const requests = [];
  const processAudio = createSarvamService({
    apiKey: "test-key",
    fetchImpl: async (url, options) => {
      requests.push({ url, options });
      return url.endsWith("/speech-to-text")
        ? jsonResponse({ transcript: "ନମସ୍କାର", language_code: "od-IN" })
        : jsonResponse({ translated_text: "Hello" });
    },
  });

  const result = await processAudio({
    audio: Buffer.from("audio"),
    mimeType: "audio/webm",
    sourceLanguage: "od-IN",
    targetLanguage: "en-IN",
  });

  assert.deepEqual(result, { text: "Hello", sourceLanguage: "od-IN" });
  assert.equal(requests[0].options.body.get("language_code"), "od-IN");
  assert.equal(JSON.parse(requests[1].options.body).source_language_code, "od-IN");
});

test("returns no result for silence and surfaces provider failures", async () => {
  const silentService = createSarvamService({
    apiKey: "test-key",
    fetchImpl: async () => jsonResponse({ transcript: " ", language_code: "hi-IN" }),
  });
  const result = await silentService({
    audio: Buffer.from("audio"),
    mimeType: "audio/webm",
    sourceLanguage: "hi-IN",
    targetLanguage: "en-IN",
  });
  assert.equal(result, null);

  const failedService = createSarvamService({
    apiKey: "test-key",
    fetchImpl: async () => jsonResponse({ message: "Bad audio" }, 403),
  });
  await assert.rejects(() => failedService({
    audio: Buffer.from("audio"),
    mimeType: "audio/webm",
    sourceLanguage: "hi-IN",
    targetLanguage: "en-IN",
  }), /Transcription request failed with status 403\. Provider response: \{"message":"Bad audio"\}/);
});

test("requires a Sarvam API key before making provider requests", async () => {
  let requestCount = 0;
  const processAudio = createSarvamService({
    apiKey: "",
    fetchImpl: async () => {
      requestCount += 1;
      return jsonResponse({});
    },
  });

  await assert.rejects(() => processAudio({
    audio: Buffer.from("audio"),
    mimeType: "audio/webm",
    sourceLanguage: "hi-IN",
    targetLanguage: "en-IN",
  }), /SARVAM_API_KEY is not configured/);
  assert.equal(requestCount, 0);
});
