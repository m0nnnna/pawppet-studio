/** The viewer without its window, for trying the page in a browser. It shows what `npm run viewer` or `npm run release` built last. */
import { fileURLToPath } from "node:url";
import { startViewer } from "./server.ts";

const at = (path: string) => fileURLToPath(new URL(`../${path}`, import.meta.url));
const { url } = await startViewer({ dir: process.env.VIEWER_DIR ?? at("dist-viewer/characters"), webDir: at("dist-viewer/app/web"), trackerDir: at("vendor"), wasmDir: at("node_modules/@mediapipe/tasks-vision/wasm") });
console.log(`Viewer: ${url}`);
