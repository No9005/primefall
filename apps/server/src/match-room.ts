// The Durable Object of one match room: only I/O. The rules are in room.ts; this class loads and saves the state,
// holds the WebSockets (hibernatable) and sends each connection what the rules say for its Seat.

import type { SeatId } from "game-core";
import { encodeMessage, ErrorReason, parseClientMessage, ServerMessageType } from "protocol";
import { applyEvent, connectOutputs, createRoom, type Output, restoreRoom, type Room, type RoomEvent, RoomPhase, type RoomSetup, seatForToken } from "./room";

const STORAGE_KEY = "room";

/** What a connection remembers across hibernation. */
interface Attachment {
  seat: SeatId;
}

export class MatchRoom {
  private room: Room | undefined;
  private readonly loaded: Promise<void>;

  constructor(private readonly ctx: DurableObjectState) {
    // A restart or eviction resumes the match from the saved state before any event is handled.
    this.loaded = ctx.blockConcurrencyWhile(async () => {
      const saved = await ctx.storage.get<{ version?: number }>(STORAGE_KEY);
      if (saved) this.room = await restoreRoom(saved);
    });
  }

  /** `POST /init` (internal: the Worker never routes it) creates the match; a WebSocket upgrade with `?token=` connects a Seat. */
  async fetch(request: Request): Promise<Response> {
    await this.loaded;
    const url = new URL(request.url);
    if (request.method === "POST" && url.pathname.endsWith("/init")) return this.init((await request.json()) as RoomSetup);
    if (request.headers.get("Upgrade") !== "websocket") return new Response("Expected a WebSocket upgrade.", { status: 426 });
    if (!this.room) return new Response(ErrorReason.LobbyNotFound, { status: 404 });
    const seat = seatForToken(this.room.state, url.searchParams.get("token") ?? "");
    if (!seat) return new Response(ErrorReason.NotSeated, { status: 403 });
    const pair = new WebSocketPair();
    await this.connect(seat, pair[1]);
    return new Response(null, { status: 101, webSocket: pair[0] });
  }

  async init(setup: RoomSetup): Promise<Response> {
    await this.loaded;
    if (this.room) return new Response(ErrorReason.WrongPhase, { status: 409 });
    this.room = createRoom(setup, { now: Date.now() });
    await this.save();
    return new Response(null, { status: 204 });
  }

  /** Accepts the server side of a connection for a Seat and sends it the match so far. */
  async connect(seat: SeatId, socket: WebSocket): Promise<void> {
    await this.loaded;
    this.ctx.acceptWebSocket(socket);
    socket.serializeAttachment({ seat } satisfies Attachment);
    if (this.room) this.send(await connectOutputs(this.room, seat));
  }

  async webSocketMessage(socket: WebSocket, data: string | ArrayBuffer): Promise<void> {
    const attachment = socket.deserializeAttachment() as Attachment | null;
    if (!attachment) return;
    const parsed = parseClientMessage(data);
    if (!parsed.ok) {
      socket.send(encodeMessage({ type: ServerMessageType.Error, reason: parsed.reason }));
      return;
    }
    await this.apply({ kind: "message", seat: attachment.seat, message: parsed.message });
  }

  async webSocketClose(socket: WebSocket): Promise<void> {
    socket.close();
  }

  async alarm(): Promise<void> {
    await this.apply({ kind: "alarm" });
  }

  private async apply(event: RoomEvent): Promise<void> {
    await this.loaded;
    if (!this.room) return;
    const outputs = await applyEvent(this.room, event, { now: Date.now() });
    await this.save();
    this.send(outputs);
  }

  /** Saves the state and sets the alarm for the planning timer. */
  private async save(): Promise<void> {
    if (!this.room) return;
    await this.ctx.storage.put(STORAGE_KEY, this.room.state);
    if (this.room.state.phase === RoomPhase.Playing) await this.ctx.storage.setAlarm(this.room.state.deadline);
    else await this.ctx.storage.deleteAlarm();
  }

  private send(outputs: readonly Output[]): void {
    for (const socket of this.ctx.getWebSockets()) {
      const attachment = socket.deserializeAttachment() as Attachment | null;
      for (const output of outputs) if (output.seat === attachment?.seat) socket.send(encodeMessage(output.message));
    }
  }
}
