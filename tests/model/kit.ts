import type { Box, Model, Part, Role, Side } from "../../src/model/format.ts";
import { gridMesh } from "../../src/model/mesh.ts";

const part = (id: string, role: Role, [x, y, w, h]: number[], more: Partial<Part> = {}): Part => {
  const box: Box = { x, y, w, h };
  return { id, file: `parts/${id}.png`, role, box, depth: 0, mesh: gridMesh(box, 10), ...more };
};
const pair = (id: string, role: Role, [x, y, w, h]: number[], more: Partial<Part> = {}, clip?: string): Part[] =>
  (["img_left", "img_right"] as Side[]).map((side) =>
    part(`${id}_${side}`, role, [side === "img_left" ? x : 400 - x - w, y, w, h], { ...more, side, ...(clip && { clipTo: `${clip}_${side}` }) }));

/** A symmetric character on a 400 by 520 canvas, with its head centred on x = 200. */
export function kit(without: string[] = []): Model {
  const parts = [
    part("behind_body", "behind_body", [280, 300, 90, 40]),
    part("back_hair", "back_hair", [120, 40, 160, 180], { depth: -0.45 }),
    part("neck", "neck", [180, 190, 40, 70]),
    part("torso", "body", [100, 250, 200, 270]),
    part("face_base", "face", [140, 70, 120, 150]),
    ...pair("eye_white", "eye_white", [155, 140, 34, 16]),
    ...pair("iris", "iris", [162, 137, 20, 22], {}, "eye_white"),
    ...pair("lash", "lash", [153, 136, 38, 20]),
    part("mouth_nose", "mouth", [192, 172, 16, 23]),
    ...["open", "a", "i", "u", "e", "o", "smile"].map((state) => part(`mouth_${state}`, "mouth_state", [182, 184, 36, 24], { state })),
    ...["closed", "smile"].flatMap((state) => pair(`eye_${state}`, "eye_state", [151, 132, 42, 30], { state })),
    ...pair("brow", "brow", [155, 122, 34, 4]),
    part("front_hair", "front_hair", [130, 50, 140, 140], { depth: 0.18 }),
    ...pair("ear", "ear", [135, 40, 40, 45]),
  ];
  return {
    format: 1, name: "kit", canvas: { width: 400, height: 520 },
    parts: parts.filter((p) => !without.includes(p.id)),
    rig: {
      head: { cx: 200, cy: 145, rx: 60, ry: 75 }, neckPivot: [200, 197], bodyPivot: [200, 520], behindPivot: [282, 320], mouthLine: 193,
      swing: { hair: 1, behind: 1 },
    },
    tracking: { mirror: true, smoothing: 0.5, gain: {} },
  };
}

/** The same character with arms that move: shoulders at y = 280, elbows at 370, wrists at 450. */
export function armed(): Model {
  const model = kit(), at = model.parts.findIndex((p) => p.id === "torso") + 1;
  const arm = [
    ...pair("forearm", "forearm", [80, 355, 30, 105]), ...pair("upper_arm", "upper_arm", [78, 265, 34, 115]),
    ...["relaxed", "fist"].flatMap((state) => pair(`hand_${state}`, "hand", [78, 440, 34, 50], { state })),
  ];
  const joints = (x: number) => ({ shoulder: [x, 280], elbow: [x, 370], wrist: [x, 450] }) as { shoulder: [number, number]; elbow: [number, number]; wrist: [number, number] };
  return { ...model, parts: model.parts.toSpliced(at, 0, ...arm), rig: { ...model.rig, arms: { img_left: joints(95), img_right: joints(305) } } };
}
