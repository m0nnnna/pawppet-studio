import { FilesetResolver, HandLandmarker, PoseLandmarker } from "@mediapipe/tasks-vision";
import { armsFrom, type HandPoints } from "../src/model/arm-tracking.ts";
import { type BodyFrame, fromPoseLandmarks, type Point } from "../src/model/body.ts";

/** Pictures to look at, or whether arms are wanted, and whether hand shapes can be had. */
export type ToWorker = VideoFrame | ImageBitmap | { arms: boolean; hands: boolean };
export type FromWorker = { ready: true } | { frame: BodyFrame | null } | { error: string } | { handsFailed: string };
const page = self as unknown as { postMessage(m: FromWorker): void; onmessage: ((e: MessageEvent<ToWorker>) => void) | null };

let wanted = { arms: false, hands: false };
page.onmessage = ({ data }) => { if ("arms" in data) wanted = data; };

/** Follows shoulders, arms and hands next to the page, so that the face never has to wait for them. One picture in, one answer out. */
async function start(): Promise<void> {
  const files = await FilesetResolver.forVisionTasks("/vendor/wasm");
  const options = (file: string) => ({ baseOptions: { modelAssetPath: `/vendor/${file}`, delegate: "GPU" as const }, canvas: new OffscreenCanvas(1, 1), runningMode: "VIDEO" as const });
  const tracker = await PoseLandmarker.createFromOptions(files, { ...options("pose_landmarker.task"), numPoses: 1 });
  let hands: HandLandmarker | null = null, loading = false, broken = "";
  const without = (e: unknown) => { [hands, broken] = [null, String(e)]; page.postMessage({ handsFailed: broken }); };
  const loadHands = () => {
    if (!wanted.arms || !wanted.hands) return;
    if (broken) return without(broken);
    if (loading) return;
    loading = true;
    HandLandmarker.createFromOptions(files, { ...options("hand_landmarker.task"), numHands: 2 }).then((made) => { hands = made; }, without);
  };
  const findHands = (picture: VideoFrame | ImageBitmap, now: number): HandPoints[] => {
    if (!hands || !wanted.hands) return [];
    try {
      const { landmarks, worldLandmarks } = hands.detectForVideo(picture, now);
      return landmarks.map((points, i) => ({ points: points as Point[], world: worldLandmarks[i] as Point[] }));
    } catch (e) { without(e); return []; }
  };
  page.onmessage = ({ data: picture }) => {
    if ("arms" in picture) { wanted = picture; return loadHands(); }
    try {
      const [width, height] = "displayWidth" in picture ? [picture.displayWidth, picture.displayHeight] : [picture.width, picture.height];
      const aspect = width / height, now = performance.now(), { landmarks, worldLandmarks } = tracker.detectForVideo(picture, now);
      const points = landmarks[0] as Point[] | undefined, world = worldLandmarks[0] as Point[];
      const frame = points ? fromPoseLandmarks(points, world, aspect, Date.now()) : null;
      if (frame && wanted.arms) {
        const arms = armsFrom(points!, [], aspect);
        // Hands cost the most, so they are only looked for while a wrist is up.
        frame.arms = arms.left || arms.right ? armsFrom(points!, findHands(picture, now), aspect) : arms;
      }
      page.postMessage({ frame });
    } catch (e) {
      page.postMessage({ error: String(e) });
    } finally { picture.close(); }
  };
  loadHands();
  page.postMessage({ ready: true });
}
start().catch((e) => page.postMessage({ error: String(e) }));
