import { basename, join } from "node:path";
import { app, BrowserWindow, dialog, Menu, session } from "electron";
import { asked, readCharacterFile } from "./asked.ts";
import { startViewer, type Viewer } from "./server.ts";

async function run(): Promise<void> {
  let viewer: Viewer, window: BrowserWindow | null = null;
  /** Without waiting for an answer once there is a window: this program also feeds OBS. */
  const tell = (what: string, why: string) => {
    if (window) void dialog.showMessageBox(window, { type: "error", title: "Pawppet", message: what, detail: why, buttons: ["OK"] });
    else dialog.showErrorBox(what, why);
  };
  const add = async (files: string[]): Promise<string | undefined> => {
    let name: string | undefined;
    for (const file of files) {
      try { name = await viewer.add(await readCharacterFile(file)); } catch (e) { tell(`${basename(file)} could not be opened`, (e as Error).message); }
    }
    return name;
  };

  await app.whenReady();
  try {
    viewer = await startViewer({ dir: join(app.getPath("userData"), "characters"), webDir: join(__dirname, "web"), trackerDir: join(__dirname, "trackers"), wasmDir: join(__dirname, "wasm") });
  } catch (e) {
    dialog.showErrorBox("Pawppet could not start", (e as Error).message);
    return app.exit(1);
  }
  const own = (url: string) => URL.canParse(url) && new URL(url).origin === viewer.url;

  // Only the camera, and only for the app's own page. Nothing ever goes to the internet.
  const allow = (permission: string, url: string, types: string[] = []) => own(url) && (permission === "clipboard-sanitized-write" || (permission === "media" && !types.includes("audio")));
  session.defaultSession.setPermissionRequestHandler((_, permission, answer, details) => answer(allow(permission, details.requestingUrl, (details as { mediaTypes?: string[] }).mediaTypes)));
  session.defaultSession.setPermissionCheckHandler((_, permission, origin, details) => allow(permission, origin, [details.mediaType ?? ""]));
  const socket = viewer.url.replace("http:", "ws:");
  session.defaultSession.webRequest.onBeforeRequest((details, answer) => answer({ cancel: !(own(details.url) || details.url.startsWith(`${socket}/`) || /^(blob|data|devtools):/.test(details.url)) }));
  app.on("web-contents-created", (_, page) => {
    page.setWindowOpenHandler(() => ({ action: "deny" }));
    page.on("will-navigate", (e) => { if (!own(e.url)) e.preventDefault(); });
  });

  app.on("second-instance", (_, args, folder) => {
    if (window?.isMinimized()) window.restore();
    window?.focus();
    void add(asked(args, folder));
  });
  app.on("window-all-closed", () => { void viewer.close().finally(() => app.quit()); });

  const name = await add(asked(process.argv, process.cwd()));
  Menu.setApplicationMenu(null);
  window = new BrowserWindow({
    title: "Pawppet", width: 1200, height: 820, minWidth: 480, minHeight: 480, backgroundColor: "#17151c",
    // While streaming it is mostly covered by other windows, and has to go on.
    webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false, backgroundThrottling: false, spellcheck: false },
  });
  window.on("closed", () => { window = null; });
  let crashed = 0;
  window.webContents.on("render-process-gone", (_, { reason }) => {
    if (reason === "clean-exit" || !window) return;
    if (Date.now() - crashed < 30000) return tell("The page stopped working", "Close the app and open it again. If it keeps happening, the computer may be short of memory.");
    crashed = Date.now();
    window.webContents.reload();
  });
  await window.loadURL(name ? `${viewer.url}/?show=${encodeURIComponent(name)}` : viewer.url).catch((e) => { if (window) throw e; }); // closed while it was loading
}

app.commandLine.appendSwitch("disable-features", "CalculateNativeWinOcclusion"); // Windows would put a covered window to sleep
app.commandLine.appendSwitch("disable-background-networking");
if (app.requestSingleInstanceLock()) run().catch((e: Error) => { dialog.showErrorBox("Pawppet has a problem", e.message); app.exit(1); });
else app.quit();
