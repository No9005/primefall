// The Worker: checks the origin, routes `GET /lobby/:id` (WebSocket) to the room object and answers `/health` (ADR 0028).

import { ErrorReason, parseLobbyId } from "protocol";

export { MatchRoom } from "./match-room";

export interface Env {
  MATCH_ROOM: DurableObjectNamespace;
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

export async function handleRequest(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  const origin = request.headers.get("Origin") ?? undefined;
  const allowed = origin !== undefined && allowedOrigins(env).includes(origin) ? origin : undefined;

  if (url.pathname === "/health") return plain(200, "ok", allowed);
  if (request.method === "OPTIONS") return allowed ? new Response(null, { status: 204, headers: { "Access-Control-Allow-Origin": allowed, "Access-Control-Allow-Methods": "GET", Vary: "Origin" } }) : plain(403, "Origin not allowed.");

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
