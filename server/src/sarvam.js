const SARVAM_API_URL = "https://api.sarvam.ai";
const TRANSLATABLE_LANGUAGES = new Set([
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
  "od-IN",
]);
const MAX_TRANSLATION_LENGTH = 1000;

export function createSarvamService({
  apiKey = process.env.SARVAM_API_KEY,
  fetchImpl = globalThis.fetch,
} = {}) {
  return async function processAudio({ audio, mimeType, sourceLanguage, targetLanguage }) {
    if (!apiKey) throw new Error("SARVAM_API_KEY is not configured.");
    if (typeof fetchImpl !== "function") throw new Error("Fetch is not available.");

    const form = new FormData();
    form.append("file", new Blob([audio], { type: mimeType }), audioFilename(mimeType));
    form.append("model", "saaras:v4");
    form.append("mode", "transcribe");
    form.append("language_code", sourceLanguage);

    const transcriptionResponse = await fetchImpl(`${SARVAM_API_URL}/speech-to-text`, {
      method: "POST",
      headers: { "api-subscription-key": apiKey },
      body: form,
      signal: AbortSignal.timeout(30_000),
    });
    const transcription = await readSarvamResponse(transcriptionResponse, "Transcription");
    const text = transcription.transcript?.trim();
    if (typeof text !== "string" || !text) return null;
    if (text.length > MAX_TRANSLATION_LENGTH) {
      throw new Error("Transcription exceeded Mayura's 1,000-character input limit.");
    }

    const detectedLanguage = TRANSLATABLE_LANGUAGES.has(transcription.language_code)
      ? transcription.language_code
      : sourceLanguage;
    let translatedText = text;
    if (detectedLanguage !== targetLanguage) {
      if (!TRANSLATABLE_LANGUAGES.has(detectedLanguage) || !TRANSLATABLE_LANGUAGES.has(targetLanguage)) {
        throw new Error("Sarvam Mayura does not support this language pair.");
      }
      if (detectedLanguage !== "en-IN" && targetLanguage !== "en-IN") {
        const englishText = await translate(text, detectedLanguage, "en-IN", apiKey, fetchImpl);
        translatedText = await translate(englishText, "en-IN", targetLanguage, apiKey, fetchImpl);
      } else {
        translatedText = await translate(text, detectedLanguage, targetLanguage, apiKey, fetchImpl);
      }
    }

    return { text: translatedText, sourceLanguage: detectedLanguage };
  };
}

async function translate(input, sourceLanguage, targetLanguage, apiKey, fetchImpl) {
  if (input.length > MAX_TRANSLATION_LENGTH) {
    throw new Error("Translation input exceeded Mayura's 1,000-character limit.");
  }
  const response = await fetchImpl(`${SARVAM_API_URL}/translate`, {
    method: "POST",
    headers: {
      "api-subscription-key": apiKey,
      "content-type": "application/json",
    },
    body: JSON.stringify({
      input,
      source_language_code: sourceLanguage,
      target_language_code: targetLanguage,
      model: "mayura:v1",
    }),
    signal: AbortSignal.timeout(30_000),
  });
  const result = await readSarvamResponse(response, "Translation");
  if (typeof result.translated_text !== "string" || !result.translated_text.trim()) {
    throw new Error("Sarvam returned an empty translation.");
  }
  return result.translated_text.trim();
}

async function readSarvamResponse(response, operation) {
  if (!response.ok) {
    const detail = (await response.text()).trim().slice(0, 500);
    throw new Error(
      `${operation} request failed with status ${response.status}.${detail ? ` Provider response: ${detail}` : ""}`,
    );
  }
  return response.json();
}

function audioFilename(mimeType) {
  const subtype = mimeType.split(";")[0].split("/")[1];
  const extension = subtype === "wav" ? "wav" : subtype === "webm" ? "webm" : subtype === "ogg" ? "ogg" : "mp4";
  return `speech.${extension}`;
}
