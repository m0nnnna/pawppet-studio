import { createSocket, type Socket } from "node:dgram";
import { afterEach, expect, test } from "vitest";
import { connectPhone, parsePacket } from "../../src/live/iphone.ts";
import type { FaceFrame } from "../../src/model/tracking.ts";

const V2 = "mouthSmile_R&10|eyeBlink_L&80|jawOpen&25|tongueOut&0|=head#-5.5,12,3,0.1,0.2,-0.4|rightEye#1,2,3|leftEye#1,2,3|";
const V1 = V2.replaceAll("&", "-");

test("reads both packet versions", () => {
  for (const text of [V2, V1]) {
    const f = parsePacket(text, 7)!;
    expect(f.shapes).toEqual({ mouthSmileRight: 0.1, eyeBlinkLeft: 0.8, jawOpen: 0.25, tongueOut: 0 });
    expect([Math.abs(f.pitch), Math.abs(f.yaw), Math.abs(f.roll), f.at]).toEqual([5.5, 12, 3, 7]);
  }
});

test("survives the vendor's malformed example and a cut-off packet", () => {
  const f = parsePacket("mouthSmile_R-0|eyeLookOut_L&0|trackingStatus-1|hapihapi-0|eyeBlink_L&NaN|jawOpen&30 =head#-21.488958,-6.03,-6.6,-0.03,,|rightEye#6.0", 1);
  expect(f!.shapes.eyeLookOutLeft).toBe(0);
  expect(Object.values(f!.shapes).every(Number.isFinite)).toBe(true);
  expect(f!.shapes.eyeBlinkLeft).toBeUndefined();
  expect([f!.yaw, f!.pitch, f!.roll].every(Number.isFinite)).toBe(true);
  expect(parsePacket("jawOpen&40|eyeBl", 1)!.shapes).toEqual({ jawOpen: 0.4 });
  for (const junk of ["", "hello", "|||", "=head#"]) expect(parsePacket(junk, 1)).toBeNull();
});

const open: { close(): unknown }[] = [];
afterEach(() => { for (const s of open.splice(0)) s.close(); });
const socket = (address: string): Promise<Socket> => new Promise((done) => { const s = createSocket("udp4"); open.push(s); s.bind(0, address, () => done(s)); });
const until = async (ok: () => boolean) => { for (let i = 0; i < 100 && !ok(); i++) await new Promise((r) => setTimeout(r, 20)); expect(ok()).toBe(true); };
const freePort = async () => { const s = await socket("127.0.0.1"), { port } = s.address(); await new Promise<void>((r) => s.close(() => r())); open.pop(); return port; };

test("connects to a phone, notices silence, and reconnects", async () => {
  const phone = await socket("127.0.0.1"), bind = await freePort(), hellos: string[] = [], frames: (FaceFrame | null)[] = [], states: string[] = [];
  phone.on("message", (m) => hellos.push(String(m)));
  open.push(connectPhone("127.0.0.1", { frame: (f) => frames.push(f), status: (s) => states.push(s) }, { port: phone.address().port, bind, retryMs: 60, silenceMs: 100 }));
  await until(() => hellos.length >= 2);
  expect(hellos[0]).toBe("iFacialMocap_sahuasouryya9218sauhuiayeta91555dy3719|sendDataVersion=v2");
  phone.send(V2, bind, "127.0.0.1");
  await until(() => frames.length === 1);
  await until(() => frames.length === 2);
  expect(frames[1]).toBeNull();
  const asked = hellos.length;
  await until(() => hellos.length > asked);
  phone.send(V2, bind, "127.0.0.1");
  await until(() => frames.length >= 3 && frames[2] !== null);
  expect(states.slice(0, 4)).toEqual(["waiting", "live", "waiting", "live"]);
});

test("packets from another address are ignored", async () => {
  const stranger = await socket("127.0.0.2"), phone = await socket("127.0.0.1"), bind = await freePort(), frames: unknown[] = [];
  open.push(connectPhone("127.0.0.1", { frame: (f) => frames.push(f), status() {} }, { port: phone.address().port, bind, retryMs: 50 }));
  await new Promise((r) => phone.once("message", r));
  stranger.send(V2, bind, "127.0.0.1");
  await new Promise((r) => setTimeout(r, 80));
  expect(frames).toEqual([]);
});

test("an address that is not IPv4 is refused", () => {
  for (const ip of ["", "phone.local", "1.2.3", "::1", "1.2.3.400"]) expect(() => connectPhone(ip, { frame() {}, status() {} })).toThrow(/IP address/);
});

test("a taken port is reported, not thrown", async () => {
  const taken = await socket("0.0.0.0"), errors: string[] = [];
  open.push(connectPhone("127.0.0.1", { frame() {}, status() {}, error: (m) => errors.push(m) }, { bind: taken.address().port }));
  await until(() => errors.length === 1);
  expect(errors[0]).toMatch(/already in use/);
});
