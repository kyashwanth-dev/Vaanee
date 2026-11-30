# Vaanee — private audio calling

Vaanee is a mobile-friendly audio-calling prototype. React handles the calling UI and browser media; Express and Socket.IO provide authenticated APIs, online presence, and WebRTC signaling. Call audio stays peer-to-peer by default. A participant can opt in to translate their own speech with Gemini Live and send the translated text to the other caller.

## Run locally

See [SETUP.md](SETUP.md) for the complete setup and run instructions.

Requirements: Node.js 20+, npm, and Docker (or a PostgreSQL 15+ instance).

```sh
docker compose up -d postgres
cp server/.env.example server/.env
# Set JWT_SECRET in server/.env to a random value of at least 32 characters.
npm install
npm run dev
```

Open [http://localhost:5173](http://localhost:5173). Register two accounts in separate browsers or browser profiles to try calling. The backend listens on port 4000; `GET /health` is its liveness endpoint. Run checks with `npm test` and create the frontend bundle with `npm run build`.

To use a different frontend origin, set `CLIENT_ORIGIN` in `server/.env`. The optional frontend variable `VITE_API_URL` changes the API/Socket.IO origin from `http://localhost:4000`.

## Architecture

```mermaid
flowchart LR
  A[React caller] <-->|REST: auth, search, contacts| B[Express API]
  C[React callee] <-->|REST: auth, search, contacts| B
  B <--> D[(PostgreSQL)]
  A <-->|Socket.IO: presence and call signaling| E[Socket.IO server]
  C <-->|Socket.IO: presence and call signaling| E
  A <-->|WebRTC audio: DTLS-SRTP| C
  A -. optional microphone audio .-> E
  C -. optional microphone audio .-> E
  E <-->|server-side websocket| G[Gemini Live API]
  A -. ICE connectivity checks .-> C
  C -. ICE connectivity checks .-> A
```

The API and Socket.IO server share one Node.js process and PostgreSQL pool. User accounts and contacts are stored in PostgreSQL. Presence and in-progress call state are held in memory; WebRTC SDP and ICE candidates are relayed through Socket.IO, while audio media flows directly between browsers. When a participant starts translation, their browser sends a copy of their microphone audio through the authenticated Socket.IO connection to a server-side Gemini Live websocket; stopping translation relays the translated text to the other caller. The Gemini API key is never sent to the browser. A signaling disconnect ends that socket's active call and translation session. Multiple signed-in sockets keep the user online, but a call is bound to the specific browser session that answered.

## Database schema

The schema is in `server/db/init.sql` and is applied at server startup. `pg_trgm` is enabled for user ID search.

```sql
CREATE TABLE users (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id VARCHAR(32) NOT NULL UNIQUE,
  name VARCHAR(80) NOT NULL,
  password_hash TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_seen TIMESTAMPTZ
);

CREATE TABLE contacts (
  owner_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  contact_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (owner_id, contact_id),
  CHECK (owner_id <> contact_id)
);
```

`user_id` is normalized to lowercase and unique. Passwords are bcrypt-hashed. Online state is derived from active Socket.IO sessions; `last_seen` is persisted when the user's final session disconnects.

## REST API

All endpoints are relative to `/api`. Except for register and login, send `Authorization: Bearer <token>`. Tokens expire after 12 hours.

| Method and path | Purpose |
| --- | --- |
| `POST /auth/register` | Create `{ userId, name, password }`; returns `{ token, user }` |
| `POST /auth/login` | Sign in with `{ userId, password }`; returns `{ token, user }` |
| `GET /me` | Get the signed-in user's public profile |
| `GET /users/search?q=@user` | Search by user ID; returns `{ users: [{ userId, name, online }] }` |
| `GET /contacts` | List contacts with online state and `lastSeen` |
| `POST /contacts` | Add `{ userId }` to the signed-in user's contacts |
| `DELETE /contacts/:userId` | Remove a contact |

User IDs must start with `@` and contain 3–30 letters, numbers, or underscores after it. Search results are limited to 20 users and exclude the signed-in account. If a call target is offline, `call:start` acknowledges `{ success: false, message: "User Offline" }`.

## Socket.IO events

Connect with the short-lived JWT in the Socket.IO auth payload: `io(API_URL, { auth: { token } })`.

| Direction | Event | Payload / acknowledgement |
| --- | --- | --- |
| Server → clients | `presence:update` | `{ userId, online, lastSeen? }` |
| Client → server | `call:start` | `{ userId }`; ack `{ success, callId? , message? }` |
| Server → callee | `call:incoming` | `{ type: "incoming_call", callId, from, callerName }` |
| Callee → server | `call:accept` / `call:reject` | `{ callId }`; ack `{ success, message? }` |
| Server → caller | `call:accepted` | `{ callId, userId, name }` |
| Server → caller | `call:rejected` | `{ callId }` |
| Client ↔ server ↔ peer | `call:offer` / `call:answer` | `{ callId, data: RTCSessionDescription }` |
| Client ↔ server ↔ peer | `call:ice-candidate` | `{ callId, data: RTCIceCandidate }` |
| Client → server | `call:end` | `{ callId }` |
| Server → peer | `call:ended` | `{ callId, reason: "hangup" | "disconnected" }` |
| Client → server | `translation:start` / `translation:stop` | `{ callId, targetLanguage }` / `{ callId }`; start requires an active call |
| Client → server | `translation:audio` | `{ callId, data }`; base64 PCM16 audio at 16 kHz |
| Server → client | `translation:update` | Interim/final transcript, translation, and session status |
| Client → server | `translation:send` | `{ callId, text, language }`; relays a translation to the other active caller |
| Server → peer | `translation:received` | `{ callId, text, language, from }` |

The signaling layer verifies that each call belongs to the sending socket, permits offers only from the caller and answers only from the callee, and allows one active/ringing call per user. WebRTC signaling payloads do not contain audio; while the send-translation control is active, the browser sends a copy of the user's microphone audio over the authenticated Socket.IO connection to Gemini Live. Pressing it again relays the resulting translated text to the other caller.

## End-to-end call flow

```mermaid
sequenceDiagram
  participant Caller as Caller browser
  participant Server as Node.js + Socket.IO
  participant DB as PostgreSQL
  participant Callee as Callee browser
  Caller->>Server: call:start {userId}
  Server->>DB: Look up target account
  Server->>Server: Check target presence and call availability
  alt Target offline
    Server-->>Caller: ack {success:false, message:"User Offline"}
  else Target online
    Server-->>Caller: ack {success:true, callId}
    Server-->>Callee: call:incoming {from, callerName, callId}
    Callee->>Callee: Request microphone; create RTCPeerConnection
    Callee->>Server: call:accept {callId}
    Server-->>Caller: call:accepted
    Caller->>Caller: Request microphone; create RTCPeerConnection
    Caller->>Caller: createOffer and setLocalDescription
    Caller->>Server: call:offer {callId, SDP}
    Server-->>Callee: call:offer {callId, SDP}
    Callee->>Callee: setRemoteDescription, createAnswer
    Callee->>Server: call:answer {callId, SDP}
    Server-->>Caller: call:answer {callId, SDP}
    Caller->>Caller: setRemoteDescription
    Caller-->>Server: call:ice-candidate
    Server-->>Callee: call:ice-candidate
    Callee-->>Server: call:ice-candidate
    Server-->>Caller: call:ice-candidate
    Caller->>Callee: ICE connectivity checks; encrypted audio
  end
```

Rejecting sends `call:reject` and informs the caller. Either participant can end an established call with `call:end`. If either signaling socket disconnects, the server ends the call and notifies the other socket. The frontend closes the peer connection, stops microphone tracks, and displays incoming/ongoing call states.

## Deployment notes

- Serve the app and API over HTTPS in production; browsers require a secure context for microphone access. Configure a strict production `CLIENT_ORIGIN`, a strong unique `JWT_SECRET`, PostgreSQL TLS, and secret management outside the repository.
- STUN is configured in the browser. Direct peer connectivity is not available on every network; production deployments should add a managed TURN service and supply its short-lived credentials through deployment configuration.
- Presence and call state are process-local. Horizontal scaling requires a shared Socket.IO adapter and shared presence/call coordination (for example Redis), plus sticky sessions when using long-polling.
- This prototype sends short-lived bearer tokens from the browser and does not persist them across reloads. Add operational monitoring, backup/restore procedures, abuse controls, and a production security review before a public launch.
- Browser microphone permissions and a working audio device are required. The demo uses audio-only `getUserMedia` and a public STUN endpoint.
- Live speech translation is opt-in per participant. Add `GEMINI_API_KEY` to `server/.env`; `GEMINI_LIVE_MODEL` defaults to `gemini-3.8-live`. Translation streams the participant's microphone audio to Google's Gemini API and is subject to the selected Google AI project's availability, quotas, and pricing.
