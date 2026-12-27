import { expect, test } from "vitest";
import { checkFindings, GeminiReader, READ_USD } from "../../src/maker/reader.ts";
import { box, rects } from "./helpers.ts";

const picture = rects(8, 8, [box(0, 0, 8, 8), [255, 0, 0, 255]]);
const good = { looks: " short purple hair ", items: [" purple bow ", ""], animalEars: true, tail: false, wings: false };
const answer = (text: string, usage: object = {}) => ({ usage, steps: [{ type: "model_output", content: [{ type: "text", text }] }] });
const reader = (reply: unknown, seen: object[] = []) =>
  new GeminiReader("secret-key", "m", { interactions: { create: async (body) => { seen.push(body); if (reply instanceof Error) throw reply; return reply; } } });

test("asks about every picture, keeps them out of Google's saved interactions, and wants a fixed answer", async () => {
  const seen: any[] = [];
  await reader(answer(JSON.stringify(good)), seen).read([picture, picture]);
  expect(seen[0]).toMatchObject({ model: "m", store: false, response_format: { type: "text", mime_type: "application/json" } });
  expect(seen[0].input.filter((i: any) => i.type === "image")).toHaveLength(2);
  expect(seen[0].response_format.schema.required.sort()).toEqual(["animalEars", "items", "looks", "mouth", "tail", "wings"]);
});

test("gives tidy findings and what they cost", async () => {
  const { findings, costUsd } = await reader(answer(JSON.stringify(good), { total_input_tokens: 2000, total_thought_tokens: 1000, total_output_tokens: 200 })).read([picture]);
  expect(findings).toEqual({ looks: "short purple hair", items: ["purple bow"], animalEars: true, tail: false, wings: false });
  expect(costUsd).toBeCloseTo((2000 * 1.5 + 1200 * 7.5) / 1e6);
  expect((await reader(answer(JSON.stringify(good))).read([picture])).costUsd).toBe(READ_USD); // no counts: assume the most
});

test("an answer that makes no sense is explained, with what it cost", async () => {
  for (const text of ["I cannot help with that", "{}", '{"looks":3}'])
    await expect(reader(answer(text, { total_input_tokens: 1000 })).read([picture])).rejects.toMatchObject({
      message: "Google could not read this sheet. Try again, or fill it in yourself.", costUsd: 0.0015,
    });
});

test("Google's reasons are passed on without the key", async () => {
  const e = await reader(Object.assign(new Error("bad key secret-key"), { status: 403 })).read([picture]).catch((x) => x);
  expect(e).toMatchObject({ code: "auth", message: expect.stringContaining("[key]") });
  expect(e.message).not.toContain("secret-key");
});

test("findings typed by a person or an agent are held to the same limits", () => {
  const f = checkFindings({ ...good, looks: "x".repeat(2000), items: Array.from({ length: 20 }, (_, i) => `item ${i} ${"y".repeat(200)}`) });
  expect(f.looks).toHaveLength(1500);
  expect(f.items).toHaveLength(12);
  expect(f.items[0]).toHaveLength(80);
  for (const bad of [null, [], { ...good, tail: "yes" }, { ...good, items: "bow" }, { ...good, items: [1] }]) expect(() => checkFindings(bad)).toThrow();
});

test("the mouth is optional, and kept when it is described", () => {
  expect(checkFindings({ ...good, mouth: " " })).not.toHaveProperty("mouth");
  expect(checkFindings({ ...good, mouth: ` fangs ${"x".repeat(300)}` }).mouth).toMatch(/^fangs x{194}$/);
  expect(() => checkFindings({ ...good, mouth: 3 })).toThrow(/not complete/);
});
