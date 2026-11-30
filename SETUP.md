# Run Vaanee with Docker Compose

Docker Compose builds and runs the frontend, API/Socket.IO backend, and PostgreSQL. Node.js and npm are not needed on the host.

## Requirements

- Docker Engine with Docker Compose v2
- A browser with WebRTC and microphone support

## Start the app

From the repository root, run:

```sh
docker compose up --build
```

Open [http://localhost:8080](http://localhost:8080). The frontend, REST API, and Socket.IO signaling are available on this origin. The API health check is at [http://localhost:8080/health](http://localhost:8080/health).

The first start builds the images and initializes PostgreSQL. Later starts can use `docker compose up` without rebuilding. To run in the background, add `-d`; view output with `docker compose logs -f`.

## Configuration

The defaults are intended only for local development. Compose uses a development database password and JWT secret. For a different frontend port, set `APP_PORT` (for example `APP_PORT=9000 docker compose up --build`). To enable optional Sarvam transcription and translation, set `SARVAM_API_KEY` in the shell before starting:

```sh
SARVAM_API_KEY=your-key docker compose up --build
```

You can override the default JWT secret by setting `JWT_SECRET` in the shell. Use a unique random value of at least 32 characters outside local development. Do not expose this Compose setup directly to the public internet; production needs secure secrets, HTTPS, and a production database configuration.

## Stop and reset

Stop the containers but keep saved accounts and database data:

```sh
docker compose down
```

Delete the database volume and all Vaanee accounts:

```sh
docker compose down -v
```

The database data is stored in the `postgres_data` Docker volume. The database is only exposed to the other Compose services, not directly on the host.

## Troubleshooting

- Check service health and status with `docker compose ps`.
- Inspect logs with `docker compose logs -f backend` or `docker compose logs -f postgres`.
- If port 8080 is already in use, choose another with `APP_PORT=9000 docker compose up --build`, then open `http://localhost:9000`.
- If a rebuild is needed after changing source, run `docker compose up --build`.
- Browser microphone access generally requires `localhost` or HTTPS. Allow microphone access when prompted.

## Run without Docker (optional)

For frontend/backend development directly on the host, install Node.js 20+ and npm, then create `server/.env` from `server/.env.example`. Set `DATABASE_URL` to a reachable PostgreSQL instance and `JWT_SECRET` to a random value of at least 32 characters. Start PostgreSQL separately, then run:

```sh
npm install
npm run dev
```

Open [http://localhost:5173](http://localhost:5173). Vite proxies API and Socket.IO requests to the backend on port 4000.

Useful checks: `npm test` and `npm run build`.
