// The Durable Object of one Lobby and its matches: only I/O. The rules are in lobby.ts and room.ts; this class loads and
// saves the state, holds the WebSockets (hibernatable) and sends each connection what the rules say for it.

import type { HeroClass, SeatId } from "game-core";
import { ClientMessageType, encodeMessage, ErrorReason, LobbyPhase, parseClientMessage, type ServerMessage, ServerMessageType } from "protocol";
import { applyLobbyEvent, createLobby, createMatchmadeLobby, generateSeatToken, type LobbyEnv, type LobbyEvent, type LobbyResult, type LobbyState, lobbyDeadline, lobbyMessage, upgradeLobbyState } from "./lobby";
import { newBucket, type RateBucket, takeMessage } from "./rate-limit";
import { applyEvent, connectOutputs, createRoom, type Output, restoreRoom, type Room, type RoomEvent, RoomPhase, type RoomSetup, seatForToken, seatStatesOutputs } from "./room";

/** What Matchmaking sends to open a Lobby: its id and the found humans with their Seats. */
export interface MatchmadeLobbySetup {
  id: string;
  members: { token: string; name: string; seat: SeatId; heroClass: HeroClass }[];
  hostToken: string;
}

const ROOM_KEY = "room";
const LOBBY_KEY = "lobby";

/** What a connection remembers across hibernation. `seat` is set for a connection opened with a room Seat Token directly. */
/** The close code after a kick; the browser does not reconnect on it. */
export const KICKED_CLOSE_CODE = 4001;

interface Attachment {
  token?: string;
  seat?: SeatId;
  bucket: RateBucket;
}

const LOBBY_MESSAGES: string[] = [
  ClientMessageType.Join,
  ClientMessageType.ChooseSeat,
  ClientMessageType.AddAi,
  ClientMessageType.RemoveAi,
  ClientMessageType.Kick,
  ClientMessageType.Ready,
  ClientMessageType.MoveSeat,
  ClientMessageType.StartMatch,
  ClientMessageType.PlayAgain,
  ClientMessageType.Leave,
];

export class MatchRoom {
  private room: Room | undefined;
  private lobby: LobbyState | undefined;
  private readonly loaded: Promise<void>;

  constructor(private readonly ctx: DurableObjectState) {
    // A restart or eviction resumes from the saved state before any event is handled.
    this.loaded = ctx.blockConcurrencyWhile(async () => {
      const savedLobby = await ctx.storage.get<{ version?: number }>(LOBBY_KEY);
      if (savedLobby) this.lobby = upgradeLobbyState(savedLobby);
      const saved = await ctx.storage.get<{ version?: number }>(ROOM_KEY);
      if (saved) this.room = await restoreRoom(saved);
    });
  }

  private lobbyEnv(): LobbyEnv {
    return { now: Date.now(), newToken: () => generateSeatToken(crypto.getRandomValues(new Uint8Array(24))), newSeed: () => crypto.getRandomValues(new Uint32Array(1))[0]! };
  }

  /**
   * Internal (the Worker routes only `POST /lobbies` to `/create`): `POST /create` makes the Lobby with its id; `POST /open` makes the Lobby of Matchmaking's humans; `POST /init` starts
   * a match without a Lobby. A WebSocket upgrade connects; `?token=` returns to a Seat Token already known.
   */
  async fetch(request: Request): Promise<Response> {
    await this.loaded;
    const url = new URL(request.url);
    if (request.method === "POST" && url.pathname.endsWith("/create")) return this.create(((await request.json()) as { id: string }).id);
    if (request.method === "POST" && url.pathname.endsWith("/open")) return this.open((await request.json()) as MatchmadeLobbySetup);
    if (request.method === "POST" && url.pathname.endsWith("/init")) return this.init((await request.json()) as RoomSetup);
    if (request.headers.get("Upgrade") !== "websocket") return new Response("Expected a WebSocket upgrade.", { status: 426 });
    return this.upgrade(url);
  }

  /** Opens a WebSocket for a Lobby or room that exists; `?token=` returns to a Seat Token already known. */
  private async upgrade(url: URL): Promise<Response> {
    if (!this.room && !this.lobby) return new Response(ErrorReason.LobbyNotFound, { status: 404 });
    const token = url.searchParams.get("token") ?? undefined;
    const seat = this.room && token ? seatForToken(this.room.state, token) : undefined;
    const known = token !== undefined && this.lobby?.members.some((member) => member.token === token);
    if (token !== undefined && !seat && !known && !this.lobby) return new Response(ErrorReason.NotSeated, { status: 403 });
    const pair = new WebSocketPair();
    await this.connect(seat, pair[1], known ? token : undefined);
    return new Response(null, { status: 101, webSocket: pair[0] });
  }

  async create(id: string): Promise<Response> {
    await this.loaded;
    if (this.lobby || this.room) return new Response(ErrorReason.WrongPhase, { status: 409 });
    this.lobby = createLobby(id, Date.now());
    await this.save();
    return new Response(null, { status: 204 });
  }

  /** Internal (Matchmaking): opens the Lobby of the humans it found. They hold their Seats and connect with their Seat Tokens. */
  async open(setup: MatchmadeLobbySetup): Promise<Response> {
    await this.loaded;
    if (this.lobby || this.room) return new Response(ErrorReason.WrongPhase, { status: 409 });
    this.lobby = createMatchmadeLobby(setup.id, Date.now(), setup.members, setup.hostToken);
    await this.save();
    return new Response(null, { status: 204 });
  }

  async init(setup: RoomSetup): Promise<Response> {
    await this.loaded;
    if (this.room) return new Response(ErrorReason.WrongPhase, { status: 409 });
    this.room = createRoom(setup, { now: Date.now() });
    await this.save();
    return new Response(null, { status: 204 });
  }

  /** Accepts the server side of a connection and sends it what it may see so far. */
  async connect(seat: SeatId | undefined, socket: WebSocket, token?: string): Promise<void> {
    await this.loaded;
    // A second connection with the same Seat Token replaces the first.
    for (const other of this.ctx.getWebSockets()) {
      const sameToken = token !== undefined && (other.deserializeAttachment() as Attachment | null)?.token === token;
      const sameSeat = seat !== undefined && this.seatOf(other) === seat;
      if (sameToken || sameSeat) other.close(4000, "Replaced by a new connection");
    }
    this.ctx.acceptWebSocket(socket);
    socket.serializeAttachment({ seat, bucket: newBucket(Date.now()) } satisfies Attachment);
    // A known Seat Token rejoins through the Lobby, which also tells the connection the match so far.
    if (token && this.lobby) await this.applyLobby({ kind: "message", token, message: { type: ClientMessageType.Join, name: "-", seatToken: token } }, socket);
    else if (seat && this.room) this.send(await connectOutputs(this.room, seat));
    this.sendSeatStates();
  }

  async webSocketMessage(socket: WebSocket, data: string | ArrayBuffer): Promise<void> {
    const attachment = socket.deserializeAttachment() as Attachment | null;
    if (!attachment) return;
    const limited = takeMessage(attachment.bucket, Date.now());
    socket.serializeAttachment({ ...attachment, bucket: limited.bucket } satisfies Attachment);
    if (!limited.allowed) return this.reply(socket, { type: ServerMessageType.Error, reason: ErrorReason.RateLimited });
    const parsed = parseClientMessage(data);
    if (!parsed.ok) return this.reply(socket, { type: ServerMessageType.Error, reason: parsed.reason });
    await this.loaded;
    // Leaving a running match hands the Seat to the AI (Takeover) as well as telling the Lobby.
    const leavingSeat = parsed.message.type === ClientMessageType.Leave && this.room?.state.phase === RoomPhase.Playing ? this.seatOf(socket) : undefined;
    if (this.lobby && LOBBY_MESSAGES.includes(parsed.message.type)) {
      await this.applyLobby({ kind: "message", token: attachment.token, message: parsed.message }, socket);
      if (leavingSeat) await this.apply({ kind: "leave", seat: leavingSeat });
      return;
    }
    if (parsed.message.type === ClientMessageType.Leave) {
      if (leavingSeat) await this.apply({ kind: "leave", seat: leavingSeat });
      return;
    }
    const seat = this.seatOf(socket);
    if (!seat) return this.reply(socket, { type: ServerMessageType.Error, reason: ErrorReason.NotSeated });
    await this.apply({ kind: "message", seat, message: parsed.message });
  }

  async webSocketClose(socket: WebSocket): Promise<void> {
    const attachment = socket.deserializeAttachment() as Attachment | null;
    socket.close();
    await this.loaded;
    // A connection replaced by a newer one with the same token must not mark the person as gone.
    const stillThere = attachment?.token !== undefined && this.ctx.getWebSockets().some((other) => other !== socket && (other.deserializeAttachment() as Attachment | null)?.token === attachment.token);
    if (attachment?.token && this.lobby && !stillThere) await this.applyLobby({ kind: "disconnect", token: attachment.token });
    this.sendSeatStates(socket);
  }

  private seatOf(socket: WebSocket): SeatId | undefined {
    const attachment = socket.deserializeAttachment() as Attachment | null;
    return attachment?.seat ?? (this.room && attachment?.token ? seatForToken(this.room.state, attachment.token) : undefined);
  }

  /** Tells every Seat who plays which Seat: human, AI, disconnected or in Takeover. `closing` is a socket that no longer counts. */
  private sendSeatStates(closing?: WebSocket): void {
    if (!this.room) return;
    const connected = this.ctx.getWebSockets().filter((socket) => socket !== closing).flatMap((socket) => this.seatOf(socket) ?? []);
    this.send(seatStatesOutputs(this.room.state, connected));
  }

  async alarm(): Promise<void> {
    await this.loaded;
    if (this.lobby && (await this.expireIfIdle())) return;
    await this.apply({ kind: "alarm" });
  }

  /** Deletes the Lobby and everything it saved when it has been idle too long. */
  private async expireIfIdle(): Promise<boolean> {
    if (!this.lobby || !applyLobbyEvent(this.lobby, { kind: "alarm" }, this.lobbyEnv()).expired) return false;
    for (const socket of this.ctx.getWebSockets()) socket.close(1000, "Lobby closed");
    this.lobby = undefined;
    this.room = undefined;
    await this.ctx.storage.deleteAlarm();
    await this.ctx.storage.deleteAll();
    return true;
  }

  private async applyLobby(event: LobbyEvent, socket?: WebSocket): Promise<void> {
    if (!this.lobby) return;
    const before = this.lobby.phase;
    const result: LobbyResult = applyLobbyEvent(this.lobby, event, this.lobbyEnv());
    this.lobby = result.state;
    if (socket && result.token) {
      const attachment = socket.deserializeAttachment() as Attachment;
      socket.serializeAttachment({ ...attachment, token: result.token } satisfies Attachment);
    }
    if (result.start) this.room = createRoom(result.start, { now: Date.now() });
    // A new match starts from a Lobby that opened again: the old room is gone.
    if (before === LobbyPhase.Finished && result.state.phase === LobbyPhase.Open) {
      this.room = undefined;
      await this.ctx.storage.delete(ROOM_KEY);
    }
    await this.save();
    if (socket) for (const message of result.reply) this.reply(socket, message);
    for (const { token, message } of result.outputs) {
      this.sendToToken(token, message);
      if (message.type === ServerMessageType.Kicked) this.closeToken(token);
    }
    if (this.room) for (const seat of this.seatsToWelcome(result)) this.send(await connectOutputs(this.room, seat));
  }

  /** The Seats that need the match so far: all human Seats after a start, the returning one after a rejoin. */
  private seatsToWelcome(result: LobbyResult): SeatId[] {
    if (!this.room) return [];
    if (result.start) return (Object.entries(this.room.state.seats) as [SeatId, { kind: string }][]).filter(([, seat]) => seat.kind === "human").map(([seat]) => seat);
    const seat = result.token ? seatForToken(this.room.state, result.token) : undefined;
    return seat ? [seat] : [];
  }

  private async apply(event: RoomEvent): Promise<void> {
    if (!this.room) return;
    const outputs = await applyEvent(this.room, event, { now: Date.now() });
    if (this.lobby?.phase === LobbyPhase.Playing && this.room.state.phase === RoomPhase.Finished) {
      this.lobby = applyLobbyEvent(this.lobby, { kind: "matchFinished" }, this.lobbyEnv()).state;
      for (const member of this.lobby.members) this.sendToToken(member.token, lobbyMessage(this.lobby));
    }
    await this.save();
    this.send(outputs);
    this.sendSeatStates();
  }

  /** Saves the state and sets the alarm for the next thing due: the planning timer or the idle deletion of the Lobby. */
  private async save(): Promise<void> {
    if (this.lobby) await this.ctx.storage.put(LOBBY_KEY, this.lobby);
    if (this.room) await this.ctx.storage.put(ROOM_KEY, this.room.state);
    const due = [this.room?.state.phase === RoomPhase.Playing ? this.room.state.deadline : undefined, this.lobby ? lobbyDeadline(this.lobby) : undefined].filter((time): time is number => time !== undefined);
    if (due.length > 0) await this.ctx.storage.setAlarm(Math.min(...due));
    else await this.ctx.storage.deleteAlarm();
  }

  private reply(socket: WebSocket, message: ServerMessage): void {
    socket.send(encodeMessage(message));
  }

  /** Closes the connections of a human the host put out; the code tells the browser not to come back by itself. */
  private closeToken(token: string): void {
    for (const socket of this.ctx.getWebSockets()) if ((socket.deserializeAttachment() as Attachment | null)?.token === token) socket.close(KICKED_CLOSE_CODE, "Removed by the host");
  }

  private sendToToken(token: string, message: ServerMessage): void {
    for (const socket of this.ctx.getWebSockets()) if ((socket.deserializeAttachment() as Attachment | null)?.token === token) this.reply(socket, message);
  }

  private send(outputs: readonly Output[]): void {
    for (const socket of this.ctx.getWebSockets()) {
      const attachment = socket.deserializeAttachment() as Attachment | null;
      const seat = attachment?.seat ?? (this.room && attachment?.token ? seatForToken(this.room.state, attachment.token) : undefined);
      for (const output of outputs) if (output.seat === seat) this.reply(socket, output.message);
    }
  }
}
