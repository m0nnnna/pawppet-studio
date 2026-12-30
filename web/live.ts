import { createActing } from "../src/model/acting.ts";
import { createArms, createHold } from "../src/model/arm-tracking.ts";
import { type BodyFrame, createLean } from "../src/model/body.ts";
import { deform } from "../src/model/deform.ts";
import { checkModel, type Model, type Side, type Tracking } from "../src/model/format.ts";
import { createHolding } from "../src/model/holding.ts";
import { createIdle } from "../src/model/idle.ts";
import { createLife } from "../src/model/life.ts";
import { createMousing } from "../src/model/mousing.ts";
import { expressionFor, type Feeling, gently } from "../src/model/feelings.ts";
import { createMoods, type Expression, expressionsOf } from "../src/model/moods.ts";
import { createPace } from "../src/model/pace.ts";
import { besideScreen, type Pose } from "../src/model/params.ts";
import { wearing } from "../src/model/outfits.ts";
import type { Prop } from "../src/model/props.ts";
import { createVaping } from "../src/model/vaping.ts";
import { createReactions } from "../src/model/reactions.ts";
import { createSwing } from "../src/model/physics.ts";
import { createStanding } from "../src/model/standing.ts";
import { createSpeech, lipPressure } from "../src/model/speech.ts";
import { bodyPose, createSmoother, frameToPose, type FaceFrame } from "../src/model/tracking.ts";
import type { ClientMessage, LiveMessage } from "../src/live/messages.ts";
import { createRenderer, type Images, type Renderer } from "./gl.ts";

export type Socket = { send(msg: ClientMessage): void; close(): void };

/** A connection to the server that comes back by itself, for instance after a restart. `M` is what this server says besides the live messages. */
export function openSocket<M = never>(on: (msg: LiveMessage | M) => void, connected: (yes: boolean) => void = () => {}): Socket {
  let ws: WebSocket, closed = false, timer = 0;
  const open = () => {
    ws = new WebSocket(`ws://${location.host}/live`);
    ws.onopen = () => connected(true);
    ws.onmessage = (e) => on(JSON.parse(e.data));
    ws.onclose = () => {
      if (closed) return;
      connected(false);
      on({ type: "face", frame: null });
      on({ type: "body", frame: null });
      timer = window.setTimeout(open, 1000);
    };
  };
  open();
  return {
    send: (msg) => { if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg)); },
    close() {
      closed = true;
      clearTimeout(timer);
      ws.close();
    },
  };
}

async function fetchModel(name: string): Promise<Model> {
  const res = await fetch(`/models/${name}/model.json`);
  if (!res.ok) throw new Error(`There is no model called "${name}".`);
  return checkModel(await res.json());
}

/** `had` are pictures by file that do not have to be fetched again. */
async function fetchImages(name: string, model: Model, had: Map<string, ImageBitmap> = new Map()): Promise<Images> {
  const files = model.parts.flatMap((p) => [[p.id, p.file], ...Object.entries(p.turned ?? {}).map(([side, t]) => [`${p.id}@${side}`, t.file])]).filter(([, file]) => file);
  return new Map(await Promise.all(files.map(async ([id, file]) => {
    if (had.has(file!)) return [id!, had.get(file!)!] as const;
    const res = await fetch(`/models/${name}/${file}`);
    if (!res.ok) throw new Error(`The picture ${file} is missing.`);
    return [id!, await createImageBitmap(await res.blob(), { premultiplyAlpha: "premultiply", colorSpaceConversion: "none" })] as const;
  })));
}

/** The pictures of a model by the name of their file. */
const byFile = (model: Model, images: Images): Map<string, ImageBitmap> => new Map(model.parts.flatMap((p) => [[p.id, p.file], ...Object.entries(p.turned ?? {}).map(([side, t]) => [`${p.id}@${side}`, t.file])])
  .flatMap(([id, file]) => (file && images.has(id!) ? [[file, images.get(id!)!] as const] : [])));

/** Which shape each hand shows. */
export type Hands = Partial<Record<Side, string>>;
export type Stage = {
  handle(msg: LiveMessage): void;
  /** Hold this pose instead of following a face. */
  pose(hand: Pose | null, shapes?: Hands): void;
  /** How many pixels to draw. */
  fit(width: number, height: number): void;
  /** Use these settings right away, before they are saved. */
  tracking(t: Tracking): void;
  /** The same for what it wears. */
  props(props: Prop[]): void;
  dispose(): void;
};

/** One model on a canvas, moving. `onModel` hears when the model was changed elsewhere, in its pictures, its shape or only its settings. Gives null when `cancelled` says it is no longer wanted once it has loaded. */
export async function createStage(canvas: HTMLCanvasElement, name: string, onError: (why: string) => void, cancelled: () => boolean, onModel: (model: Model) => void = () => {}): Promise<{ stage: Stage; model: Model } | null> {
  let model = await fetchModel(name), worn = wearing(model), images = await fetchImages(name, worn);
  if (cancelled()) return null;
  let renderer: Renderer = createRenderer(canvas, worn, images);
  let tracking = model.tracking, face: FaceFrame | null = null, zero: FaceFrame | null = null, body: BodyFrame | null = null, bodyZero: BodyFrame | null = null, hand: Pose | null = null, shapes: Hands = {};
  let last = 0, request = 0, disposed = false, reading = 0, repaint = false;
  const smoother = createSmoother(), speech = createSpeech(), idle = createIdle(), swing = createSwing(), reactions = createReactions(), leaning = createLean(), arms = createArms(), holding = createHold(), life = createLife(Math.random, model.rig.alive?.pace), standing = createStanding(), moods = createMoods(), mousing = createMousing(), acting = createActing(), vaping = createVaping(), resting = createHolding();
  /** What the face brings out by itself. It is made once for each feeling and model. */
  let feeling: Feeling | null = null, own: Expression | null = null;
  const felt = () => { const e = expressionFor(expressionsOf(model), feeling); own = e && gently(e); };
  let mood: string | null = null, hold: string | null = null, raised = false, wanted: [number, number] | null = null;

  const due = createPace();
  const frame = (now: number) => {
    request = requestAnimationFrame(frame);
    if (!due(now)) return;
    const seconds = last ? (now - last) / 1000 : 0;
    last = now;
    const lean = leaning.step(body, bodyZero, seconds);
    // A hand in front of the face hides it, but the character keeps its expression for a moment.
    const shown = holding.step(face, (model.rig.arms ?? model.rig.holds) !== undefined && body?.arms?.covers === true, seconds);
    const followed = smoother.step(shown ? frameToPose(shown, zero, tracking, lean) : lean && bodyPose(tracking, lean), tracking.smoothing, seconds, shown === null);
    const { alive, screen } = worn.rig, expression = expressionsOf(model).find((e) => e.id === mood) ?? (hand ? null : own), calm = idle.step(worn.rig.speaks ? speech.step(followed, seconds, lipPressure(shown, zero)) : followed, seconds, shown !== null, lean?.share);
    const lively = alive ? life.step(calm, seconds, shown !== null, screen, expression !== null, alive.typing, alive.acts) : calm;
    const followThrough = worn.rig.swing.followThrough ?? alive?.acts ?? false;
    const stood = alive?.stands ? standing.step(lively, seconds, { followThrough, tracked: shown !== null || lean !== null, quiet: acting.asleep() || raised, expression: expression !== null, arms: worn.rig.arms !== undefined }) : lively;
    const limbs = arms.step(body, worn.rig.arms, tracking.mirror, tracking.smoothing, seconds, stood);
    const shaped = moods.step(hand ?? { ...stood, ...limbs.pose }, expression, seconds, alive?.acts), acted = acting.step(shaped, seconds, !!(hand || shown || lean || raised || hold));
    const asleep = acting.asleep();
    resting.choose(asleep ? null : hold);
    const { pose: settled, hold: arm } = resting.step(hand ? shaped : acted, model.rig.holds, asleep ? undefined : body?.arms?.head, tracking.mirror, seconds);
    // With the hand at the head, nobody holds the mouse. It goes back to its place and waits.
    if ((raised = arm !== undefined)) mousing.key();
    const { pose: meant, hands: held, vapour } = hand ? { pose: shaped, hands: {}, vapour: undefined } : vaping.step(settled, model.rig.vape, seconds);
    // Before the hair, so that it does not swing for a tilt that nobody sees.
    const enabled = (worn.rig.swing.reactions ?? alive?.acts ?? false) && !hand && !asleep;
    const response = enabled ? reactions.step(meant, seconds, shown, zero, tracking.mirror, !screen && !lean && !raised) : null;
    const pose = besideScreen(response?.pose ?? meant, screen);
    // A new size empties the canvas, so it waits until right before drawing. Otherwise the character would blink.
    if (wanted) [canvas.width, canvas.height] = wanted;
    wanted = null;
    renderer.draw(deform(worn, pose, { ...swing.step(pose, seconds, hand ? 0 : acting.joy(), worn.rig.swing.soft, enabled, followThrough, 1 - (lean?.share ?? 0)), detail: response?.detail, ...(alive && { keys: life.keys() }), ...(model.rig.mouse && { mouse: mousing.step(seconds) }), ...(vapour !== undefined && { vapour }), ...(arm && { hold: arm }), looks: moods.shares() }, hand ? shapes : { ...limbs.hands, ...held }));
  };
  request = requestAnimationFrame(frame);

  const reload = async (redrawn = false) => {
    const turn = ++reading, next = await fetchModel(name), dressed = wearing(next), same = !(repaint ||= redrawn) && JSON.stringify(dressed.parts) === JSON.stringify(worn.parts);
    const pictures = same ? images : await fetchImages(name, dressed, repaint ? undefined : byFile(worn, images));
    if (disposed || turn !== reading) return;
    repaint = false;
    if (!same) {
      images = pictures;
      renderer.change(dressed, images);
    }
    [model, worn, tracking] = [next, dressed, next.tracking];
    felt();
    onModel(model);
  };
  const lost = (e: Event) => { e.preventDefault(); cancelAnimationFrame(request); };
  const restored = () => { renderer = createRenderer(canvas, worn, images); request = requestAnimationFrame(frame); };
  canvas.addEventListener("webglcontextlost", lost);
  canvas.addEventListener("webglcontextrestored", restored);

  const stage: Stage = {
    handle(msg) {
      if (msg.type === "face") face = msg.frame;
      else if (msg.type === "zero") zero = msg.frame;
      else if (msg.type === "body") body = msg.frame;
      else if (msg.type === "body-zero") bodyZero = msg.frame;
      else if (msg.type === "mood") mood = msg.mood;
      else if (msg.type === "feeling") { feeling = msg.feeling; felt(); }
      else if (msg.type === "hold") hold = msg.hold;
      else if (msg.type === "sleep") acting.sleep(msg.on);
      else if (msg.type === "act") { if (msg.what !== "vape") acting[msg.what](); else if (!acting.asleep()) vaping.hit(); }
      else if (msg.type === "beat") acting.beat(msg.seconds);
      else if (msg.type === "keys") life.follow(msg.state !== "off");
      // In a mirror the left hand is on the left.
      else if (msg.type === "tap") {
        if (acting.asleep()) return;
        const at = (msg.hand === "left") === tracking.mirror ? 0 : 1, { mouse } = model.rig;
        life.press(at);
        if (at === 1) resting.key();
        if (mouse && model.parts.find((p) => p.id === mouse.typing.part)?.side === (at ? "img_right" : "img_left")) mousing.key();
      } else if (msg.type === "mouse") mousing.follow(msg.state !== "off");
      else if (msg.type === "moved") {
        if (raised) return;
        // Away from the person is away from the character too, and so toward whoever watches it.
        mousing.move(tracking.mirror ? msg.x : -msg.x, -msg.y);
        mousing.buttons(msg.left, msg.right);
      }
      else if (msg.type === "props" && msg.name === name) { stage.props(msg.props); onModel(model); }
      else if (msg.type === "model" && msg.name === name) reload(msg.pictures).catch((e: Error) => onError(e.message));
    },
    pose: (p, h = {}) => { hand = p; shapes = h; },
    fit: (width, height) => { wanted = [width, height]; },
    tracking: (t) => { tracking = t; },
    props: (props) => { model = { ...model, props }; worn = { ...worn, props }; },
    dispose() {
      disposed = true;
      cancelAnimationFrame(request);
      canvas.removeEventListener("webglcontextlost", lost);
      canvas.removeEventListener("webglcontextrestored", restored);
      renderer.dispose();
    },
  };
  return { stage, model };
}
