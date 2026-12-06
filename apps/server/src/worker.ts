// The Worker: checks the origin, routes `GET /lobby/:id` (WebSocket) to the room object and answers `/health` (ADR 0028).

import { ErrorReason, generateLobbyId, parseLobbyId } from "protocol";

export { MatchRoom } from "./match-room";
export { Matchmaking } from "./matchmaking-object";

export interface Env {
  MATCH_ROOM: DurableObjectNamespace;
  /** The one global waiting list (`/queue`). */
  MATCHMAKING: DurableObjectNamespace;
  /** Comma-separated origins that may open a WebSocket, for example `https://primefall.vercel.app,http://localhost:5173`. */
  ALLOWED_ORIGINS: string;
}

const LOBBY_PATH = /^\/lobby\/([^/]+)$/;

const allowedOrigins = (env: Env): string[] =>
  env.ALLOWED_ORIGINS.split(",")
    .map((origin) => origin.trim())
    .filter(Boolean);

/** A plain-text answer with the CORS headers for an allowed origin. */
function plain(status: number, text: string, allowedOrigin?: string): Response {
  const headers = new Headers({ "Content-Type": "text/plain; charset=utf-8" });
  if (allowedOrigin) {
    headers.set("Access-Control-Allow-Origin", allowedOrigin);
    headers.set("Vary", "Origin");
  }
  return new Response(text, { status, headers });
}

const ID_ATTEMPTS = 5;

/** `POST /lobbies`: a room with a fresh Lobby id. The id is only a place to meet; Seats are guarded by their Seat Tokens. */
async function createLobbyRoom(request: Request, env: Env, allowed: string | undefined): Promise<Response> {
  if (!allowed) return plain(403, "Origin not allowed.");
  if (request.method !== "POST") return plain(405, "Use POST.", allowed);
  for (let attempt = 0; attempt < ID_ATTEMPTS; attempt += 1) {
    const lobbyId = generateLobbyId(() => crypto.getRandomValues(new Uint32Array(1))[0]! / 2 ** 32);
    const created = await env.MATCH_ROOM.get(env.MATCH_ROOM.idFromName(lobbyId)).fetch(new Request("https://room/create", { method: "POST", body: JSON.stringify({ id: lobbyId }) }));
    // 409: the id is already in use, so try another.
    if (created.status === 204) return new Response(JSON.stringify({ lobbyId }), { status: 201, headers: { "Content-Type": "application/json", "Access-Control-Allow-Origin": allowed, Vary: "Origin" } });
    if (created.status !== 409) break;
  }
  return plain(503, "Could not create a Lobby.", allowed);
}

/** `GET /queue` (WebSocket): the one global waiting list. */
function joinQueue(request: Request, env: Env, allowed: string | undefined): Promise<Response> | Response {
  if (!allowed) return plain(403, "Origin not allowed.");
  if (request.method !== "GET" || request.headers.get("Upgrade") !== "websocket") return plain(426, "Expected a WebSocket upgrade.", allowed);
  return env.MATCHMAKING.get(env.MATCHMAKING.idFromName("global")).fetch(request);
}

export async function handleRequest(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  const origin = request.headers.get("Origin") ?? undefined;
  const allowed = origin !== undefined && allowedOrigins(env).includes(origin) ? origin : undefined;

  if (url.pathname === "/health") return plain(200, "ok", allowed);
  // The server's clock in milliseconds: the client turns absolute deadlines into a countdown with it.
  if (url.pathname === "/time") return plain(200, String(Date.now()), allowed);
  if (request.method === "OPTIONS") return allowed ? new Response(null, { status: 204, headers: { "Access-Control-Allow-Origin": allowed, "Access-Control-Allow-Methods": "GET, POST", Vary: "Origin" } }) : plain(403, "Origin not allowed.");

  if (url.pathname === "/lobbies") return createLobbyRoom(request, env, allowed);

  if (url.pathname === "/queue") return joinQueue(request, env, allowed);

  const match = LOBBY_PATH.exec(url.pathname);
  if (!match) return plain(404, "Not found.", allowed);
  // Only a browser page of an allowed origin may open a room connection.
  if (!allowed) return plain(403, "Origin not allowed.");
  if (request.method !== "GET" || request.headers.get("Upgrade") !== "websocket") return plain(426, "Expected a WebSocket upgrade.", allowed);
  const lobbyId = parseLobbyId(decodeURIComponent(match[1]!));
  if (!lobbyId) return plain(400, ErrorReason.InvalidLobbyId, allowed);
  return env.MATCH_ROOM.get(env.MATCH_ROOM.idFromName(lobbyId)).fetch(request);
}

export default { fetch: handleRequest } satisfies ExportedHandler<Env>;
