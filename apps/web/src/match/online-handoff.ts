// The online connection of a contract (ADR 0028) outlives the Contract Terminal: the terminal that takes the contract hands it over, and the Hero Select
// after the flight to the Notstrom (App.tsx) takes it. One at a time, held between the two screens only.

import type { RemoteHost } from "./remote-host";

let held: RemoteHost | undefined;

export function holdOnlineHost(host: RemoteHost): void {
  if (held !== host) held?.close();
  held = host;
}

/** The host that is held, without taking it: the terminal that opens with it checks, and adopts it. */
export const peekOnlineHost = (): RemoteHost | undefined => held;

/** Forgets the held host without closing it (whoever has it now is in charge of it). */
export function forgetOnlineHost(): void {
  held = undefined;
}

/** The host the terminal handed over, once; `undefined` after a solo mission. */
export function takeOnlineHost(): RemoteHost | undefined {
  const host = held;
  held = undefined;
  return host;
}
