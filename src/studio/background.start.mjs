// Starts background.ts on its own thread, which has to load TypeScript itself.
import { register } from "tsx/esm/api";

register();
await import("./background.ts");
