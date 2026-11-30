import React, { useCallback, useEffect, useRef, useState } from "react";
import { io } from "socket.io-client";
import { API_URL, api } from "./api.js";

const EMPTY_USER = { userId: "", name: "", online: false };
const SPEECH_LANGUAGES = [
  { code: "en-IN", name: "English (India)" },
  { code: "hi-IN", name: "Hindi" },
  { code: "ta-IN", name: "Tamil" },
  { code: "te-IN", name: "Telugu" },
  { code: "ml-IN", name: "Malayalam" },
  { code: "kn-IN", name: "Kannada" },
  { code: "bn-IN", name: "Bengali" },
  { code: "mr-IN", name: "Marathi" },
  { code: "gu-IN", name: "Gujarati" },
  { code: "pa-IN", name: "Punjabi" },
  { code: "or-IN", name: "Odia" },
  { code: "en-US", name: "English (US)" },
  { code: "es-ES", name: "Spanish" },
  { code: "fr-FR", name: "French" },
  { code: "de-DE", name: "German" },
  { code: "it-IT", name: "Italian" },
  { code: "ja-JP", name: "Japanese" },
  { code: "ko-KR", name: "Korean" },
  { code: "pt-BR", name: "Portuguese" },
  { code: "ru-RU", name: "Russian" },
  { code: "zh-CN", name: "Chinese" },
];

function getErrorMessage(error) {
  return error instanceof Error ? error.message : "Something went wrong.";
}

function languageName(code) {
  return SPEECH_LANGUAGES.find((language) => language.code === code)?.name ?? code;
}

export default function App() {
  const [token, setToken] = useState("");
  const [user, setUser] = useState(null);
  const [authError, setAuthError] = useState("");
  const [authLoading, setAuthLoading] = useState(false);
  const signOut = useCallback(() => {
    setToken("");
    setUser(null);
  }, []);

  if (!token || !user) {
    return (
      <AuthScreen
        error={authError}
        loading={authLoading}
        onSubmit={async (form, mode) => {
          setAuthLoading(true);
          setAuthError("");
          try {
            const result = await api(`/auth/${mode}`, {
              method: "POST",
              body: JSON.stringify(form),
            });
            setToken(result.token);
            setUser(result.user);
          } catch (error) {
            setAuthError(getErrorMessage(error));
          } finally {
            setAuthLoading(false);
          }
        }}
      />
    );
  }

  return (
    <CallApp
      token={token}
      user={user}
      onUserUpdate={setUser}
      onSignOut={signOut}
    />
  );
}

function AuthScreen({ error, loading, onSubmit }) {
  const [mode, setMode] = useState("login");
  const [form, setForm] = useState({ userId: "", name: "", password: "" });
  const registering = mode === "register";

  function submit(event) {
    event.preventDefault();
    void onSubmit(form, mode);
  }

  return (
    <main className="auth-page">
      <section className="auth-card">
        <BrandMark />
        <p className="eyebrow">PRIVATE AUDIO CALLS</p>
        <h1>{registering ? "Create your account" : "Welcome back"}</h1>
        <p className="muted">Talk face to face, wherever you are.</p>
        <form className="auth-form" onSubmit={submit}>
          {registering && (
            <label>
              Your name
              <input
                autoComplete="name"
                maxLength={80}
                onChange={(event) => setForm({ ...form, name: event.target.value })}
                placeholder="How people know you"
                required
                value={form.name}
              />
            </label>
          )}
          <label>
            User ID
            <input
              autoCapitalize="none"
              autoComplete="username"
              onChange={(event) => setForm({ ...form, userId: event.target.value })}
              placeholder="@yourname"
              required
              value={form.userId}
            />
            {registering && <span className="field-hint">Start with @. Letters, numbers, and _ are allowed.</span>}
          </label>
          <label>
            Password
            <input
              autoComplete={registering ? "new-password" : "current-password"}
              minLength={registering ? 10 : undefined}
              onChange={(event) => setForm({ ...form, password: event.target.value })}
              placeholder="At least 10 characters"
              required
              type="password"
              value={form.password}
            />
          </label>
          {error && <p className="form-error" role="alert">{error}</p>}
          <button className="primary-button wide-button" disabled={loading} type="submit">
            {loading ? "Please wait…" : registering ? "Create account" : "Sign in"}
          </button>
        </form>
        <p className="auth-switch">
          {registering ? "Already have an account?" : "New to Vaanee?"}{" "}
          <button
            className="text-button"
            onClick={() => {
              setMode(registering ? "login" : "register");
            }}
            type="button"
          >
            {registering ? "Sign in" : "Create account"}
          </button>
        </p>
      </section>
      <p className="auth-footer">Audio is peer-to-peer. Your calls are not stored.</p>
    </main>
  );
}

function CallApp({ token, user, onSignOut, onUserUpdate }) {
  const [contacts, setContacts] = useState([]);
  const [results, setResults] = useState([]);
  const [search, setSearch] = useState("");
  const [activeTab, setActiveTab] = useState("contacts");
  const [socketStatus, setSocketStatus] = useState("connecting");
  const [incoming, setIncoming] = useState(null);
  const [activeCall, setActiveCall] = useState(null);
  const [callError, setCallError] = useState("");
  const [notice, setNotice] = useState("");
  const [savingLanguage, setSavingLanguage] = useState(false);
  const [muted, setMuted] = useState(false);
  const [remoteStream, setRemoteStream] = useState(null);
  const [localStream, setLocalStream] = useState(null);
  const socketRef = useRef(null);
  const incomingRef = useRef(null);
  const peerRef = useRef(null);
  const localStreamRef = useRef(null);
  const activeCallIdRef = useRef("");
  const queuedCandidatesRef = useRef([]);
  incomingRef.current = incoming;

  const loadContacts = useCallback(async () => {
    const data = await api("/contacts", { token });
    setContacts(data.contacts);
  }, [token]);

  const closeMedia = useCallback(() => {
    peerRef.current?.close();
    peerRef.current = null;
    localStreamRef.current?.getTracks().forEach((track) => track.stop());
    localStreamRef.current = null;
    setLocalStream(null);
    activeCallIdRef.current = "";
    queuedCandidatesRef.current = [];
    setRemoteStream(null);
    setMuted(false);
  }, []);

  const clearCall = useCallback(() => {
    closeMedia();
    setIncoming(null);
    setActiveCall(null);
  }, [closeMedia]);

  const preparePeer = useCallback(async () => {
    if (peerRef.current) return peerRef.current;
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
    localStreamRef.current = stream;
    setLocalStream(stream);
    const peer = new RTCPeerConnection({
      iceServers: [{ urls: "stun:stun.l.google.com:19302" }],
    });
    stream.getAudioTracks().forEach((track) => peer.addTrack(track, stream));
    peer.ontrack = (event) => {
      const [audioStream] = event.streams;
      if (audioStream) setRemoteStream(audioStream);
    };
    peer.onicecandidate = (event) => {
      if (event.candidate && activeCallIdRef.current) {
        socketRef.current?.emit("call:ice-candidate", {
          callId: activeCallIdRef.current,
          data: event.candidate.toJSON(),
        });
      }
    };
    peer.onconnectionstatechange = () => {
      if (peer.connectionState === "failed" || peer.connectionState === "closed") {
        socketRef.current?.emit("call:end", { callId: activeCallIdRef.current });
        clearCall();
      }
    };
    peerRef.current = peer;
    return peer;
  }, [clearCall]);

  const drainCandidates = useCallback(async (peer) => {
    const candidates = queuedCandidatesRef.current;
    queuedCandidatesRef.current = [];
    for (const candidate of candidates) {
      await peer.addIceCandidate(new RTCIceCandidate(candidate));
    }
  }, []);

  const createOffer = useCallback(async () => {
    try {
      const peer = await preparePeer();
      const offer = await peer.createOffer();
      await peer.setLocalDescription(offer);
      socketRef.current?.emit("call:offer", {
        callId: activeCallIdRef.current,
        data: peer.localDescription,
      });
    } catch (error) {
      setCallError(`Could not access your microphone: ${getErrorMessage(error)}`);
      socketRef.current?.emit("call:end", { callId: activeCallIdRef.current });
      clearCall();
    }
  }, [clearCall, preparePeer]);

  useEffect(() => {
    void loadContacts().catch((error) => setNotice(getErrorMessage(error)));
    const socket = io(API_URL, { auth: { token }, transports: ["websocket", "polling"] });
    socketRef.current = socket;
    socket.on("connect", () => setSocketStatus("connected"));
    socket.on("disconnect", () => {
      setSocketStatus("connecting");
      if (activeCallIdRef.current || incomingRef.current) {
        closeMedia();
        setActiveCall(null);
        setIncoming(null);
        setCallError("Connection lost. The call has ended.");
      }
    });
    socket.on("connect_error", (error) => {
      setSocketStatus("offline");
      if (error.message === "unauthorized") onSignOut();
    });
    socket.on("presence:update", (presence) => {
      const applyPresence = (person) => person.userId === presence.userId
        ? { ...person, online: presence.online, lastSeen: presence.lastSeen ?? person.lastSeen }
        : person;
      setContacts((current) => current.map(applyPresence));
      setResults((current) => current.map(applyPresence));
    });
    socket.on("call:incoming", (call) => {
      setIncoming(call);
      setCallError("");
    });
    socket.on("call:accepted", (event) => {
      activeCallIdRef.current = event.callId;
      setIncoming(null);
      setActiveCall({ callId: event.callId, userId: event.userId, name: event.name, status: "connecting" });
      void createOffer();
    });
    socket.on("call:rejected", () => {
      clearCall();
      setCallError("The person you called couldn’t answer.");
    });
    socket.on("call:ended", (event) => {
      clearCall();
      if (event.reason === "disconnected") setCallError("The other person disconnected.");
    });
    socket.on("call:offer", async ({ callId, data }) => {
      try {
        activeCallIdRef.current = callId;
        const peer = await preparePeer();
        await peer.setRemoteDescription(new RTCSessionDescription(data));
        await drainCandidates(peer);
        const answer = await peer.createAnswer();
        await peer.setLocalDescription(answer);
        socket.emit("call:answer", { callId, data: peer.localDescription });
      } catch (error) {
        setCallError(`Could not accept the audio connection: ${getErrorMessage(error)}`);
        socket.emit("call:end", { callId });
        clearCall();
      }
    });
    socket.on("call:answer", async ({ data }) => {
      try {
        const peer = peerRef.current;
        if (!peer) return;
        await peer.setRemoteDescription(new RTCSessionDescription(data));
        await drainCandidates(peer);
      } catch (error) {
        setCallError(`Could not complete the audio connection: ${getErrorMessage(error)}`);
        clearCall();
      }
    });
    socket.on("call:ice-candidate", async ({ data }) => {
      try {
        const peer = peerRef.current;
        if (!peer) return;
        if (!peer.remoteDescription) {
          queuedCandidatesRef.current.push(data);
          return;
        }
        await peer.addIceCandidate(new RTCIceCandidate(data));
      } catch (error) {
        setCallError(`Could not connect audio: ${getErrorMessage(error)}`);
      }
    });

    return () => {
      socket.removeAllListeners();
      socket.disconnect();
      closeMedia();
      socketRef.current = null;
    };
  }, [
    clearCall,
    closeMedia,
    createOffer,
    drainCandidates,
    loadContacts,
    onSignOut,
    preparePeer,
    token,
  ]);

  async function searchUsers(event) {
    event.preventDefault();
    setNotice("");
    try {
      const data = await api(`/users/search?q=${encodeURIComponent(search)}`, { token });
      setResults(data.users);
      setActiveTab("search");
    } catch (error) {
      setNotice(getErrorMessage(error));
    }
  }

  async function addContact(userId) {
    try {
      await api("/contacts", { token, method: "POST", body: JSON.stringify({ userId }) });
      await loadContacts();
      setNotice(`${userId} added to contacts.`);
    } catch (error) {
      setNotice(getErrorMessage(error));
    }
  }

  async function removeContact(userId) {
    try {
      await api(`/contacts/${encodeURIComponent(userId)}`, { token, method: "DELETE" });
      setContacts((current) => current.filter((contact) => contact.userId !== userId));
    } catch (error) {
      setNotice(getErrorMessage(error));
    }
  }

  async function saveDefaultLanguage(defaultLanguage) {
    setSavingLanguage(true);
    setNotice("");
    try {
      const data = await api("/me", {
        token,
        method: "PATCH",
        body: JSON.stringify({ defaultLanguage }),
      });
      onUserUpdate(data.user);
      setNotice("Default speech language saved.");
    } catch (error) {
      setNotice(getErrorMessage(error));
    } finally {
      setSavingLanguage(false);
    }
  }

  function startCall(person) {
    setCallError("");
    socketRef.current?.emit("call:start", { userId: person.userId }, (response) => {
      if (!response?.success) {
        setCallError(response?.message === "User Offline" ? "User Offline" : response?.message ?? "Could not start call.");
        return;
      }
      activeCallIdRef.current = response.callId;
      setActiveCall({
        callId: response.callId,
        userId: person.userId,
        name: person.name,
        status: "ringing",
      });
    });
  }

  async function acceptCall() {
    if (!incoming) return;
    try {
      activeCallIdRef.current = incoming.callId;
      await preparePeer();
      setActiveCall({
        callId: incoming.callId,
        userId: incoming.from,
        name: incoming.callerName,
        status: "connecting",
      });
      setIncoming(null);
      socketRef.current?.emit("call:accept", { callId: incoming.callId }, (response) => {
        if (!response?.success) {
          setCallError(response?.message ?? "Call is no longer available.");
          clearCall();
        }
      });
    } catch (error) {
      socketRef.current?.emit("call:reject", { callId: incoming.callId });
      setIncoming(null);
      setCallError(`Microphone access is required to answer: ${getErrorMessage(error)}`);
    }
  }

  function rejectCall() {
    if (incoming) socketRef.current?.emit("call:reject", { callId: incoming.callId });
    setIncoming(null);
  }

  function endCall() {
    if (activeCallIdRef.current) {
      socketRef.current?.emit("call:end", { callId: activeCallIdRef.current });
    }
    clearCall();
  }

  function toggleMute() {
    const nextMuted = !muted;
    localStreamRef.current?.getAudioTracks().forEach((track) => {
      track.enabled = !nextMuted;
    });
    setMuted(nextMuted);
  }

  return (
    <main className="app-shell">
      <header className="topbar">
        <BrandMark />
        <div className="topbar-right">
          <span className={`connection-pill ${socketStatus}`}>
            <span className="status-dot" /> {socketStatus === "connected" ? "Connected" : socketStatus === "offline" ? "Reconnecting" : "Connecting"}
          </span>
          <div className="profile">
            <span className="avatar">{user.name.slice(0, 1).toUpperCase()}</span>
            <span className="profile-name">{user.name}</span>
            <button className="text-button" onClick={onSignOut} type="button">Sign out</button>
          </div>
        </div>
      </header>

      <section className="dashboard">
        <div className="welcome-row">
          <div>
            <p className="eyebrow">YOUR CALLS, SIMPLIFIED</p>
            <h1>Good to see you, {user.name.split(" ")[0]}</h1>
            <p className="muted">Find someone and start a private audio call.</p>
          </div>
          <div className="dashboard-preferences">
            <div className="user-tag">{user.userId}</div>
            <label className="language-preference">
              Default speech language
              <select
                disabled={savingLanguage}
                onChange={(event) => void saveDefaultLanguage(event.target.value)}
                value={user.defaultLanguage ?? "en-IN"}
              >
                {SPEECH_LANGUAGES.map(({ code, name }) => <option key={code} value={code}>{name}</option>)}
              </select>
            </label>
          </div>
        </div>

        <form className="search-bar" onSubmit={searchUsers}>
          <span className="search-icon" aria-hidden="true">⌕</span>
          <input
            aria-label="Search by user ID"
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Search by user ID"
            value={search}
          />
          <button className="primary-button" type="submit">Search</button>
        </form>

        {callError && <p className="notice error-notice" role="alert">{callError}</p>}
        {notice && <p className="notice" role="status">{notice}</p>}

        <nav className="tabs" aria-label="Your people">
          <button
            className={activeTab === "contacts" ? "tab active" : "tab"}
            onClick={() => setActiveTab("contacts")}
            type="button"
          >
            Contacts <span className="tab-count">{contacts.length}</span>
          </button>
          <button
            className={activeTab === "search" ? "tab active" : "tab"}
            onClick={() => setActiveTab("search")}
            type="button"
          >
            Search results <span className="tab-count">{results.length}</span>
          </button>
        </nav>

        {activeTab === "contacts" ? (
          <PeopleList
            empty="Your contacts will appear here. Search for someone to add them."
            people={contacts}
            onCall={startCall}
            onRemove={removeContact}
            showRemove
          />
        ) : (
          <PeopleList
            empty="Search for a user ID to find people on Vaanee."
            people={results}
            onAdd={addContact}
            onCall={startCall}
            showAdd
          />
        )}
      </section>

      {incoming && (
        <div className="modal-backdrop">
          <section aria-labelledby="incoming-title" aria-modal="true" className="incoming-card" role="dialog">
            <div className="call-avatar">{incoming.callerName.slice(0, 1).toUpperCase()}</div>
            <p className="eyebrow">INCOMING AUDIO CALL</p>
            <h2 id="incoming-title">{incoming.callerName}</h2>
            <p className="muted">{incoming.from}</p>
            <div className="call-actions">
              <button className="decline-button" onClick={rejectCall} type="button">Decline</button>
              <button className="accept-button" onClick={acceptCall} type="button">Answer</button>
            </div>
          </section>
        </div>
      )}

      {activeCall && (
        <CallPanel
          call={activeCall}
          defaultLanguage={user.defaultLanguage ?? "en-IN"}
          muted={muted}
          onEnd={endCall}
          onToggleMute={toggleMute}
          remoteStream={remoteStream}
          socket={socketRef.current}
        />
      )}
    </main>
  );
}

function PeopleList({ people, empty, onAdd, onCall, onRemove, showAdd = false, showRemove = false }) {
  if (!people.length) return <div className="empty-state"><span className="empty-icon">◎</span><p>{empty}</p></div>;

  return (
    <ul className="people-list">
      {people.map((person) => (
        <li className="person-row" key={person.userId}>
          <div className="person-avatar">{person.name.slice(0, 1).toUpperCase()}</div>
          <div className="person-details">
            <strong>{person.name}</strong>
            <span>{person.userId}</span>
          </div>
          <div className={`presence ${person.online ? "online" : "offline"}`}>
            <span className="status-dot" />
            {person.online ? "Online" : "Offline"}
          </div>
          <div className="row-actions">
            {showAdd && <button className="quiet-button" onClick={() => onAdd(person.userId)} type="button">Add</button>}
            {showRemove && <button className="quiet-button remove-button" onClick={() => onRemove(person.userId)} type="button">Remove</button>}
            {person.online
              ? <button className="call-button" onClick={() => onCall(person)} type="button"><span aria-hidden="true">☎</span> Call</button>
              : <span className="offline-label">Offline</span>}
          </div>
        </li>
      ))}
    </ul>
  );
}

function CallPanel({ call, defaultLanguage, muted, onEnd, onToggleMute, remoteStream, socket }) {
  const audioRef = useRef(null);
  const [audioRoutes, setAudioRoutes] = useState(null);
  const [audioRoute, setAudioRoute] = useState("earpiece");
  const [audioRouteError, setAudioRouteError] = useState("");
  const [speechEnabled, setSpeechEnabled] = useState(false);
  const [speechStatus, setSpeechStatus] = useState("off");
  const [speechError, setSpeechError] = useState("");
  const [deliveryStatus, setDeliveryStatus] = useState("");
  const [receivedTranscript, setReceivedTranscript] = useState(null);
  const [transcript, setTranscript] = useState("");

  useEffect(() => {
    if (audioRef.current) audioRef.current.srcObject = remoteStream;
  }, [remoteStream]);

  useEffect(() => {
    const handleReceivedTranscript = (event) => {
      if (event.callId === call.callId) setReceivedTranscript(event);
    };
    socket?.on("speech:received", handleReceivedTranscript);
    return () => socket?.off("speech:received", handleReceivedTranscript);
  }, [call.callId, socket]);

  useEffect(() => {
    if (muted && speechEnabled) {
      setSpeechEnabled(false);
      setDeliveryStatus("Speech recognition stopped because your microphone was muted.");
    }
  }, [muted, speechEnabled]);

  useEffect(() => {
    if (!speechEnabled) {
      setSpeechStatus("off");
      return undefined;
    }
    const SpeechRecognition = window.SpeechRecognition ?? window.webkitSpeechRecognition;
    if (!SpeechRecognition) {
      setSpeechEnabled(false);
      setSpeechError("Speech recognition is not supported by this browser.");
      return undefined;
    }

    let active = true;
    let restartTimer;
    let recognitionStarted = false;
    setTranscript("");
    setSpeechError("");
    setSpeechStatus("starting");
    const recognition = new SpeechRecognition();
    recognition.lang = defaultLanguage;
    recognition.continuous = true;
    recognition.interimResults = true;
    recognition.maxAlternatives = 1;
    recognition.onstart = () => {
      recognitionStarted = true;
      setSpeechStatus("listening");
    };
    recognition.onresult = (event) => {
      let finalText = "";
      let interimText = "";
      for (let index = event.resultIndex; index < event.results.length; index += 1) {
        const result = event.results[index];
        const text = result[0]?.transcript?.trim();
        if (!text) continue;
        if (result.isFinal) finalText = [finalText, text].filter(Boolean).join(" ");
        else interimText = [interimText, text].filter(Boolean).join(" ");
      }
      if (interimText) setTranscript(interimText);
      if (!finalText || !active) return;
      setTranscript(finalText);
      if (!socket?.connected) {
        setDeliveryStatus("Transcript was not sent because the signaling connection is unavailable.");
        return;
      }
      socket.emit("speech:send", {
        callId: call.callId,
        text: finalText,
        language: defaultLanguage,
      }, (response) => {
        setDeliveryStatus(response?.success ? "Transcript sent." : response?.message ?? "Could not send transcript.");
      });
    };
    recognition.onerror = (event) => {
      if (!active || event.error === "no-speech" || event.error === "aborted") return;
      setSpeechError(`Speech recognition failed: ${event.error}.`);
      setSpeechEnabled(false);
    };
    recognition.onend = () => {
      recognitionStarted = false;
      if (!active) return;
      restartTimer = window.setTimeout(() => {
        if (!active) return;
        try {
          recognition.start();
          recognitionStarted = true;
        } catch (error) {
          setSpeechError(`Could not restart speech recognition: ${getErrorMessage(error)}`);
          setSpeechEnabled(false);
        }
      }, 250);
    };
    try {
      recognition.start();
      recognitionStarted = true;
    } catch (error) {
      setSpeechError(`Could not start speech recognition: ${getErrorMessage(error)}`);
      setSpeechEnabled(false);
    }

    return () => {
      active = false;
      window.clearTimeout(restartTimer);
      recognition.onstart = null;
      recognition.onerror = null;
      recognition.onresult = null;
      recognition.onend = null;
      if (recognitionStarted) recognition.stop();
    };
  }, [call.callId, defaultLanguage, socket, speechEnabled]);

  useEffect(() => {
    let cancelled = false;
    const audio = audioRef.current;

    async function prepareAudioRoutes() {
      if (typeof audio?.setSinkId !== "function") {
        setAudioRouteError("Speaker and earpiece switching isn’t supported by this browser.");
        return;
      }

      try {
        const devices = await navigator.mediaDevices.enumerateDevices();
        if (cancelled) return;

        const outputs = devices.filter((device) => device.kind === "audiooutput");
        const earpiece = outputs.find((device) => /earpiece|earphone|receiver|headset/i.test(device.label));
        const speaker = outputs.find((device) => /speaker|loudspeaker/i.test(device.label));
        const physicalOutputs = outputs.filter((device) => device.deviceId !== "default" && device.deviceId !== "communications");
        const routes = earpiece && speaker && earpiece.deviceId !== speaker.deviceId
          ? { earpiece: earpiece.deviceId, speaker: speaker.deviceId }
          : physicalOutputs.length > 1
            ? { earpiece: physicalOutputs[0].deviceId, speaker: physicalOutputs[1].deviceId }
            : null;

        if (!routes) {
          if (typeof navigator.mediaDevices.selectAudioOutput === "function") {
            setAudioRoutes({ earpiece: "", speaker: "" });
            setAudioRouteError("Choose a speaker output the first time you switch.");
            return;
          }
          setAudioRouteError("This device doesn’t expose separate speaker and earpiece outputs.");
          return;
        }

        setAudioRoutes(routes);
        await audio.setSinkId(routes.earpiece);
      } catch (error) {
        if (!cancelled) setAudioRouteError(`Could not change audio output: ${getErrorMessage(error)}`);
      }
    }

    void prepareAudioRoutes();
    return () => {
      cancelled = true;
    };
  }, []);

  async function toggleAudioRoute() {
    const nextRoute = audioRoute === "speaker" ? "earpiece" : "speaker";
    try {
      let outputId = audioRoutes[nextRoute];
      if (nextRoute === "speaker" && !outputId && typeof navigator.mediaDevices.selectAudioOutput === "function") {
        outputId = (await navigator.mediaDevices.selectAudioOutput()).deviceId;
        setAudioRoutes((current) => ({ ...current, speaker: outputId }));
      }
      await audioRef.current.setSinkId(outputId);
      setAudioRoute(nextRoute);
      setAudioRouteError("");
    } catch (error) {
      setAudioRouteError(`Could not change audio output: ${getErrorMessage(error)}`);
    }
  }

  function toggleSpeechRecognition() {
    setDeliveryStatus("");
    setSpeechError("");
    setSpeechEnabled((enabled) => !enabled);
  }

  const statusText = call.status === "ringing"
    ? "Calling…"
    : remoteStream
      ? "Connected · audio only"
      : "Connecting audio…";

  return (
    <div className="modal-backdrop call-backdrop">
      <section aria-label="Ongoing audio call" className="call-card">
        <audio autoPlay ref={audioRef} />
        <div className="call-avatar live">{call.name.slice(0, 1).toUpperCase()}</div>
        <p className="eyebrow">VAANEE AUDIO</p>
        <h2>{call.name}</h2>
        <p className="muted">{call.userId}</p>
        <p className="call-status"><span className="status-dot online" />{statusText}</p>
        <section className="speech-panel" aria-label="Speech transcription">
          <div className="speech-controls">
            <span className="speech-language">{languageName(defaultLanguage)}</span>
            <button
              aria-pressed={speechEnabled}
              className={speechEnabled ? "speech-toggle selected" : "speech-toggle"}
              disabled={muted || !remoteStream}
              onClick={toggleSpeechRecognition}
              type="button"
            >
              {speechEnabled ? "Stop transcription" : "Transcribe my speech"}
            </button>
          </div>
          <p className="speech-privacy">
            Your browser's speech service may process microphone audio. Vaanee relays finalized text only to the other caller; no translation is performed.
          </p>
          {(speechEnabled || transcript) && (
            <div className="speech-captions" aria-live="polite">
              <span>Your speech</span>
              <p>{transcript || (speechStatus === "listening" ? "Listening…" : "Waiting for speech…")}</p>
            </div>
          )}
          {speechEnabled && (
            <p className="speech-status" role="status">
              {speechStatus === "listening" ? "Listening to your speech" : "Starting speech recognition…"}
            </p>
          )}
          {deliveryStatus && <p className="speech-status" role="status">{deliveryStatus}</p>}
          {receivedTranscript && (
            <p className="received-transcript" aria-live="polite">
              <span>Speech from {receivedTranscript.from} · {languageName(receivedTranscript.language)}</span>
              {receivedTranscript.text}
            </p>
          )}
          {speechError && <p className="audio-route-error" role="alert">{speechError}</p>}
        </section>
        <div className="call-actions">
          <button
            aria-pressed={audioRoute === "speaker"}
            className={audioRoute === "speaker" ? "control-button selected" : "control-button"}
            disabled={!audioRoutes}
            onClick={toggleAudioRoute}
            title={audioRouteError || undefined}
            type="button"
          >
            <span aria-hidden="true">{audioRoute === "speaker" ? "◖" : "◉"}</span>
            {audioRoute === "speaker" ? "Speaker" : "Earpiece"}
          </button>
          <button className={muted ? "control-button muted" : "control-button"} onClick={onToggleMute} type="button">
            <span aria-hidden="true">{muted ? "×" : "◖"}</span>{muted ? "Unmute" : "Mute"}
          </button>
          <button className="hangup-button" onClick={onEnd} type="button"><span aria-hidden="true">☎</span> End call</button>
        </div>
        {audioRouteError && <p className="audio-route-error" role="status">{audioRouteError}</p>}
        <p className="call-footnote">Your microphone audio is sent directly to the other person.</p>
      </section>
    </div>
  );
}

function BrandMark() {
  return (
    <div className="brand">
      <span className="brand-symbol" aria-hidden="true"><span /></span>
      <span>vaanee</span>
    </div>
  );
}
