import test from "node:test";
import assert from "node:assert/strict";
import { createLiveTranslation } from "./liveTranslation.js";

class FakeWebSocket {
  static OPEN = 1;
  static CONNECTING = 0;

  constructor(url) {
    this.url = url;
    this.readyState = FakeWebSocket.CONNECTING;
    this.handlers = new Map();
    this.sent = [];
    FakeWebSocket.instance = this;
  }

  on(event, handler) {
    this.handlers.set(event, handler);
  }

  send(message) {
    this.sent.push(JSON.parse(message));
  }

  close() {
    this.readyState = 3;
  }

  emit(event, value) {
    this.handlers.get(event)?.(value);
  }
}

test("configures Gemini Live for transcription and target-language translation", () => {
  const updates = [];
  createLiveTranslation({
    apiKey: "test-key",
    targetLanguage: "Spanish",
    onUpdate: (update) => updates.push(update),
    WebSocketImpl: FakeWebSocket,
  });
  const socket = FakeWebSocket.instance;
  socket.readyState = FakeWebSocket.OPEN;
  socket.emit("open");

  assert.equal(new URL(socket.url).searchParams.get("key"), "test-key");
  assert.deepEqual(socket.sent[0], {
    setup: {
      model: "models/gemini-3.8-live",
      generationConfig: { responseModalities: ["AUDIO"] },
      inputAudioTranscription: {},
      outputAudioTranscription: {},
      systemInstruction: {
        parts: [{
          text: "Translate the incoming speech into Spanish. Return only a faithful, concise translation, preserving meaning and tone. Do not answer questions or add commentary.",
        }],
      },
    },
  });

  socket.emit("message", Buffer.from(JSON.stringify({ setupComplete: {} })));
  assert.deepEqual(updates.at(-1), { type: "status", status: "ready" });
});

test("forwards realtime PCM and emits interim and final transcript updates", () => {
  const updates = [];
  const session = createLiveTranslation({
    apiKey: "test-key",
    targetLanguage: "English",
    onUpdate: (update) => updates.push(update),
    WebSocketImpl: FakeWebSocket,
  });
  const socket = FakeWebSocket.instance;
  socket.readyState = FakeWebSocket.OPEN;
  socket.emit("open");
  assert.equal(session.sendAudio("cGNh"), false);

  socket.emit("message", Buffer.from(JSON.stringify({ setupComplete: {} })));
  assert.equal(session.sendAudio("cGNh"), true);
  assert.deepEqual(socket.sent.at(-1), {
    realtimeInput: { audio: { data: "cGNh", mimeType: "audio/pcm;rate=16000" } },
  });

  socket.emit("message", Buffer.from(JSON.stringify({
    serverContent: { interimInputTranscription: { text: "Hel" } },
  })));
  socket.emit("message", Buffer.from(JSON.stringify({
    serverContent: { inputTranscription: { text: "Hello" } },
  })));
  socket.emit("message", Buffer.from(JSON.stringify({
    serverContent: {
      outputTranscription: { text: "Hola" },
      modelTurn: { parts: [{ inlineData: { mimeType: "audio/pcm", data: "..." } }] },
    },
  })));
  socket.emit("message", Buffer.from(JSON.stringify({
    serverContent: { turnComplete: true },
  })));

  assert.deepEqual(updates.filter((update) => update.type === "transcript"), [
    { type: "transcript", text: "Hel", isFinal: false },
    { type: "transcript", text: "Hello", isFinal: true },
  ]);
  assert.deepEqual(updates.filter((update) => update.type === "translation"), [
    { type: "translation", text: "Hola", isFinal: false },
    { type: "translation", text: "Hola", isFinal: true },
  ]);
});

test("rejects unsupported translation languages", () => {
  assert.throws(() => createLiveTranslation({
    apiKey: "test-key",
    targetLanguage: "Klingon",
    onUpdate() {},
    WebSocketImpl: FakeWebSocket,
  }), /Unsupported translation language/);
});
