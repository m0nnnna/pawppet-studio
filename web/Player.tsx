import { useEffect, useRef, useState } from "react";
import type { Model } from "../src/model/format.ts";
import type { LiveMessage } from "../src/live/messages.ts";
import { roomAround } from "../src/model/room.ts";
import { createStage, openSocket, type Stage } from "./live.ts";

/** Only the character, on nothing: the page OBS shows. It never uses the camera itself. */
export function Player({ name }: { name: string }) {
  const ref = useRef<HTMLCanvasElement>(null), [error, setError] = useState("");
  useEffect(() => {
    const canvas = ref.current!, query = new URLSearchParams(location.search);
    const number = (key: string, otherwise: number) => { const v = parseFloat(query.get(key) ?? ""); return Number.isFinite(v) ? v : otherwise; };
    const scale = Math.min(10, Math.max(0.05, number("scale", 1))), x = number("x", 0), y = number("y", 0);
    let stage: Stage | null = null, gone = false, fit = () => {};
    const early = new Map<string, LiveMessage>();
    const socket = openSocket<{ type: "added"; name: string }>((msg) => {
      // The character was removed and is back: start over, also after an error.
      if (msg.type === "added") { if (msg.name === name) location.reload(); }
      else if (stage) stage.handle(msg);
      else early.set(msg.type, msg);
    });
    let shown: Model;
    createStage(canvas, name, setError, () => gone, (changed) => { shown = changed; fit(); }).then((made) => {
      if (!made) return;
      shown = made.model;
      fit = () => {
        const { width, height } = shown.canvas, room = roomAround(shown);
        // The drawing itself fills the window's height or width, standing on its lower edge.
        const size = Math.min(innerWidth / width, innerHeight / height) * scale, w = room.width * size, h = room.height * size;
        Object.assign(canvas.style, { width: `${w}px`, height: `${h}px`, left: `${(innerWidth - w) / 2 + x}px`, top: `${innerHeight - h + y}px` });
        const sharp = Math.min(devicePixelRatio, 4096 / Math.max(w, h));
        [canvas.width, canvas.height] = [Math.round(w * sharp), Math.round(h * sharp)];
      };
      fit();
      stage = made.stage;
      early.forEach(stage.handle);
    }).catch((e: Error) => setError(e.message));
    const resize = () => fit();
    addEventListener("resize", resize);
    return () => {
      gone = true;
      removeEventListener("resize", resize);
      socket.close();
      stage?.dispose();
    };
  }, [name]);
  return <>
    <canvas ref={ref} className="player" />
    {error && <p className="player-error">{error}</p>}
  </>;
}
