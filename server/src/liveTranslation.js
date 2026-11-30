import WebSocket from "ws";

export const SUPPORTED_TRANSLATION_LANGUAGES = [
  "English",
  "Spanish",
  "French",
  "German",
  "Hindi",
  "Italian",
  "Japanese",
  "Korean",
  "Portuguese",
  "Russian",
  "Chinese",
];

export function createLiveTranslation({
  apiKey,
  model = "gemini-3.8-live",
  targetLanguage,
  onUpdate,
  WebSocketImpl = WebSocket,
}) {
  if (!apiKey) throw new Error("Gemini Live API is not configured.");
  if (!SUPPORTED_TRANSLATION_LANGUAGES.includes(targetLanguage)) {
    throw new Error("Unsupported translation language.");
  }

  const endpoint = new URL(
    "wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent",
  );
  endpoint.searchParams.set("key", apiKey);

  const upstream = new WebSocketImpl(endpoint);
  let ready = false;
  let latestTranscript = "";
  let translationText = "";
  let closed = false;

  upstream.on("open", () => {
    upstream.send(JSON.stringify({
      setup: {
        model: `models/${model}`,
        generationConfig: { responseModalities: ["AUDIO"] },
        inputAudioTranscription: {},
        outputAudioTranscription: {},
        systemInstruction: {
          parts: [{
            text: `Translate the incoming speech into ${targetLanguage}. Return only a faithful, concise translation, preserving meaning and tone. Do not answer questions or add commentary.`,
          }],
        },
      },
    }));
  });

  upstream.on("message", (raw) => {
    let message;
    try {
      message = JSON.parse(raw.toString());
    } catch (error) {
      console.error("Could not parse Gemini Live response:", error);
      onUpdate({ type: "error", message: "Gemini Live returned an unreadable response." });
      return;
    }

    if (message.error) {
      onUpdate({ type: "error", message: "Gemini Live could not process this call." });
      upstream.close();
      return;
    }

    if (message.setupComplete) {
      ready = true;
      onUpdate({ type: "status", status: "ready" });
    }

    const content = message.serverContent;
    if (!content) return;

    const interimTranscription = content.interimInputTranscription;
    if (typeof interimTranscription?.text === "string") {
      latestTranscript = interimTranscription.text;
      onUpdate({
        type: "transcript",
        text: latestTranscript,
        isFinal: false,
      });
    }

    const inputTranscription = content.inputTranscription;
    if (typeof inputTranscription?.text === "string") {
      latestTranscript = inputTranscription.text;
      onUpdate({ type: "transcript", text: latestTranscript, isFinal: true });
      latestTranscript = "";
    }

    const outputTranscription = content.outputTranscription;
    if (typeof outputTranscription?.text === "string") {
      translationText += outputTranscription.text;
      onUpdate({ type: "translation", text: translationText, isFinal: false });
    }

    if (content.turnComplete) {
      if (latestTranscript) {
        onUpdate({ type: "transcript", text: latestTranscript, isFinal: true });
        latestTranscript = "";
      }
      if (translationText) {
        onUpdate({ type: "translation", text: translationText, isFinal: true });
        translationText = "";
      }
    }
  });

  upstream.on("error", (error) => {
    console.error("Gemini Live websocket failed:", error.message);
    onUpdate({ type: "error", message: "Could not connect to Gemini Live." });
  });

  upstream.on("close", () => {
    if (!closed) onUpdate({ type: "status", status: "closed" });
  });

  return {
    sendAudio(data) {
      if (!ready || upstream.readyState !== WebSocketImpl.OPEN) return false;
      try {
        upstream.send(JSON.stringify({
          realtimeInput: {
            audio: { data, mimeType: "audio/pcm;rate=16000" },
          },
        }), (error) => {
          if (error) onUpdate({ type: "error", message: "Could not send audio to Gemini Live." });
        });
        return true;
      } catch {
        onUpdate({ type: "error", message: "Could not send audio to Gemini Live." });
        return false;
      }
    },
    close() {
      closed = true;
      if (upstream.readyState === WebSocketImpl.OPEN || upstream.readyState === WebSocketImpl.CONNECTING) {
        upstream.close();
      }
    },
  };
}
