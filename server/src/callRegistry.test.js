import test from "node:test";
import assert from "node:assert/strict";
import { createCallRegistry } from "./callRegistry.js";

const call = {
  id: "call-1",
  callerUserId: "@alice",
  callerSocketId: "socket-a",
  targetUserId: "@bobby",
  targetSocketId: "socket-b",
};

test("only the target can accept a ringing call and active calls route to the peer", () => {
  const registry = createCallRegistry();
  assert.equal(registry.create(call), true);
  assert.equal(registry.accept(call.id, "socket-a"), false);
  assert.equal(registry.accept(call.id, "socket-b").status, "active");
  assert.equal(registry.peerFor(call.id, "socket-a"), "socket-b");
  assert.equal(registry.peerFor(call.id, "other"), false);
});

test("a participant can only occupy one call, and a call is released on rejection", () => {
  const registry = createCallRegistry();
  assert.equal(registry.create(call), true);
  assert.equal(registry.create({ ...call, id: "call-2", targetUserId: "@carol" }), false);
  assert.equal(registry.reject(call.id, "socket-a"), false);
  assert.ok(registry.reject(call.id, "socket-b"));
  assert.equal(registry.isBusy("@alice"), false);
  assert.equal(registry.create({ ...call, id: "call-3" }), true);
});

test("disconnecting either participant ends their active calls", () => {
  const registry = createCallRegistry();
  registry.create(call);
  registry.accept(call.id, "socket-b");
  const ended = registry.endForSocket("socket-b");
  assert.equal(ended.length, 1);
  assert.equal(ended[0].id, call.id);
  assert.equal(registry.get(call.id), undefined);
  assert.equal(registry.isBusy("@alice"), false);
});

test("offer and answer signals are restricted to their respective call participants", () => {
  const registry = createCallRegistry();
  registry.create(call);
  registry.accept(call.id, "socket-b");

  assert.equal(registry.canSignal(call.id, "socket-a", "call:offer"), true);
  assert.equal(registry.canSignal(call.id, "socket-b", "call:offer"), false);
  assert.equal(registry.canSignal(call.id, "socket-b", "call:answer"), true);
  assert.equal(registry.canSignal(call.id, "socket-a", "call:answer"), false);
  assert.equal(registry.canSignal(call.id, "socket-a", "call:ice-candidate"), true);
});
