import { describe, expect, it, vi } from "vitest";
import { holdOnlineHost, takeOnlineHost } from "./online-handoff";
import type { RemoteHost } from "./remote-host";

const hostWith = (close = vi.fn()) => ({ close }) as unknown as RemoteHost;

describe("the online hand-off", () => {
  it("gives the held host once, then nothing", () => {
    const host = hostWith();
    holdOnlineHost(host);
    expect(takeOnlineHost()).toBe(host);
    expect(takeOnlineHost()).toBeUndefined();
  });

  it("closes a host that is still held when another one comes", () => {
    const close = vi.fn();
    holdOnlineHost(hostWith(close));
    holdOnlineHost(hostWith());
    expect(close).toHaveBeenCalledOnce();
    takeOnlineHost();
  });
});
