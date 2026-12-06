// The one global Durable Object of Matchmaking: only I/O. The rules are in matchmaking.ts; this class loads and saves the
// waiting list, holds the WebSockets (hibernatable), makes the room of a Lobby and tells each human their Lobby id and token.

import { ClientMessageType, encodeMessage, ErrorReason, generateLobbyId, parseClientMessage, type ServerMessage, ServerMessageType } from "protocol";
import { generateSeatToken } from "./lobby";
import { applyMatchmakingEvent, createMatchmaking, type MatchmakingEnv, type MatchmakingEvent, type MatchmakingState, upgradeMatchmakingState } from "./matchmaking";
import { newBucket, type RateBucket, takeMessage } from "./rate-limit";
import type { Env } from "./worker";

const STATE_KEY = "waiting";

/** What a connection remembers across hibernation. */
interface Attachment {
  token?: string;
  bucket: RateBucket;
}

export class Matchmaking {
  private state: MatchmakingState = createMatchmaking();
  private readonly loaded: Promise<void>;

  constructor(
    private readonly ctx: DurableObjectState,
    private readonly env: Env,
  ) {
    this.loaded = ctx.blockConcurrencyWhile(async () => {
      const saved = await ctx.storage.get<{ version?: number }>(STATE_KEY);
      if (saved) this.state = upgradeMatchmakingState(saved);
    });
  }

  private matchmakingEnv(): MatchmakingEnv {
    return {
      now: Date.now(),
      newToken: () => generateSeatToken(crypto.getRandomValues(new Uint8Array(24))),
      newLobbyId: () => generateLobbyId(() => crypto.getRandomValues(new Uint32Array(1))[0]! / 2 ** 32),
      newSeed: () => crypto.getRandomValues(new Uint32Array(1))[0]!,
    };
  }

  async fetch(request: Request): Promise<Response> {
    await this.loaded;
    if (request.headers.get("Upgrade") !== "websocket") return new Response("Expected a WebSocket upgrade.", { status: 426 });
    const pair = new WebSocketPair();
    this.ctx.acceptWebSocket(pair[1]);
    pair[1].serializeAttachment({ bucket: newBucket(Date.now()) } satisfies Attachment);
    return new Response(null, { status: 101, webSocket: pair[0] });
  }

  async webSocketMessage(socket: WebSocket, data: string | ArrayBuffer): Promise<void> {
    const attachment = socket.deserializeAttachment() as Attachment | null;
    if (!attachment) return;
    const limited = takeMessage(attachment.bucket, Date.now());
    socket.serializeAttachment({ ...attachment, bucket: limited.bucket } satisfies Attachment);
    if (!limited.allowed) return this.reply(socket, { type: ServerMessageType.Error, reason: ErrorReason.RateLimited });
    const parsed = parseClientMessage(data);
    if (!parsed.ok) return this.reply(socket, { type: ServerMessageType.Error, reason: parsed.reason });
    if (parsed.message.type !== ClientMessageType.Queue && parsed.message.type !== ClientMessageType.Leave) {
      return this.reply(socket, { type: ServerMessageType.Error, reason: ErrorReason.WrongPhase });
    }
    await this.loaded;
    // Queueing again on a connection that waits replaces its entry instead of adding one.
    const message = parsed.message.type === ClientMessageType.Queue && attachment.token ? { ...parsed.message, seatToken: attachment.token } : parsed.message;
    await this.apply({ kind: "message", token: attachment.token, message }, socket);
  }

  async webSocketClose(socket: WebSocket): Promise<void> {
    const attachment = socket.deserializeAttachment() as Attachment | null;
    socket.close();
    await this.loaded;
    if (attachment?.token) await this.apply({ kind: "disconnect", token: attachment.token });
  }

  async alarm(): Promise<void> {
    await this.loaded;
    await this.apply({ kind: "alarm" });
  }

  private async apply(event: MatchmakingEvent, socket?: WebSocket): Promise<void> {
    const result = applyMatchmakingEvent(this.state, event, this.matchmakingEnv());
    // The room must exist before anybody is told to connect to it.
    if (result.lobby && !(await this.openRoom(result.lobby))) {
      for (const { token } of result.outputs) this.sendToToken(token, { type: ServerMessageType.Error, reason: ErrorReason.LobbyNotFound });
      this.state = result.state;
      return this.save();
    }
    this.state = result.state;
    if (socket && result.token) socket.serializeAttachment({ ...(socket.deserializeAttachment() as Attachment), token: result.token } satisfies Attachment);
    await this.save();
    if (socket) for (const message of result.reply) this.reply(socket, message);
    for (const { token, message } of result.outputs) this.sendToToken(token, message, message.type === ServerMessageType.Matched);
  }

  /** Creates the room of the Lobby. A taken id (about one in 900 million) fails the match and the humans are told. */
  private async openRoom(lobby: { lobbyId: string; members: unknown; hostToken: string }): Promise<boolean> {
    const room = this.env.MATCH_ROOM.get(this.env.MATCH_ROOM.idFromName(lobby.lobbyId));
    const created = await room.fetch(new Request("https://room/open", { method: "POST", body: JSON.stringify({ id: lobby.lobbyId, members: lobby.members, hostToken: lobby.hostToken }) }));
    return created.status === 204;
  }

  private async save(): Promise<void> {
    await this.ctx.storage.put(STATE_KEY, this.state);
    if (this.state.windowEndsAt === undefined) await this.ctx.storage.deleteAlarm();
    else await this.ctx.storage.setAlarm(this.state.windowEndsAt);
  }

  private reply(socket: WebSocket, message: ServerMessage): void {
    socket.send(encodeMessage(message));
  }

  /** `close`: the person has their Lobby, so the waiting connection is done. */
  private sendToToken(token: string, message: ServerMessage, close = false): void {
    for (const socket of this.ctx.getWebSockets()) {
      if ((socket.deserializeAttachment() as Attachment | null)?.token !== token) continue;
      this.reply(socket, message);
      if (close) socket.close(1000, "Matched");
    }
  }
}
