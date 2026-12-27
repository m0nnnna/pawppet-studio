import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { createActs, readAct, type Act } from "../../src/live/acts.ts";
import type { Prop } from "../../src/model/props.ts";
import { kit } from "../model/kit.ts";

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

function stage(hats = false) {
  const told: object[] = [], hat = (id: string, on: boolean): Prop => ({ id, label: id === "santa" ? "Santa hat" : "Patience cap", on, follows: "head", ...(hats && { hat: { edge: [[0, 9], [9, 9]] as [number, number][], inside: [5, 5] as [number, number] } }) });
  const models = { fox: { ...kit(), props: [hat("cap", false), hat("santa", false)] }, owl: { ...kit(), props: [hat("santa", false)] }, cat: kit() };
  const live = { mood: null as string | null, hold: null as string | null, asleep: false };
  const acts = createActs({
    names: async () => Object.keys(models), open: async (name) => models[name as "fox"],
    changeProp: async (name, id, change) => { const props = models[name as "fox"].props!; for (const p of props) if (p.id === id) Object.assign(p, change); else if (hats && change.on) p.on = false; told.push({ name, id, ...change }); return props; }, wear: async () => {},
  }, { mood: (m) => { live.mood = m; }, moodNow: () => live.mood, hold: (h) => { live.hold = h; }, holdNow: () => live.hold, sleep: (on) => { live.asleep = on; }, asleep: () => live.asleep, act: (what) => told.push({ what }) });
  return { acts, told, live };
}

test("a prop goes on, and off again when asked once more", async () => {
  const { acts, told } = stage();
  await acts.run({ do: "prop", id: "cap" });
  await acts.run({ do: "prop", id: "cap" });
  expect(told).toEqual([{ name: "fox", id: "cap", on: true }, { name: "fox", id: "cap", on: false }]);
});

test("every character that has the prop puts it on, or only the one that is named", async () => {
  const { acts, told } = stage();
  await acts.run({ do: "prop", id: "santa", on: true });
  await acts.run({ do: "prop", id: "santa", on: false, name: "owl" });
  expect(told).toEqual([{ name: "fox", id: "santa", on: true }, { name: "owl", id: "santa", on: true }, { name: "owl", id: "santa", on: false }]);
  await expect(acts.run({ do: "prop", id: "crown" })).rejects.toThrow("crown");
});

test("for a while means it goes back by itself, unless somebody changed it since", async () => {
  const { acts, told, live } = stage();
  await acts.run({ do: "prop", id: "cap", on: true, seconds: 30 });
  await acts.run({ do: "expression", id: "happy", seconds: 5 });
  expect(live.mood).toBe("happy");
  await vi.advanceTimersByTimeAsync(5100);
  expect(live.mood).toBeNull();
  await vi.advanceTimersByTimeAsync(26000);
  expect(told.at(-1)).toEqual({ name: "fox", id: "cap", on: false });
  await acts.run({ do: "expression", id: "happy", seconds: 5 });
  live.mood = "sad";
  await vi.advanceTimersByTimeAsync(6000);
  expect(live.mood).toBe("sad");
});

test("a hat for a while gives the head back to the hat that was on, and one the owner put on stays", async () => {
  const { acts, told } = stage(true);
  await acts.run({ do: "prop", id: "cap", on: true });
  await acts.run({ do: "prop", id: "santa", seconds: 5, name: "fox" });
  await vi.advanceTimersByTimeAsync(6000);
  expect(told.at(-1)).toEqual({ name: "fox", id: "cap", on: true });
  const before = told.length;
  await acts.run({ do: "prop", id: "cap", seconds: 5 });
  await vi.advanceTimersByTimeAsync(6000);
  expect(told.length).toBe(before);
});

test("asking again starts the time over", async () => {
  const { acts, live } = stage();
  await acts.run({ do: "expression", id: "happy", seconds: 5 });
  await vi.advanceTimersByTimeAsync(4000);
  await acts.run({ do: "expression", id: "happy", seconds: 5 });
  await vi.advanceTimersByTimeAsync(4000);
  expect(live.mood).toBe("happy");
  await vi.advanceTimersByTimeAsync(1500);
  expect(live.mood).toBeNull();
});

test("sleep switches, and a wag is passed on", async () => {
  const { acts, told, live } = stage();
  await acts.run({ do: "sleep" });
  expect(live.asleep).toBe(true);
  await acts.run({ do: "sleep", on: true });
  expect(live.asleep).toBe(true);
  await acts.run({ do: "sleep" });
  expect(live.asleep).toBe(false);
  await acts.run({ do: "wag" });
  expect(told).toEqual([{ what: "wag" }]);
});

test("only what is known can be asked", () => {
  expect(readAct({ do: "prop", id: "cap", on: true, seconds: 30, extra: 1 })).toEqual({ do: "prop", id: "cap", on: true, seconds: 30 } satisfies Act);
  for (const bad of [null, {}, { do: "format" }, { do: "prop" }, { do: "prop", id: "../x" }, { do: "expression", id: "happy", seconds: -1 }, { do: "sleep", on: "yes" }]) expect(() => readAct(bad), JSON.stringify(bad)).toThrow();
});

test("a held pose switches, and one for a while ends by itself", async () => {
  const { acts, live } = stage();
  await acts.run(readAct({ do: "pose", id: "head" }));
  expect(live.hold).toBe("head");
  await acts.run(readAct({ do: "pose", id: "head" }));
  expect(live.hold).toBeNull();
  await acts.run(readAct({ do: "pose", id: "head", seconds: 5 }));
  await vi.advanceTimersByTimeAsync(5100);
  expect(live.hold).toBeNull();
  expect(() => readAct({ do: "pose" })).toThrow("Say which pose");
});
