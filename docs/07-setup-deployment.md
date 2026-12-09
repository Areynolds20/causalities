# Setup and Deployment

## Requirements

* **Node.js 22.5 or newer.** Causalities uses the built-in `node:sqlite` module and has no native modules to compile.
* **For browser tests only:** Chrome or Chromium. Set `CHROME_PATH` if it is not at `/usr/bin/google-chrome`.

For free cloud options that need no local install (GitHub Codespaces, Render), see [`11-free-hosting.md`](11-free-hosting.md).

## Local development

```bash
npm install
npm run build                 # dist/server.js + dist/public/{index.html,app.js,styles.css}
npm start -- --demo           # seeds demo users + "The Brass Lantern" on first run
# open http://localhost:3000
npm test                      # unit + integration (Vitest)
npm run test:e2e              # builds, starts a throwaway server, drives 3 Chrome sessions
npm run typecheck
```

## Server options

| Flag | Environment variable | Default | Meaning |
|---|---|---|---|
| `--port` | `PORT` | `3000` | HTTP and WebSocket port |
| `--host` | `HOST` | `0.0.0.0` | Bind address |
| `--db` | `DB_PATH` | `data/causalities.sqlite` | SQLite database file |
| `--demo` | `SEED_DEMO=1` | off | Create the demo accounts and campaign if they do not exist |
| `--seed-only` | | | Seed the demo into the database and exit |
| | `ALLOW_ANY_ORIGIN=1` | off | Accept WebSocket connections from other origins (only needed behind unusual proxies) |
| | `NODE_ENV=production` | | Minify the client bundle at build time |

## Production deployment

1. Build:

   ```bash
   NODE_ENV=production npm ci && npm run build
   ```

2. Run `node --disable-warning=ExperimentalWarning dist/server.js --db /var/lib/causalities/db.sqlite` under a supervisor such as systemd, pm2 or a container. Keep the database on persistent storage. It is a single file in WAL mode, so back up the `.sqlite` file together with its `-wal` file, or use `sqlite3 db ".backup ..."`.
3. Put a TLS reverse proxy in front, such as nginx or Caddy. Forward `/ws` with WebSocket upgrade headers:

   ```nginx
   location / { proxy_pass http://127.0.0.1:3000; proxy_http_version 1.1;
                proxy_set_header Upgrade $http_upgrade; proxy_set_header Connection "upgrade";
                proxy_set_header Host $host; proxy_read_timeout 3600s; }
   ```

4. **Do not** use `--demo` on a public server. The demo passwords are published in this repository. Instead, log in and click **Create demo campaign** in the lobby: it builds the same tavern for your own account and leaves the heroes unassigned for your players. If you seeded the demo accounts anyway, delete them or change their passwords.

## Security notes

* Passwords are hashed with scrypt.
* Sessions are opaque 256-bit bearer tokens. Only their SHA-256 hashes are stored, they expire after 30 days, and logout revokes them along with their live sockets.
* The server sends these headers: a strict CSP (`script-src 'self'`), `X-Frame-Options: DENY`, `nosniff` and `no-referrer`.
* All game state changes are validated on the server: own-property id checks, numeric clamping and size limits.
* Rate limits and login throttles are kept in process memory. If you run more than one process, put a shared rate limiter in front, and route each campaign to a single process (sticky sessions), because live campaign state is held in memory and written through to SQLite.

## Docker (optional)

```dockerfile
FROM node:22-slim
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .
RUN NODE_ENV=production npm run build
EXPOSE 3000
CMD ["node", "--disable-warning=ExperimentalWarning", "dist/server.js", "--db", "/data/causalities.sqlite"]
```
