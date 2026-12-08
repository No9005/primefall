// What both Durable Objects do with their WebSockets (ADR 0028): a token bucket per connection, what a connection
// remembers across hibernation, reading a message, answering and sending by Seat Token, and the server's randomness.

import type { SeatId } from "game-core";
import { type ClientMessage, encodeMessage, ErrorReason, generateLobbyId, parseClientMessage, type ServerMessage, ServerMessageType } from "protocol";
import { generateSeatToken } from "./lobby";

interface RateBucket {
  tokens: number;
  updatedAt: number;
}

/** @internal Exported for its test. */
export const RATE_BURST = 20;
const RATE_PER_SECOND = 5;

/** @internal Exported for its test. */
export const newBucket = (now: number): RateBucket => ({ tokens: RATE_BURST, updatedAt: now });

/**
 * Takes one message from the bucket; `allowed` is false when the connection sends too fast. A burst is allowed, the
 * long-run rate is capped. Pure: time comes in as `now`.
 * @internal Exported for its test.
 */
export function takeMessage(bucket: RateBucket, now: number): { bucket: RateBucket; allowed: boolean } {
  const refilled = Math.min(RATE_BURST, bucket.tokens + (Math.max(0, now - bucket.updatedAt) / 1000) * RATE_PER_SECOND);
  if (refilled < 1) return { bucket: { tokens: refilled, updatedAt: now }, allowed: false };
  return { bucket: { tokens: refilled - 1, updatedAt: now }, allowed: true };
}

/** What a connection remembers across hibernation: its Seat Token once it has one, the Seat of a room it entered directly, and its bucket. */
interface Attachment {
  token?: string;
  seat?: SeatId;
  bucket: RateBucket;
}

export const attachmentOf = (socket: WebSocket): Attachment | null => socket.deserializeAttachment() as Attachment | null;

/** Accepts the server side of a new connection (hibernatable) with a full bucket. */
export function acceptConnection(ctx: DurableObjectState, socket: WebSocket, seat?: SeatId): void {
  ctx.acceptWebSocket(socket);
  socket.serializeAttachment({ seat, bucket: newBucket(Date.now()) } satisfies Attachment);
}

/** Remembers the Seat Token a connection got from the rules. */
export function rememberToken(socket: WebSocket, token: string): void {
  socket.serializeAttachment({ ...attachmentOf(socket)!, token } satisfies Attachment);
}

export function reply(socket: WebSocket, message: ServerMessage): void {
  socket.send(encodeMessage(message));
}

/**
 * The message a connection sent and what the connection remembers, or undefined when it sent too fast or something
 * unreadable (it is told so).
 */
export function receive(socket: WebSocket, data: string | ArrayBuffer): { attachment: Attachment; message: ClientMessage } | undefined {
  const attachment = attachmentOf(socket);
  if (!attachment) return undefined;
  const limited = takeMessage(attachment.bucket, Date.now());
  socket.serializeAttachment({ ...attachment, bucket: limited.bucket } satisfies Attachment);
  if (!limited.allowed) {
    reply(socket, { type: ServerMessageType.Error, reason: ErrorReason.RateLimited });
    return undefined;
  }
  const parsed = parseClientMessage(data);
  if (!parsed.ok) {
    reply(socket, { type: ServerMessageType.Error, reason: parsed.reason });
    return undefined;
  }
  return { attachment, message: parsed.message };
}

/** The open connections of the person with this Seat Token. */
export const socketsOfToken = (ctx: DurableObjectState, token: string): WebSocket[] => ctx.getWebSockets().filter((socket) => attachmentOf(socket)?.token === token);

/** A fresh, unguessable Seat Token. */
export const newSeatToken = (): string => generateSeatToken(crypto.getRandomValues(new Uint8Array(24)));
export const newLobbyId = (): string => generateLobbyId(() => crypto.getRandomValues(new Uint32Array(1))[0]! / 2 ** 32);
export const newSeed = (): number => crypto.getRandomValues(new Uint32Array(1))[0]!;
