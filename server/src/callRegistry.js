export function createCallRegistry() {
  const calls = new Map();
  const userCalls = new Map();

  function remove(call) {
    calls.delete(call.id);
    userCalls.delete(call.callerUserId);
    userCalls.delete(call.targetUserId);
  }

  return {
    isBusy(userId) {
      return userCalls.has(userId);
    },

    create(call) {
      if (userCalls.has(call.callerUserId) || userCalls.has(call.targetUserId)) {
        return false;
      }

      calls.set(call.id, { ...call, status: "ringing" });
      userCalls.set(call.callerUserId, call.id);
      userCalls.set(call.targetUserId, call.id);
      return true;
    },

    get(callId) {
      return calls.get(callId);
    },

    accept(callId, socketId) {
      const call = calls.get(callId);
      if (!call || call.targetSocketId !== socketId || call.status !== "ringing") {
        return false;
      }
      call.status = "active";
      return call;
    },

    reject(callId, socketId) {
      const call = calls.get(callId);
      if (!call || call.targetSocketId !== socketId || call.status !== "ringing") {
        return false;
      }
      remove(call);
      return call;
    },

    peerFor(callId, socketId) {
      const call = calls.get(callId);
      if (!call || call.status !== "active") return false;
      if (call.callerSocketId === socketId) return call.targetSocketId;
      if (call.targetSocketId === socketId) return call.callerSocketId;
      return false;
    },

    canSignal(callId, socketId, event) {
      const call = calls.get(callId);
      if (!call || call.status !== "active") return false;
      if (event === "call:offer") return call.callerSocketId === socketId;
      if (event === "call:answer") return call.targetSocketId === socketId;
      return [call.callerSocketId, call.targetSocketId].includes(socketId);
    },

    end(callId, socketId) {
      const call = calls.get(callId);
      if (!call || ![call.callerSocketId, call.targetSocketId].includes(socketId)) {
        return false;
      }
      remove(call);
      return call;
    },

    endForSocket(socketId) {
      const ended = [];
      for (const call of calls.values()) {
        if ([call.callerSocketId, call.targetSocketId].includes(socketId)) {
          ended.push(call);
          remove(call);
        }
      }
      return ended;
    },
  };
}
