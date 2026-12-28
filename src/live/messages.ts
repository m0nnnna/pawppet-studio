import type { ActName } from "../model/acting.ts";
import type { BodyFrame } from "../model/body.ts";
import type { Feeling } from "../model/feelings.ts";
import type { Prop } from "../model/props.ts";
import type { FaceFrame } from "../model/tracking.ts";

export type Source = "off" | "webcam" | "iphone";
/** The half of the keyboard a key is on, seen by the person typing. */
export type Hand = "left" | "right";
/** How far the real mouse moved, in its own counts, to the right and toward the person, and which buttons are down. */
export type Moved = { x: number; y: number; left: boolean; right: boolean };
/**
 * Whether a real keyboard or mouse can be noticed. "blocked": there is one that this program may not read. "asking": the person is asked for
 * the password for that. "refused": they were, and it was not given. "none": none is connected. */
export type Heard = "on" | "blocked" | "asking" | "refused" | "none";
export type State = "off" | "waiting" | "live";
/** What the server tells every page that shows or tracks a character. */
export type LiveMessage =
  | { type: "face"; frame: FaceFrame | null } // null: tracking lost
  | { type: "zero"; frame: FaceFrame | null } // the face that counts as looking straight ahead
  | { type: "body"; frame: BodyFrame | null } // null: not in view, or not followed
  | { type: "body-zero"; frame: BodyFrame | null } // the body that counts as sitting straight
  | { type: "mood"; mood: string | null } // the expression that is switched on
  /** Whether expressions come by themselves, how easily from 0 to 1, and what the face shows right now. A chosen expression goes first. */
  | { type: "feeling"; on: boolean; ease: number; feeling: Feeling | null }
  | { type: "hold"; hold: string | null } // the pose an arm was asked to rest in
  | { type: "sleep"; on: boolean } // he sleeps until the owner is back
  | { type: "act"; what: ActName } // something small he does once
  | { type: "beat"; seconds: number } // music, with the time until the next beat
  | { type: "tap"; hand: Hand } // a key went down
  /** Whether real key presses move the hands. Never sent where that is not possible. */
  | { type: "keys"; state: "off" | "waiting" | Heard }
  | ({ type: "moved" } & Moved)
  /** The same for the mouse. */
  | { type: "mouse"; state: "off" | "waiting" | Heard }
  /** `mine` and `bodyMine`: the page that gets this is the one whose webcam is in use for the face, or for the body. */
  | { type: "status"; source: Source; state: State; fps: number; mine: boolean; body: State; bodyMine: boolean; detail?: string }
  /** model.json changed, read it again. `pictures`: its drawings did too. */
  | { type: "model"; name: string; pictures?: true }
  /** A prop was switched on or off, or moved. */
  | { type: "props"; name: string; props: Prop[] }
  | { type: "models" }; // a model was added
export type ClientMessage =
  | { type: "face"; frame: FaceFrame | null }
  | { type: "source"; source: Source; phoneIp?: string }
  | { type: "body"; frame: BodyFrame | null }
  /** Follow the body with this page's webcam, whatever follows the face. */
  | { type: "follow-body"; on: boolean }
  | { type: "mood"; mood: string | null }
  /** Let expressions come by themselves, or not. */
  | { type: "feel"; on: boolean; ease?: number }
  | { type: "hold"; hold: string | null }
  | { type: "sleep"; on: boolean }
  | { type: "act"; what: ActName }
  | { type: "beat"; seconds: number }
  /** Move the hands with real key presses. */
  | { type: "follow-keys"; on: boolean }
  /** Let Linux ask the person for permission to read the keyboard. */
  | { type: "allow-keys" }
  /** The same for the mouse. */
  | { type: "follow-mouse"; on: boolean }
  | { type: "allow-mouse" }
  | { type: "neutral" };
