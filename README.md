# Vaanee — Indian-language translation calls

Vaanee helps people talk across Indian languages with translated captions during audio calls. Each caller can choose a preferred language and, when translation is enabled, Vaanee sends short speech clips to Sarvam Saaras v4 for transcription and Mayura for translation into the other caller's language. The React client handles calls and captions; Express and Socket.IO provide authenticated APIs, online presence, and WebRTC signaling. Call audio itself stays peer-to-peer.

## Run locally

See [SETUP.md](SETUP.md) for the complete setup and run instructions.

### Quick start with Docker Compose

**Download [`docker-compose.yml`](docker-compose.yml?raw=1)** into a folder, open a terminal in that folder, and run:

```sh
docker compose up
```

That Compose file is enough to start the full app locally: it brings up the web client, API, and PostgreSQL database using the published Docker images. You don't need to install Node.js or download the source code. Open [http://localhost:5173](http://localhost:5173) and register two accounts in separate browsers or browser profiles to test a call. To test translated captions too, create a `.env` file beside `docker-compose.yml` with `SARVAM_API_KEY=your_sarvam_api_key`; calls work without the key, but translation does not.

The API and Socket.IO server listen on port 4000, with `GET /health` as its liveness endpoint. PostgreSQL listens on localhost port 5432. To run from source instead, install Node.js 20+ and npm. Run checks with `npm test` and create the frontend bundle with `npm run build`.

No `.env` file is needed to start locally; Compose supplies development-only defaults for `DATABASE_URL` and `JWT_SECRET`. Replace the default secret before sharing the app beyond local development. `SARVAM_API_KEY` is needed for translated captions; without it, the app and audio calls still start, but translation is unavailable. See [SETUP.md](SETUP.md) for environment variables, local development, and Docker commands.

## Architecture

```mermaid
flowchart LR
  A[React caller] <-->|REST: auth, search, contacts| B[Express API]
  C[React callee] <-->|REST: auth, search, contacts| B
  B <--> D[(PostgreSQL)]
  A <-->|Socket.IO: presence and call signaling| E[Socket.IO server]
  C <-->|Socket.IO: presence and call signaling| E
  A <-->|WebRTC audio: DTLS-SRTP| C
  A -. opt-in audio clips .-> E
  E -. Saaras transcription + Mayura translation .-> C
  C -. opt-in audio clips .-> E
  E -. Saaras transcription + Mayura translation .-> A
  A -. ICE connectivity checks .-> C
  C -. ICE connectivity checks .-> A
```

The API and Socket.IO server share one Node.js process and PostgreSQL pool. User accounts, default speech languages, and contacts are stored in PostgreSQL. Presence and in-progress call state are held in memory; WebRTC SDP and ICE candidates are relayed through Socket.IO, while call audio flows directly between browsers. When a caller enables translation, the browser records short microphone clips, converts them to mono 16 kHz WAV, and sends them over the authenticated Socket.IO connection to the server. The server uses the server-side `SARVAM_API_KEY` with Saaras v4 and Mayura, then relays translated captions to the other active caller. The audio clips are processed in memory and are not stored.

## Database schema

The schema is in `server/db/init.sql` and is applied at server startup. `pg_trgm` is enabled for user ID search.

```sql
CREATE TABLE users (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id VARCHAR(32) NOT NULL UNIQUE,
  name VARCHAR(80) NOT NULL,
  password_hash TEXT NOT NULL,
  default_language VARCHAR(16) NOT NULL DEFAULT 'en-IN',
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

`user_id` is normalized to lowercase and unique. Passwords are bcrypt-hashed. Each account's default speech language is stored as a BCP 47 locale. Online state is derived from active Socket.IO sessions; `last_seen` is persisted when the user's final session disconnects.

## REST API

All endpoints are relative to `/api`. Except for register and login, send `Authorization: Bearer <token>`. Tokens expire after 12 hours.

| Method and path | Purpose |
| --- | --- |
| `POST /auth/register` | Create `{ userId, name, password }`; returns `{ token, user }` |
| `POST /auth/login` | Sign in with `{ userId, password }`; returns `{ token, user }` |
| `GET /me` | Get the signed-in user's public profile |
| `PATCH /me` | Update `{ defaultLanguage }` using a supported BCP 47 locale |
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
| Client → server | `speech:audio` | `{ callId, audio, mimeType }`; transcribes and translates an audio clip |
| Server → peer | `speech:received` | `{ callId, text, language, sourceLanguage, from }`; translated caption |

The signaling layer verifies that each call belongs to the sending socket, permits offers only from the caller and answers only from the callee, and allows one active/ringing call per user. WebRTC audio remains peer-to-peer unless a caller enables translation; then audio clips are accepted only from a participant in an active call, size-limited, processed by Sarvam, and only the translated text is sent to the peer.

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
    Callee->>Callee: Request microphone and create RTCPeerConnection
    Callee->>Server: call:accept {callId}
    Server-->>Caller: call:accepted
    Caller->>Caller: Request microphone and  create RTCPeerConnection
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

- Serve the app and API over HTTPS in production; browsers require a secure context for microphone access. Configure a strong unique `JWT_SECRET`, PostgreSQL TLS, and secret management outside the repository.
- STUN is configured in the browser. Direct peer connectivity is not available on every network; production deployments should add a managed TURN service and supply its short-lived credentials through deployment configuration.
- Presence and call state are process-local. Horizontal scaling requires a shared Socket.IO adapter and shared presence/call coordination (for example Redis), plus sticky sessions when using long-polling.
- This prototype sends short-lived bearer tokens from the browser and does not persist them across reloads. Add operational monitoring, backup/restore procedures, abuse controls, and a production security review before a public launch.
- Browser microphone permissions and a working audio device are required. The demo uses audio-only `getUserMedia` and a public STUN endpoint.
- Translation is opt-in per participant and requires browser `MediaRecorder` support plus a configured Sarvam API key. Only English (India) and the 10 Mayura-supported Indian languages are offered. Indic-to-Indic translation uses two Mayura calls through English; translation input is capped at Mayura's 1,000-character limit.
