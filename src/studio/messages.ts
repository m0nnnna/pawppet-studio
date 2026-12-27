import type { LiveMessage } from "../live/messages.ts";
import type { Pose } from "../model/params.ts";
import type { View } from "./commands.ts";
import type { ChatState } from "./chat.ts";

export type ServerMessage = LiveMessage
  | { type: "character"; view: View } // a character being made has changed
  | ({ type: "chat" } & ChatState)
  | { type: "pose"; name: string; pose: Pose | null }; // an agent shows a pose, or lets go
