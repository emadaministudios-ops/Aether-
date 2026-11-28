# Aether Executive Intelligence

Aether is a self-hosted executive assistant with a React dashboard and a Node.js/Express backend. It uses a server-side Gemini model to reason over conversations, invoke approved tools, and persist operational context.

## Current capabilities

- Think–Act–Observe agent loop powered by the Google Gemini API.
- SQLite-backed chat history, long-term preferences, working memory, and tool audit logs.
- Market quote and technical-strategy analysis with recorded paper-run results. This is analysis only; it does not submit live trades.
- Google Tasks integration using the signed-in user's Google OAuth access token. Task mutations are staged and require explicit confirmation in the UI.
- Sandboxed file workspace rooted at `workspace_sandbox/`; workspace paths reject traversal and symbolic-link escapes.
- Health endpoint and a React dashboard for the console, market strategy, Google Tasks, and memory logs.

## Requirements

- Node.js 22.13+ (the backend uses the built-in `node:sqlite` module).
- npm.
- A Gemini API key.
- Firebase project configuration for Google sign-in and Google Tasks.

## Local setup

1. Clone this repository.
2. Install dependencies:

   ```bash
   npm install
   ```

3. Copy `.env.example` to `.env` and set a valid `GEMINI_API_KEY`.
4. Start the development server:

   ```bash
   npm run dev
   ```

5. Open [http://localhost:3000](http://localhost:3000).

## Environment variables

| Variable | Required | Description |
| --- | --- | --- |
| `GEMINI_API_KEY` | Yes for AI reasoning | Server-side Gemini API key. Never expose it in browser code. |
| `FIREBASE_ADMIN_SERVICE_ACCOUNT_JSON` | Yes for private API | Firebase Admin service-account JSON, supplied as a secure server-side variable. |
| `FIREBASE_ALLOWED_UID` | Yes for private API | The one Firebase Authentication UID allowed to use this single-owner instance. |
| `AETHER_MODEL_ID` | No | Gemini model ID. Defaults to `gemini-4-hydrogen`. |
| `AETHER_DATA_DIR` | No | Persistent directory for SQLite data. Defaults to `./data`. Mount a persistent volume here when hosting. |
| `AETHER_WORKSPACE_DIR` | No | Root for Aether's file workspace. Defaults to `./workspace_sandbox`. |
| `PORT` | No | HTTP port; defaults to `3000`. |
| `NODE_ENV` | No | Set to `production` to serve the built Vite app instead of the development middleware. |

Firebase browser configuration is loaded from `firebase-applet-config.json`. Configure the Firebase Authentication authorized domains and Google OAuth consent/scope settings in the Firebase/Google Cloud consoles.

## Build and checks

```bash
npm run lint
npm run build
npm start
```

The repository should be treated as a development project until these commands and live integration checks have been run in the target environment. Google Tasks requires a real sign-in flow and configured OAuth consent. Market feeds may be unavailable or rate-limited and should be treated as informational.

## API overview

- `GET /api/health` — backend health and memory statistics.
- `POST /api/brain/think` — submit a prompt to the agent.
- `GET /api/memory/state` — retrieve chat, memory, integration, strategy, and audit state.
- `POST /api/strategy/run` — run a market-analysis cycle (paper results only).
- `GET /api/market/overview` — current watchlist overview.
- `/api/tasks` — Google Tasks proxy routes.

## Security and deployment notes

- Keep `.env`, service credentials, and live database files out of Git.
- The database contains personal conversation and memory data. Back it up privately and mount `AETHER_DATA_DIR` on persistent storage in production.
- Private API routes require a verified Firebase ID token and an explicit `FIREBASE_ALLOWED_UID` allow-list entry. The health endpoint remains public. This is a single-owner deployment model, not multi-tenant isolation. Configure both Firebase Admin variables before use; otherwise private API routes fail closed with HTTP 503.
- Do not configure live trading credentials or enable automatic order execution. Strategy results are analysis/paper outputs only.
- Configure CORS, rate limits, request-size limits, secure hosting, and backups before public deployment.

## Project layout

- `src/App.tsx` — dashboard and client-side application flow.
- `src/components/` — console, strategy, memory, tasks, sign-in, and confirmation UI.
- `src/server/brain.ts` — Gemini reasoning and tool orchestration.
- `src/server/tools.ts` — tool declarations, execution, and workspace sandbox.
- `src/server/memory.ts` — SQLite persistence and memory retrieval.
- `src/server/market.ts` — market data and technical strategy logic.
- `src/server/tasks.ts` — Google Tasks API integration.
- `server.ts` — Express API and Vite/production server.
