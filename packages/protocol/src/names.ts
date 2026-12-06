// Names, Seat Tokens and Lobby ids: small strings a human types or a browser keeps.

export const NAME_MIN_LENGTH = 1;
export const NAME_MAX_LENGTH = 20;
export const LOBBY_ID_LENGTH = 6;
/** No 0/O, 1/I/L: an invite link is read aloud and typed. */
export const LOBBY_ID_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";

const NAME_PATTERN = /^[\p{L}\p{N}][\p{L}\p{N} ._'-]*$/u;
const SEAT_TOKEN_PATTERN = /^[A-Za-z0-9_-]{16,64}$/;

export type NameResult = { ok: true; name: string } | { ok: false };

/** Trims and collapses spaces; letters, digits, space and `._'-` only, starting with a letter or digit. */
export function validateName(raw: unknown): NameResult {
  if (typeof raw !== "string") return { ok: false };
  const name = raw.trim().replace(/ {2,}/g, " ");
  const length = [...name].length;
  if (length < NAME_MIN_LENGTH || length > NAME_MAX_LENGTH || !NAME_PATTERN.test(name)) return { ok: false };
  return { ok: true, name };
}

export const isSeatToken = (value: unknown): value is string => typeof value === "string" && SEAT_TOKEN_PATTERN.test(value);

/** Upper-cases and validates a Lobby id from an invite link; `undefined` when it is not one. */
export function parseLobbyId(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined;
  const id = raw.trim().toUpperCase();
  if (id.length !== LOBBY_ID_LENGTH) return undefined;
  return [...id].every((char) => LOBBY_ID_ALPHABET.includes(char)) ? id : undefined;
}

/** A new Lobby id. The caller passes the random source (`random()` in [0, 1)), so this stays pure. */
export function generateLobbyId(random: () => number): string {
  return Array.from({ length: LOBBY_ID_LENGTH }, () => LOBBY_ID_ALPHABET[Math.floor(random() * LOBBY_ID_ALPHABET.length) % LOBBY_ID_ALPHABET.length]).join("");
}
