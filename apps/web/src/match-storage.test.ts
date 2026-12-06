import { HeroClass, seatId, SquadId } from "game-core";
import { createLocalSeatMatch } from "game-core/local-host";
import { describe, expect, it } from "vitest";
import { clearSavedMatch, LEGACY_OWN_HERO_STORAGE_KEY, loadSavedMatch, parseOwnHero, saveMatch, SEAT_STORAGE_KEY } from "./match-storage";

function fakeStorage() {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
    removeItem: (key: string) => void data.delete(key),
  };
}

const broken = {
  getItem: () => {
    throw new Error("denied");
  },
  setItem: () => {
    throw new Error("quota");
  },
  removeItem: () => {
    throw new Error("denied");
  },
};

describe("match storage", () => {
  it("resumes the saved match with its Seat", async () => {
    const storage = fakeStorage();
    const match = createLocalSeatMatch(5, HeroClass.Assassin);
    saveMatch(match, storage);
    const resumed = loadSavedMatch(storage)!;
    expect(resumed.seat).toBe(seatId(SquadId.Left, 0));
    expect(await resumed.getSeatView()).toEqual(await match.getSeatView());
  });

  it("resumes a save made when the Own Hero was told by its class: its Seat is that class's Seat; no class is a Bruiser save", async () => {
    const storage = fakeStorage();
    saveMatch(createLocalSeatMatch(5, HeroClass.Bruiser), storage);
    storage.data.delete(SEAT_STORAGE_KEY);
    storage.data.set(LEGACY_OWN_HERO_STORAGE_KEY, HeroClass.Assassin);
    const assassin = loadSavedMatch(storage)!;
    expect((await assassin.getSeatView()).ownHero.heroClass).toBe(HeroClass.Assassin);
    storage.data.delete(LEGACY_OWN_HERO_STORAGE_KEY);
    expect((await loadSavedMatch(storage)!.getSeatView()).ownHero.heroClass).toBe(HeroClass.Bruiser);
  });

  it("forgets the Seat with the saved match", () => {
    const storage = fakeStorage();
    saveMatch(createLocalSeatMatch(5, HeroClass.Controller), storage);
    clearSavedMatch(storage);
    expect(storage.data.size).toBe(0);
  });

  it("reads the start parameter; anything invalid is the Bruiser", () => {
    expect(parseOwnHero("controller")).toBe(HeroClass.Controller);
    expect(parseOwnHero("assassin")).toBe(HeroClass.Assassin);
    for (const bad of [null, undefined, "", "wizard", "Controller"]) expect(parseOwnHero(bad)).toBe(HeroClass.Bruiser);
  });

  it("discards a snapshot with another schema version", () => {
    const storage = fakeStorage();
    saveMatch(createLocalSeatMatch(5, HeroClass.Bruiser), storage);
    const [key, value] = [...storage.data][0]!;
    storage.data.set(key, JSON.stringify({ ...JSON.parse(value), version: -1 }));
    expect(loadSavedMatch(storage)).toBeUndefined();
    expect(storage.data.size).toBe(0);
  });

  it("clears the saved match", () => {
    const storage = fakeStorage();
    saveMatch(createLocalSeatMatch(5, HeroClass.Bruiser), storage);
    clearSavedMatch(storage);
    expect(loadSavedMatch(storage)).toBeUndefined();
  });

  it("works when storage is unavailable or throws", () => {
    expect(() => saveMatch(createLocalSeatMatch(5, HeroClass.Bruiser), undefined)).not.toThrow();
    expect(() => saveMatch(createLocalSeatMatch(5, HeroClass.Bruiser), broken)).not.toThrow();
    expect(() => clearSavedMatch(broken)).not.toThrow();
    expect(loadSavedMatch(broken)).toBeUndefined();
    expect(loadSavedMatch(undefined)).toBeUndefined();
  });
});
