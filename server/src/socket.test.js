import test from "node:test";
import assert from "node:assert/strict";
import { pool } from "./db.js";
import { attachSignaling } from "./socket.js";

class FakeIo {
  handlers = new Map();
  events = [];

  use(handler) {
    this.middleware = handler;
  }

  on(event, handler) {
    this.handlers.set(event, handler);
  }

  emit() {}

  to(socketId) {
    return {
      emit: (event, payload) => this.events.push({ socketId, event, payload }),
    };
  }

  connect(socket) {
    this.handlers.get("connection")(socket);
  }
}

class FakeSocket {
  handlers = new Map();

  constructor(id, user) {
    this.id = id;
    this.data = { user };
  }

  on(event, handler) {
    this.handlers.set(event, handler);
  }

  trigger(event, payload, acknowledge = () => {}) {
    return this.handlers.get(event)?.(payload, acknowledge);
  }
}

test("transcribes and translates audio only for the active call peer", async () => {
  const originalQuery = pool.query;
  pool.query = async (query, params) => {
    if (query.includes("WHERE user_id = $1")) {
      return {
        rowCount: 1,
        rows: [{ id: 2, user_id: params[0], name: "Bob" }],
      };
    }
    return { rowCount: 1, rows: [] };
  };

  try {
    const io = new FakeIo();
    const processAudio = async (request) => {
      assert.deepEqual(request, {
        audio: Buffer.from("audio"),
        mimeType: "audio/webm;codecs=opus",
        sourceLanguage: "hi-IN",
        targetLanguage: "ta-IN",
      });
      return { text: "வணக்கம்", sourceLanguage: "hi-IN" };
    };
    attachSignaling(io, { processAudio });
    const alice = new FakeSocket("socket-a", {
      id: 1,
      user_id: "@alice",
      name: "Alice",
      default_language: "hi-IN",
    });
    const bob = new FakeSocket("socket-b", {
      id: 2,
      user_id: "@bob",
      name: "Bob",
      default_language: "ta-IN",
    });
    io.connect(alice);
    io.connect(bob);

    let response;
    await alice.trigger("call:start", { userId: "@bob" }, (result) => { response = result; });
    assert.equal(response.success, true);
    const { callId } = response;
    bob.trigger("call:accept", { callId }, (result) => { response = result; });
    assert.equal(response.success, true);

    await alice.trigger("speech:audio", {
      callId,
      audio: Buffer.from("audio"),
      mimeType: "audio/webm;codecs=opus",
    }, (result) => { response = result; });

    assert.deepEqual(io.events.find((event) => event.event === "speech:received"), {
      socketId: "socket-b",
      event: "speech:received",
      payload: {
        callId,
        text: "வணக்கம்",
        language: "ta-IN",
        sourceLanguage: "hi-IN",
        from: "Alice",
      },
    });
    assert.deepEqual(response, { success: true, transcribed: true });

    await alice.trigger("speech:audio", {
      callId,
      audio: Buffer.alloc(900_001),
      mimeType: "audio/webm",
    }, (result) => { response = result; });
    assert.equal(response.success, false);
    await alice.trigger("speech:audio", {
      callId,
      audio: Buffer.from("audio"),
      mimeType: "text/plain",
    }, (result) => { response = result; });
    assert.equal(response.success, false);
    assert.equal(io.events.filter((event) => event.event === "speech:received").length, 1);

    alice.trigger("speech:language:update", { language: "es-ES" }, (result) => { response = result; });
    assert.equal(response.success, false);
  } finally {
    pool.query = originalQuery;
  }
});
