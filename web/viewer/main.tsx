import { createRoot } from "react-dom/client";
import { Player } from "../Player.tsx";
import { Viewer } from "./Viewer.tsx";

const player = /^\/player\/([\w-]+)$/.exec(location.pathname);
// The player has to stay see-through for OBS.
if (!player) document.documentElement.classList.add("app");
createRoot(document.getElementById("root")!).render(player ? <Player name={player[1]} /> : <Viewer />);
