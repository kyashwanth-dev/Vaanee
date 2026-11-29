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
- a browser that supports WebRTC and microphone capture

Check the installed tools:

```sh
node --version
npm --version
docker compose version
```

## 1. Start PostgreSQL

From the repository root, start the database:

```sh
docker compose up -d postgres
```

Docker creates a database named `vaanee` with these development credentials:

| Setting | Value |
| --- | --- |
| Host | `localhost` |
| Port | `5432` |
| Database | `vaanee` |
| User | `vaanee` |
| Password | `vaanee_dev_password` |

Wait until PostgreSQL is healthy:

```sh
docker compose ps
```

The `postgres` service should show as healthy.

### Using GitHub Codespaces

If you are running the app in a Codespace, `localhost` refers to the Codespace, not your personal computer. So a PostgreSQL container started on your PC is not reachable at `localhost:5432` from the Codespace.

The Compose file already maps port `5432` from the container to port `5432` on your PC. That mapping alone does not connect the Codespace to your PC. Do not open PostgreSQL port `5432` to the public internet: this project's Compose configuration uses a known development password, and PostgreSQL should not be exposed as a public service.

For local testing, choose one of these options:

1. **Run PostgreSQL in the Codespace** (simplest): run `docker compose up -d postgres` in the Codespace terminal and keep the example `DATABASE_URL` host as `localhost`.
2. **Use a managed PostgreSQL database**: configure its connection details in `server/.env`, restrict access to trusted clients where supported, and use a unique strong password.
3. **Connect to PostgreSQL on your PC through a private network or authenticated tunnel**: ensure port `5432` is reachable only through that private connection, use a unique strong database password, and set `DATABASE_URL` to the private address reachable from the Codespace. Do not use the PC's public IP with an unrestricted firewall/router rule.

## 2. Configure the backend

Create the backend environment file:

```sh
cp server/.env.example server/.env
```

On Windows PowerShell:

```powershell
Copy-Item server/.env.example server/.env
```

The example file contains:

```dotenv
PORT=4000
DATABASE_URL=postgres://vaanee:vaanee_dev_password@localhost:5432/vaanee
JWT_SECRET=replace-with-a-random-secret-at-least-32-characters
CLIENT_ORIGIN=http://localhost:5173
NODE_ENV=development
```

Replace `JWT_SECRET` with a unique random value of at least 32 characters. Generate one with Node.js:

```sh
node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
```

The example config sets `AWS_REGION=us-east-1`; change it if you use another region enabled for Amazon Transcribe Streaming and Amazon Translate. The AWS identity needs `transcribe:StartStreamTranscription` and `translate:TranslateText` permissions. A least-privilege policy containing only those actions is provided at `server/aws/vaanee-captions-policy.json`. Create an IAM policy from that file and attach it to the identity used by the backend (prefer an IAM role for deployment). For example, with the AWS CLI:

```sh
aws iam create-policy \
  --policy-name VaaneeCaptionsAccess \
  --policy-document file://server/aws/vaanee-captions-policy.json
```

Attach the created policy to the backend's IAM role, or use an AWS profile for local development:

```sh
aws configure --profile vaanee
AWS_PROFILE=vaanee npm run dev --workspace server
```

The AWS SDK uses its standard credential provider chain. Do not put AWS credentials in frontend configuration or commit them to the repository. Live caption processing reports an error in the call if the AWS region or credentials are unavailable. The backend refuses to start if `DATABASE_URL` or `JWT_SECRET` is missing, or if `JWT_SECRET` is shorter than 32 characters.

### Optional: use Floci Cloud locally

Start the Floci Cloud container:

```sh
docker run -d --name floci \
  -p 4566:4566 \
  -v /var/run/docker.sock:/var/run/docker.sock \
  floci/floci:latest
```

In `server/.env`, add the local endpoint and Floci's test credentials:

```dotenv
AWS_ENDPOINT_URL=http://localhost:4566
AWS_ACCESS_KEY_ID=test
AWS_SECRET_ACCESS_KEY=test
AWS_DEFAULT_REGION=us-east-1
```

`AWS_ENDPOINT_URL` directs both AWS clients to Floci; remove it and use real AWS credentials when switching back to AWS. Mounting the Docker socket gives the Floci container control over the host Docker daemon, so use this only in a trusted local development environment. Floci currently supports batch Transcribe jobs, not the `StartStreamTranscription` API this app uses; its [Translate implementation](https://floci.io/floci/services/translate/) returns the input text unchanged. So this emulator can help test endpoint wiring, but it cannot provide working live captions or real translation. Use AWS for end-to-end caption testing; see Floci's [Transcribe support](https://floci.io/floci/services/transcribe/).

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

Restart Vite after changing this file.

The backend's `CLIENT_ORIGIN` must match the frontend origin that is allowed to connect.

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

## Docker database commands

Check service status:

```sh
docker compose ps
```

View PostgreSQL logs:

```sh
docker compose logs -f postgres
```

Stop PostgreSQL while keeping its data:

```sh
docker compose down
```

Start PostgreSQL again:

```sh
docker compose up -d postgres
```

Reset the local database and delete all Vaanee accounts:

```sh
docker compose down -v
docker compose up -d postgres
```

The `-v` option deletes the `postgres_data` volume.

## Troubleshooting

### Backend reports a missing environment variable

Confirm that `server/.env` exists and contains `DATABASE_URL`, `JWT_SECRET`, and `CLIENT_ORIGIN`.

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

Stop the process using the port, or change the port configuration. Update `CLIENT_ORIGIN` if you change the frontend port.

### Microphone access does not work

- Use a browser that permits microphone access.
- Open the frontend through `http://localhost:5173` or a secure HTTPS origin.
- Allow microphone permission when the browser prompts.
- Confirm that your operating system has selected an available microphone.
