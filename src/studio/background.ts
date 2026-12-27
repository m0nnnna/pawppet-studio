import { isMainThread, parentPort, Worker, workerData } from "node:worker_threads";
import { importRun } from "./import.ts";

type Args = Parameters<typeof importRun>;
type Answer = { made: Awaited<ReturnType<typeof importRun>> } | { why: string };
const HERE = "vts-import";

/** Rigging a character takes seconds of calculating. On its own thread, a character that is live keeps moving. */
export function importInBackground(...args: Args): ReturnType<typeof importRun> {
  return new Promise((done, fail) => {
    const worker = new Worker(new URL("./background.start.mjs", import.meta.url), { execArgv: [], workerData: { [HERE]: args } });
    worker.once("message", (a: Answer) => ("why" in a ? fail(new Error(a.why)) : done(a.made)));
    worker.once("error", fail);
    worker.once("exit", (code) => fail(new Error(`Putting the character together stopped early (${code})`)));
  });
}

if (!isMainThread && workerData?.[HERE])
  importRun(...(workerData[HERE] as Args)).then((made): Answer => ({ made }), (e: Error): Answer => ({ why: e.message })).then((a) => parentPort!.postMessage(a));
