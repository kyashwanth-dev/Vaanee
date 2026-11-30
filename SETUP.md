# Vaanee setup and run guide

Vaanee has three local components:

- PostgreSQL 16, started by Docker Compose
- the Express and Socket.IO backend on port `4000`
- the React and Vite frontend on port `5173`

## Prerequisites

Install:

- Node.js 20 or newer
- npm
- Docker with Docker Compose
- a browser that supports WebRTC, microphone capture, and (optionally) `MediaRecorder`

Check the installed tools:

```sh
node --version
npm --version
docker compose version
```

## 1. Run the full app with Docker Compose

From the repository root, optionally copy the documented settings template and edit it:

```sh
cp .env.example .env
```

In Windows PowerShell:

```powershell
Copy-Item .env.example .env
```

Start the database, API/Socket.IO server, and frontend together:

```sh
docker compose up
```

Compose pulls `127yashu/vaanee-server:1.0.1` and `127yashu/vaanee-client:1.0.1` from Docker Hub (publish both tags first) and also pulls PostgreSQL if needed. Users do not need the source code or Dockerfile. It starts with no `.env` file by using development defaults. The available settings are:

| Variable | Required? | Purpose |
| --- | --- | --- |
| `POSTGRES_DB` | No | Database name; defaults to `vaanee`. |
| `POSTGRES_USER` | No | Database user; defaults to `vaanee`. |
| `POSTGRES_PASSWORD` | No | Local database password; defaults to a development-only value. Use URL-safe characters (for example, random hex) because Compose embeds it in `DATABASE_URL`. |
| `JWT_SECRET` | No for local startup | Signing secret; Compose supplies a development default. For local use, replace it with a unique value of at least 32 characters. |
| `SARVAM_API_KEY` | No | Sarvam subscription key for translated speech captions during calls. Leave blank to run calls without translation. |

`DATABASE_URL` is assembled inside Compose using the PostgreSQL settings and the internal hostname `postgres`. Do not set it to `localhost` for the containerized server. The server requires a database and a `JWT_SECRET`, so Compose supplies both; outside Compose, configure both in `server/.env`.

The published client image is configured to contact `http://localhost:4000`; this is correct when users open the app on the same computer running Docker. The app logs a warning if `SARVAM_API_KEY` is blank but still starts normally. Transcription and translation requests then report that Sarvam is not configured. Configure the key in `.env` and recreate the server (`docker compose up -d --force-recreate server`) to enable them.

| Component | Local URL |
| --- | --- |
| Frontend | `http://localhost:5173` |
| API and Socket.IO | `http://localhost:4000` |
| Health check | `http://localhost:4000/health` |
| PostgreSQL | `localhost:5432` |

PostgreSQL is bound to the local machine only. Its data persists in the `postgres_data` volume after `docker compose down`. The default credentials and JWT secret are for local development only; do not expose these services publicly or use the defaults in production.

## 2. Run from source for development

For the non-containerized Node.js workflow, create the backend environment file:

```sh
cp server/.env.example server/.env
```

On Windows PowerShell:

```powershell
Copy-Item server/.env.example server/.env
```

`server/.env.example` contains placeholders for `PORT`, `DATABASE_URL`, `JWT_SECRET`, optional `SARVAM_API_KEY`, and `NODE_ENV`. For source-based development, `DATABASE_URL` should use `localhost:5432` and match the database credentials. `DATABASE_URL` and a `JWT_SECRET` of at least 32 characters are required by the backend; `SARVAM_API_KEY` is optional.

Generate a unique JWT secret with Node.js:

```sh
node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
```

Set `SARVAM_API_KEY` in `server/.env` to enable Indian-language speech translation during calls. Vaanee sends short audio clips to Saaras v4 for transcription and translates the transcript with Mayura into the other caller's saved language; the key remains on the backend. Translation is opt-in during each call. If the key is absent, rejected, or rate-limited, or Sarvam cannot read the clip or is temporarily unavailable, the caller sees an error. Provider error details are included in the backend log; audio is not relayed as a caption when processing fails.

## 3. Install dependencies

From the repository root:

```sh
npm install
```

This installs dependencies for both npm workspaces: `server` and `client`.

## 4. Run the application

Run the backend and frontend together:

```sh
npm run dev
```

The command starts:

- frontend: <http://localhost:5173>
- backend API and Socket.IO server: <http://localhost:4000>
- health endpoint: <http://localhost:4000/health>

Verify the backend:

```sh
curl http://localhost:4000/health
```

The response should contain:

```json
{"status":"ok"}
```

Open <http://localhost:5173> in a browser. Register two accounts in separate browser profiles or browsers to test a call.

Stop the application with `Ctrl+C`.

## Optional frontend configuration

Set `VITE_API_URL` only when the backend uses an origin other than `http://localhost:4000`.

For example, create `client/.env.local`:

```dotenv
VITE_API_URL=http://localhost:4000
```

Restart Vite after changing this file. `VITE_API_URL` is embedded in the published client image; changing it for a remote deployment requires building and publishing a client image configured with the desired API URL.

## Useful commands

Run the backend and frontend together:

```sh
npm run dev
```

Run only the backend:

```sh
npm run dev --workspace server
```

Run only the frontend:

```sh
npm run dev --workspace client
```

Run the server tests:

```sh
npm test
```

Create the production frontend bundle:

```sh
npm run build
```

## Docker Compose commands

Check service status:

```sh
docker compose ps
```

View service logs:

```sh
docker compose logs -f
```

Stop the app while keeping database data:

```sh
docker compose down
```

Start the app again:

```sh
docker compose up -d
```

Reset the local database and delete all Vaanee accounts:

```sh
docker compose down -v
docker compose up
```

The `-v` option deletes the `postgres_data` volume.

## Troubleshooting

### Backend reports a missing environment variable

With Docker Compose, the required database URL and JWT secret have local defaults. For source-based development, confirm that `server/.env` contains `DATABASE_URL` and a `JWT_SECRET` of at least 32 characters. `SARVAM_API_KEY` is optional.

### Backend cannot connect to PostgreSQL

Check that Docker is running and PostgreSQL is healthy:

```sh
docker compose ps
docker compose logs postgres
```

Then restart the database:

```sh
docker compose restart postgres
```

### Port 4000 or 5173 is already in use

Stop the process using the port, or change the port mapping in `docker-compose.yml`. If the API's public port changes, also set `VITE_API_URL` to that browser-reachable URL and rebuild the frontend.

### Microphone access does not work

- Use a browser that permits microphone access.
- Open the frontend through `http://localhost:5173` or a secure HTTPS origin.
- Allow microphone permission when the browser prompts.
- Confirm that your operating system has selected an available microphone.
