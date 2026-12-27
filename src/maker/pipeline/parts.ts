import type { Rgba } from "../../images.ts";

/** Layer order for each split, back to front. Layer 0 is always the background. */
export const COARSE_LAYERS = ["background", "back_hair", "body", "neck", "head", "front_hair"];
/** The same with something standing in front of the character. */
export const coarseLayers = (front = "") => [...COARSE_LAYERS, ...(front ? ["prop"] : [])];
export const HEAD_LAYERS = ["background", "face_base", "ears", "eyes", "brows", "mouth_nose"];
export const EYE_LAYERS = ["background", "eye_whites", "irises", "lashes"];
export const HAIR_LAYERS = ["background", "hair_left", "hair_middle", "hair_right"];

/** Only for characters with something behind the body, such as a tail or wings. */
export const BODY_LAYERS = ["background", "behind_body", "torso"];
export const ARM_LAYERS = ["background", "arms_body", "forearms", "upper_arms", "hands"];

export const EYE_STATES = ["closed", "smile"];
export const MOUTH_STATES = ["open", "a", "i", "u", "e", "o", "smile"];

/** Parts that come in pairs and are also saved per image side. */
export const PAIRED = ["ears", "brows", "eye_whites", "irises", "lashes"];

/** Finished parts from back to front. Accessories go just behind the front hair. */
export const DRAW_ORDER = ["behind_body", "back_hair", "neck", "body", "torso", "face_base", "ears", "eye_whites", "irises", "lashes", "brows", "mouth_nose", "front_hair"];

const DESCRIBE: Record<string, string> = {
  background: "a plain empty background with no part of the character",
  back_hair: "all hair that hangs behind the head, neck and shoulders, and nothing else",
  body: "the torso, shoulders, arms and clothing, without the neck or head",
  neck: "the bare neck only, continuing up behind the chin and down under the collar",
  head: "the head: face skin, ears, eyes, eyebrows, nose and mouth, without any hair; forehead complete where hair covered it",
  front_hair: "the bangs and side locks that fall in front of the face, and nothing else",
  face_base: "smooth face skin only: no ears, eyes, eyebrows, nose or mouth, with skin painted where they were",
  ears: "both ears (human or animal), and nothing else",
  eyes: "both complete open eyes: whites, irises and lashes, and nothing else",
  brows: "both eyebrows only",
  mouth_nose: "the nose and the closed mouth only",
  eye_whites: "both eye whites only, with the white continuing where the iris was",
  irises: "both irises with pupils and highlights only, as complete circles",
  lashes: "both upper and lower eyelash and eyelid lines only",
  arms_body: "the body with its clothing, hood, collar, hips and legs, but without any arm, sleeve or hand; the sides of the shirt, the waist and the hips are painted in where the arms were in front of them",
  forearms: "both forearms only, without sleeves or hands; at the top each one goes on well up inside its sleeve and ends there in a rounded elbow, at the bottom it goes on a little under the hand",
  upper_arms: "both upper arms with their sleeves only, down to the end of the sleeve, without forearms; at the top each one ends in a full, rounded shoulder, painted in where the hood, collar or shirt covered it. The hood and the collar themselves stay on the body layer",
  hands: "both hands or paws only, up to the wrist, each ending there in a rounded edge that overlaps the forearm",
  hair_left: "the lock of front hair on the left side of the image",
  hair_middle: "the bangs over the forehead",
  hair_right: "the lock of front hair on the right side of the image",
};

export const besideProp = (front: string): Record<string, string> => ({
  prop: `${front} in front of the character, and nothing else, cut off at the edges of the image exactly as it is now`,
  body: `${DESCRIBE.body}, whole up to the edges of the image, with everything ${front} was hiding painted in`,
});

export function decomposePrompt(names: string[], subject: string, describe: Record<string, string> = {}): string {
  return [
    `Decompose this image of ${subject} into ${names.length} separate full-canvas registered layers for 2D rigging.`,
    "Return exactly one image per layer, in this order, back to front:",
    ...names.map((n, i) => `Layer ${i}: ${describe[n] ?? DESCRIBE[n] ?? n}.`),
    "Every layer keeps the exact canvas size, position and scale of the input, so stacking them in order rebuilds it.",
    "Apart from Layer 0, everything outside a layer's own content is transparent. Paint in what other layers were hiding. Do not redesign anything.",
  ].join("\n");
}

export const SHEET_PROMPT = (subject: string) => [
  subject || "The character in the reference images.",
  "Draw this one character for a 2D VTuber model, anime style with clean line art and soft cel shading.",
  "Facing the viewer straight on, symmetrical pose, neutral expression, eyes open, mouth closed.",
  "Upper body from the hips up, arms down and clear of the torso, whole head and hair inside the frame with a small margin.",
  "Transparent background, no text, no props, no shadow behind the character.",
].join("\n");

/** What the reference sheet shows, as read by Google and corrected by the person. */
export type Findings = { looks: string; items: string[]; animalEars: boolean; tail: boolean; wings: boolean; /** What shows when the mouth is open, such as fangs. The drawing has it closed. */ mouth?: string; /** Something that stands still in front, which the character looks at, and the side of the picture it is on. */ screen?: Screen };
export type Screen = { what: string; side: "left" | "right" };

/** What is split off as a part of its own, because it hangs behind the body. */
export const behindOf = ({ tail, wings }: Findings): string => [tail && "tail", wings && "wings"].filter(Boolean).join(" and ");

/** One flat drawing of the character on the reference sheet, ready to be split into parts. */
export function drawingPrompt(f: Findings): string {
  const behind = behindOf(f);
  return SHEET_PROMPT([
    "The exact character in the reference images, which decide every design detail.",
    f.looks.trim(),
    ...(f.animalEars ? ["The character has animal ears. Show both of them whole."] : []),
    ...(f.items.length ? [`It wears or carries: ${f.items.join(", ")}.`] : []),
    ...(behind ? [`Keep the ${behind} in frame, behind the body and not touching the arms.`] : []),
    "Keep every colour, accessory and side exactly as in the references. One single figure only, no extra views.",
  ].filter(Boolean).join("\n"));
}

export const changePrompt = (change: string): string => [
  `Edit the first image. Change only this: ${change.trim()}`,
  "Keep everything else exactly as it is: the pose, framing, size, line art, colours, shading and the transparent background.",
  "Any further images show the same character and decide details the change does not mention. One single figure only, no extra views.",
].join("\n");

export const segmentPrompt = (items: string[]) => [
  "Segment and extract these items from the character onto a transparent background, returning one image per item, in this order:",
  ...items.map((item, i) => `${i + 1}. ${item}`),
  "Show each item exactly as drawn: same angle, colours and proportions, with nothing added and nothing else in the image.",
].join("\n");

const KEEP = "Match the existing line art, colours and shading exactly. Change nothing outside the mask.";
const KEEP_REST = "Keep the canvas size, the position and scale of the drawing, and everything already drawn exactly as they are. Match the existing line art, colours and shading. Leave the rest transparent.";
export const FILL_PROMPTS: Record<string, string> = {
  face_base: `Continue the forehead and face skin under where the bangs were, same style and shading; do not draw hair. ${KEEP_REST}`,
  back_hair: `Complete the hair that is hidden behind the head and shoulders. ${KEEP_REST}`,
  neck: `Complete the neck under the chin. ${KEEP_REST}`,
  eye_whites: `Complete the eye whites where the irises were. Do not draw irises, pupils or lashes. ${KEEP_REST}`,
};

const EYES: Record<string, string> = {
  closed: "Both eyes gently closed: the upper lid is down with its lash line resting along the bottom of the eye, no eye white or iris visible",
  smile: "Both eyes closed in a happy smile, the lash lines curving upward like arches, no eye white or iris visible",
};
const MOUTHS: Record<string, string> = {
  open: "The mouth wide open, showing the inside of the mouth, upper teeth and tongue",
  a: 'The mouth saying "ah": open tall and round',
  i: 'The mouth saying "ee": wide and nearly shut, teeth showing',
  u: 'The mouth saying "oo": small, round and pushed forward',
  e: 'The mouth saying "eh": half open and wide',
  o: 'The mouth saying "oh": a medium round opening',
  smile: "The mouth closed in a wide happy smile",
};
export const statePrompt = (part: "eyes" | "mouth", state: string, inside = "", posed = false) =>
  `${posed ? "The head is turned and tilted: follow its angle, and keep the two eyes at their own height and width. " : ""}${(part === "eyes" ? EYES : MOUTHS)[state]}. ${inside && part === "mouth" && state !== "smile" ? `This character's open mouth shows: ${inside}. ` : ""}${KEEP}`;

export const HAND_SHAPES = ["open", "fist", "point", "peace"] as const;
export type HandShape = (typeof HAND_SHAPES)[number];
const HANDS: Record<HandShape, string> = {
  open: "open as in a friendly wave: every finger stretched out and slightly spread, the whole palm showing",
  fist: "a closed fist: every finger curled tightly onto the palm, the thumb folded across them",
  point: "pointing straight up with the index finger only: that finger is stretched out, all the others are curled onto the palm, the thumb folded over them",
  peace: "a peace sign: the index and middle finger stretched up and spread in a V, all the others curled onto the palm, the thumb folded over them",
};
export const handPrompt = (shape: HandShape, withOpen: boolean): string => [
  `Edit the first image: redraw this one hand in a new shape, ${HANDS[shape]}.`,
  "The arm comes in from the bottom and the hand points straight up. We see the palm side, with the thumb on the right side of the image.",
  "Keep the wrist and the arm below it exactly where they are, just as wide. Keep the palm the same size as now. Keep the same kind of hand: the same fur or skin, claws or nails, paw pads if it has them, number of fingers, colours, line art and shading.",
  ...(withOpen ? ["The second image shows the same hand opened. Match its palm, pads, fingers and claws."] : []),
  "Only this hand on a transparent background, nothing else.",
].join("\n");

export type Angle = "left" | "right" | "up" | "down";
const ANGLES: Record<Angle, string[]> = {
  ...(Object.fromEntries((["left", "right"] as const).map((side) => [side, [
    `Edit the first image inside the mask only: redraw the character's head turned about 30 degrees toward the ${side} edge of the image, a gentle three-quarter view.`,
    `The nose, eyes and mouth shift toward the ${side} edge, the far cheek narrows, and more of the hair and head on the ${side === "left" ? "right" : "left"} side shows.`,
  ]])) as Record<"left" | "right", string[]>),
  up: [
    "Edit the first image inside the mask only: redraw the character's head tilted back, looking up about 25 degrees, still facing straight ahead and not turned to either side.",
    "The eyes, nose and mouth sit higher on the face and closer together, the chin lifts and a little of its underside and more of the neck show, the forehead and bangs look shorter, and the ears lean back.",
  ],
  down: [
    "Edit the first image inside the mask only: redraw the character's head tilted forward, looking down about 25 degrees, still facing straight ahead and not turned to either side.",
    "The eyes, nose and mouth sit lower on the face and closer together, the chin comes nearer the collar and hides more of the neck, and more of the top of the head and hair shows.",
  ],
};

/** The same for a head that is already turned toward a screen at one side of the image. */
function deskAngle(angle: Angle, side: "left" | "right"): string[] {
  const other = side === "left" ? "right" : "left";
  if (angle === side) return [
    `Edit the first image inside the mask only: redraw the character's head turned about 25 degrees further toward the ${side} edge of the image than it is now, close to a side view.`,
    `The nose, eyes and mouth shift toward the ${side} edge, the far cheek and the far eye narrow, and more of the hair and head on the ${other} side shows.`,
  ];
  if (angle === other) return [
    "Edit the first image inside the mask only: redraw the character's head turned about 25 degrees back toward the viewer, so that the face is seen almost from the front.",
    `The nose, eyes and mouth shift toward the ${other} edge, both cheeks show about equally, and less of the hair on the ${other} side shows.`,
  ];
  return [
    `Edit the first image inside the mask only: redraw the character's head ${angle === "up" ? "lifted about 20 degrees, as if looking over the top of the screen" : "lowered about 20 degrees, as if looking at the bottom of the screen"}, still turned toward the ${side} edge exactly as far as now.`,
    angle === "up" ? "The eyes, nose and mouth sit higher on the face, the chin lifts and more of the neck shows, and the forehead and bangs look shorter."
      : "The eyes, nose and mouth sit lower on the face, the chin comes nearer the collar, and more of the top of the head and hair shows.",
  ];
}

export function anglePrompt(angle: Angle, withReference: boolean, screen?: "left" | "right"): string {
  return [
    ...(screen ? deskAngle(angle, screen) : ANGLES[angle]),
    screen ? `Keep the head the same size, on the same neck, leaning sideways as much as now. Keep the same expression and the mouth closed. The eyes keep looking down at the screen at the ${screen} edge.`
      : "Keep the head the same size, at the same height, upright, on the same neck. Keep the same expression, with the eyes looking where the head points and the mouth closed.",
    "Same character, line art, colours and shading. Keep every ear, hair strand and accessory on the same side of the head as now, and add nothing new. Plain white background.",
    ...(withReference ? ["Any further images are references: use them only to see how this head looks from other angles, not for their pose, lighting or background."] : []),
  ].join("\n");
}

/** Name layers by the order they came back. The names themselves are never returned by the model. */
export function mapLayers(names: string[], images: Rgba[]) {
  return {
    named: Object.fromEntries(names.slice(0, images.length).map((n, i) => [n, images[i]])) as Record<string, Rgba>,
    extras: images.slice(names.length),
    missing: names.slice(images.length),
  };
}

export const slug = (name: string, index: number): string =>
  name.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 40) || `item_${index + 1}`;
