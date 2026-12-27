import { createRoot } from "react-dom/client";
import { Create } from "./Create.tsx";
import { Player } from "./Player.tsx";
import { Studio } from "./Studio.tsx";
import { Tracker } from "./Tracker.tsx";
import { VapeTest } from "./VapeTest.tsx";
import { words } from "./words.ts";

Object.assign(words, {
  gone: "The studio is not running. Start it with npm start.",
  notAllowed: "The browser is not allowed to use the webcam. Allow it from the icon in the address bar, then try again.",
  missing: (which: string) => `The ${which} tracking file is missing. Run "npm run setup" once, then try again.`,
} satisfies typeof words);

const player = /^\/player\/([\w-]+)$/.exec(location.pathname);
const create = /^\/new(?:\/([\w-]+))?$/.exec(location.pathname);
// The player has to stay see-through for OBS, so only the other pages get a background.
if (!player) document.documentElement.classList.add("app");
createRoot(document.getElementById("root")!).render(player ? <Player name={player[1]} /> : location.pathname === "/tracker" ? <Tracker /> : location.pathname === "/vape-test" ? <VapeTest /> : create ? <Create id={create[1] ?? null} /> : <Studio />);
