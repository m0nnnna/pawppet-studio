/**
 * The whole studio for a free rehearsal: plain shapes stand in for Google's drawings, and everything it makes goes to a
 * temporary folder. It never reads the key. Start: npm run rehearse -- [--dir folder] [--port 4320] [--fail label] [--wait ms]
 */
import { mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { build } from "vite";
import { ProviderError, type GenerateRequest, type ImageProvider } from "../src/maker/provider/types.ts";
import { startServer } from "../src/studio/server.ts";
import { PretendProvider, PretendReader } from "../tests/studio/pretend.ts";

const root = fileURLToPath(new URL("..", import.meta.url));
const { values } = parseArgs({ options: { dir: { type: "string", default: join(tmpdir(), "vts-rehearsal") }, port: { type: "string", default: "4320" }, fail: { type: "string" }, wait: { type: "string", default: "1000" } } });
const shapes = new PretendProvider(), reader = new PretendReader();
let fail = values.fail;

const provider: ImageProvider = {
  name: "gemini",
  async generate(req: GenerateRequest) {
    await new Promise((done) => setTimeout(done, Number(values.wait)));
    if (req.label === fail) {
      fail = undefined;
      throw new ProviderError("other", "The model returned no image. It said: this is only a rehearsal of a refusal.");
    }
    return shapes.generate(req);
  },
};

const dir = values.dir, webDir = join(dir, "dist"), modelsDir = join(dir, "models");
await mkdir(modelsDir, { recursive: true });
await build({ configFile: join(root, "vite.config.ts"), root: join(root, "web"), logLevel: "warn", build: { outDir: webDir, emptyOutDir: true } });
const { url } = await startServer({ port: Number(values.port), google: { ready: () => true, provider: () => provider, reader: () => reader }, outDir: join(dir, "out"), modelsDir, webDir, vendorDir: join(root, "vendor") });
console.log(`Rehearsal: ${url}\nEverything it makes is in ${dir}`);
