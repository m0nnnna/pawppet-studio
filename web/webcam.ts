import { useCallback, useEffect, useRef, useState } from "react";
import type { BodyFrame } from "../src/model/body.ts";
import { fromMediapipe, type FaceFrame } from "../src/model/tracking.ts";
import type { FromWorker, ToWorker } from "./body-worker.ts";
import { words } from "./words.ts";

type Pictures = new (init: { track: MediaStreamTrack }) => { readable: ReadableStream<VideoFrame> };
/** Hands over the camera's pictures even while the page is hidden. Only browsers built on Chromium have it. */
const Processor = (globalThis as { MediaStreamTrackProcessor?: Pictures }).MediaStreamTrackProcessor;
export const worksHidden = Processor !== undefined;

/** Some webcams stay connected but stop sending pictures. After this many milliseconds, say so. */
const STALL = 3000;
/** The body tracker's first picture takes a few seconds. Longer than this, and it is stuck. */
const STUCK = 20000;
/** A webcam that wakes up may take a few seconds before its first picture. */
const WAKE = 8000;

/** `arms` only counts together with the body. */
export type Wants = { face: boolean; body: boolean; arms: boolean };
type Hears = {
  face(f: FaceFrame | null): void;
  body(b: BodyFrame | null): void;
  /** The body tracker is gone, and the face goes on. */
  bodyFailed(why: string): void;
  /** Hand shapes are gone, and everything else goes on. */
  handsFailed(): void;
  /** Everything is gone. */
  end(why: string): void;
};
/** One running webcam. Its pictures never leave this page. */
type Session = { set(wants: Wants, hands: boolean): Promise<void>; stop(): void };

type Look = { see(picture: VideoFrame | HTMLVideoElement): void; close(): void };

async function faceLook(on: Hears["face"]): Promise<Look> {
  const { FaceLandmarker, FilesetResolver } = await import("@mediapipe/tasks-vision");
  const tracker = await FaceLandmarker.createFromOptions(await FilesetResolver.forVisionTasks("/vendor/wasm"), {
    baseOptions: { modelAssetPath: "/vendor/face_landmarker.task" },
    runningMode: "VIDEO", numFaces: 1, outputFaceBlendshapes: true, outputFacialTransformationMatrixes: true,
  });
  return {
    see(picture) {
      const found = tracker.detectForVideo(picture, performance.now()), shapes = found.faceBlendshapes[0], matrix = found.facialTransformationMatrixes[0];
      on(shapes && matrix ? fromMediapipe(shapes.categories, matrix.data, Date.now()) : null);
    },
    close: () => tracker.close(),
  };
}

function bodyLook(on: Hears["body"], failed: () => void, handsFailed: () => void): Look & { follow(arms: boolean, hands: boolean): void } {
  const worker = new Worker(new URL("./body-worker.ts", import.meta.url));
  let free = false, closed = false, asked = performance.now();
  const close = () => { closed = true; clearInterval(watch); worker.terminate(); };
  const fail = () => { if (!closed) { close(); failed(); } };
  const watch = setInterval(() => { if (!free && performance.now() - asked > STUCK) fail(); }, 1000);
  worker.onerror = fail;
  worker.onmessage = ({ data }: MessageEvent<FromWorker>) => {
    if (closed) return;
    if ("error" in data) return fail();
    if ("handsFailed" in data) return handsFailed();
    free = true;
    if ("frame" in data) on(data.frame);
  };
  const send = (copy: VideoFrame | ImageBitmap) => { if (closed) copy.close(); else worker.postMessage(copy satisfies ToWorker, [copy]); };
  return {
    follow(arms, hands) { worker.postMessage({ arms, hands } satisfies ToWorker); },
    // Pictures that come while it is busy are skipped, so nothing piles up.
    see(picture) {
      if (!free) return;
      [free, asked] = [false, performance.now()];
      if (picture instanceof HTMLVideoElement) createImageBitmap(picture).then(send, fail);
      else send(picture.clone());
    },
    close,
  };
}

async function startWebcam(video: HTMLVideoElement, hears: Hears, signal: AbortSignal): Promise<Session> {
  // Not 640 by 480: some webcams, such as the V21, wake from USB sleep without sending any pictures at that size.
  const stream = await navigator.mediaDevices.getUserMedia({ video: { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 } }, audio: false });
  const off = () => { for (const track of stream.getTracks()) track.stop(); if (video.srcObject === stream) video.srcObject = null; };
  try {
    signal.throwIfAborted();
    video.srcObject = stream;
    // A webcam that sends nothing never starts playing, and must still let go when it is turned off.
    await new Promise<void>((done, fail) => {
      signal.addEventListener("abort", () => { off(); fail(signal.reason); }, { once: true });
      setTimeout(() => fail(new Error("The webcam is on but sends no pictures. Unplug it, plug it back in, and start it again.")), WAKE);
      video.play().then(done, fail);
    });
  } catch (e) {
    off();
    throw e;
  }
  const track = stream.getVideoTracks()[0], reader = Processor && new Processor({ track }).readable.getReader();
  let running = true, request = 0, seen = performance.now(), face: Look | null = null, body: ReturnType<typeof bodyLook> | null = null, wants: Wants = { face: false, body: false, arms: false };
  let loading: Promise<void> | null = null;
  const stop = () => {
    if (!running) return;
    running = false;
    clearInterval(watch);
    video.cancelVideoFrameCallback(request);
    reader?.cancel().catch(() => {});
    face?.close();
    body?.close();
    off();
  };
  const end = (why: string) => { if (running) { stop(); hears.end(why); } };
  let ticked = performance.now();
  const watch = setInterval(() => {
    // A page that was held up itself, by loading a tracker or by sleeping, has not given the webcam a chance.
    if (performance.now() - ticked > STALL / 2) seen = performance.now();
    ticked = performance.now();
    // Without the processor, a hidden page gets no pictures, and that is not the webcam's fault.
    if (document.hidden && !reader) seen = performance.now();
    else if (performance.now() - seen > STALL) end("The webcam stopped sending pictures. Start it again. If it keeps happening, unplug it and plug it back in.");
  }, STALL / 6);
  const look = (picture: VideoFrame | HTMLVideoElement) => {
    seen = performance.now();
    body?.see(picture); // first, because it works on its copy while the face is found here
    face?.see(picture);
  };
  const next = () => {
    if (!running) return;
    look(video);
    request = video.requestVideoFrameCallback(next);
  };
  const read = async (from: NonNullable<typeof reader>) => {
    for (;;) {
      const { value: picture, done } = await from.read();
      if (done) return;
      try { if (running) look(picture); } finally { picture.close(); }
    }
  };
  track.addEventListener("ended", () => end("The webcam was unplugged or turned off."));
  if (reader) read(reader).catch(() => end("Face tracking stopped unexpectedly. Start the webcam again."));
  else request = video.requestVideoFrameCallback(next);

  return {
    stop,
    async set(now, hands) {
      wants = now;
      if (!running) return;
      if (!wants.body) { body?.close(); body = null; }
      else {
        body ??= bodyLook(hears.body, () => { body = null; hears.bodyFailed("Body tracking stopped. Switch it off and on again."); }, hears.handsFailed);
        body.follow(wants.arms, hands);
      }
      if (!wants.face) { face?.close(); face = null; }
      else if (!face) {
        await (loading ??= faceLook(hears.face).then((made) => {
          // It may have been turned off again meanwhile.
          if (running && wants.face) face = made; else made.close();
        }).finally(() => { loading = null; }));
      }
    },
  };
}

const explain = (e: unknown): string => {
  const name = e instanceof DOMException ? e.name : "";
  if (name === "NotAllowedError") return words.notAllowed;
  if (name === "NotFoundError") return "No webcam was found.";
  if (name === "NotReadableError") return "The webcam is busy. Close other programs that use it, then try again.";
  return e instanceof Error ? e.message : "The webcam could not be started.";
};

type Setup = { webcam: boolean; body: boolean; hands: boolean };
const NO_SHAPES = "Your arms are followed, but not your hand shapes. ";

export type Camera = {
  video: React.RefObject<HTMLVideoElement | null>; state: "off" | "starting" | "on"; error: string;
  /** Why the body is not followed, while the face still may be. */
  bodyError: string;
  /** Follow the face, the body, both, or neither, which turns the webcam off. Without `start` it never turns the webcam on. */
  want(wants: Wants, start?: boolean): void;
};

export function useWebcam(on: Pick<Hears, "face" | "body">): Camera {
  const video = useRef<HTMLVideoElement>(null), session = useRef<Session | null>(null), wanted = useRef<Wants>({ face: false, body: false, arms: false });
  const turn = useRef(0), starting = useRef(false), aborter = useRef<AbortController | null>(null), setup = useRef<Setup | null>(null), report = useRef(on);
  const [state, setState] = useState<Camera["state"]>("off"), [error, setError] = useState(""), [bodyError, setBodyError] = useState("");
  report.current = on;
  const close = useCallback(() => {
    turn.current++;
    starting.current = false;
    aborter.current?.abort();
    session.current?.stop();
    session.current = null;
    setState("off");
  }, []);
  const failed = useCallback((why: string) => {
    close();
    setError(why);
    report.current.face(null);
    report.current.body(null);
  }, [close]);
  const bodyFailed = useCallback((why: string) => { setBodyError(why); report.current.body(null); }, []);

  /** Bring the running webcam in line with what is wanted by now. */
  const apply = useCallback(async (mine: number) => {
    // While the studio restarts, a webcam that is already running goes by what it knew.
    const ready = setup.current = await fetch("/api/setup").then((r) => r.json() as Promise<Setup>).catch((e) => { if (session.current && setup.current) return setup.current; throw e; });
    if (mine !== turn.current) return;
    const { face, body, arms } = wanted.current;
    if (face && !ready.webcam) throw new Error(words.missing("face"));
    if (body && !ready.body) {
      if (!face) throw new Error(words.missing("body"));
      bodyFailed(words.missing("body"));
    } else if (body && arms && !ready.hands) setBodyError(NO_SHAPES + words.missing("hand"));
    if (!session.current) {
      const { signal } = (aborter.current = new AbortController());
      const made = await startWebcam(video.current!, {
        face: (f) => { if (mine === turn.current && wanted.current.face) report.current.face(f); },
        body: (b) => { if (mine === turn.current && wanted.current.body) report.current.body(b); },
        bodyFailed: (why) => { if (mine === turn.current) bodyFailed(why); },
        handsFailed: () => { if (mine === turn.current && wanted.current.body && wanted.current.arms) setBodyError(`${NO_SHAPES}Switch the webcam off and on again.`); },
        end: (why) => { if (mine === turn.current) failed(why); },
      }, signal);
      if (mine !== turn.current) return made.stop();
      session.current = made;
    }
    await session.current.set({ ...wanted.current, body: wanted.current.body && ready.body }, ready.hands);
    if (mine === turn.current) setState("on");
  }, [failed, bodyFailed]);

  const want = useCallback((next: Wants, start = false) => {
    wanted.current = { ...next };
    // For instance after a failure: changing what is wanted is no reason to try again.
    if (!start && !session.current && !starting.current && (next.face || next.body)) return;
    setError("");
    setBodyError("");
    if (!next.face && !next.body) return close();
    if (starting.current) return; // it looks at what is wanted when it gets there
    if (!session.current) {
      turn.current++;
      setState("starting");
    }
    const mine = turn.current;
    starting.current = true;
    const before = wanted.current;
    apply(mine).then(() => {
      if (mine !== turn.current) return;
      starting.current = false;
      if (wanted.current !== before) want(wanted.current, true);
    }, (e) => { if (mine === turn.current) failed(explain(e)); });
  }, [apply, close, failed]);
  useEffect(() => close, [close]);
  return { video, state, error, bodyError, want };
}
