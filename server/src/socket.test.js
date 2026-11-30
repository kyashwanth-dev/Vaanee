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

test("relays a validated transcript only to the active call peer", async () => {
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
    attachSignaling(io);
    const alice = new FakeSocket("socket-a", { id: 1, user_id: "@alice", name: "Alice" });
    const bob = new FakeSocket("socket-b", { id: 2, user_id: "@bob", name: "Bob" });
    io.connect(alice);
    io.connect(bob);

    let response;
    await alice.trigger("call:start", { userId: "@bob" }, (result) => { response = result; });
    assert.equal(response.success, true);
    const { callId } = response;
    bob.trigger("call:accept", { callId }, (result) => { response = result; });
    assert.equal(response.success, true);

    alice.trigger("speech:send", {
      callId,
      text: "Hola, ¿cómo estás?",
      language: "es-ES",
    }, (result) => { response = result; });

    assert.deepEqual(io.events.find((event) => event.event === "speech:received"), {
      socketId: "socket-b",
      event: "speech:received",
      payload: {
        callId,
        text: "Hola, ¿cómo estás?",
        language: "es-ES",
        from: "Alice",
      },
    });
    assert.equal(response.success, true);

    alice.trigger("speech:send", {
      callId,
      text: "x".repeat(2001),
      language: "es-ES",
    }, (result) => { response = result; });
    assert.equal(response.success, false);
    alice.trigger("speech:send", {
      callId,
      text: "Hello",
      language: "Klingon",
    }, (result) => { response = result; });
    assert.equal(response.success, false);
    assert.equal(io.events.filter((event) => event.event === "speech:received").length, 1);
  } finally {
    pool.query = originalQuery;
  }
});
