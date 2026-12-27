import { copyFile, link, mkdir, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { packCharacter } from "../live/character-file.ts";

const readme = (name: string, installers: string[]) => `${name}
${"=".repeat(name.length)}

${name}.vtuber is a character for the Pawppet app. It is an ordinary zip file with all its pictures inside, so you can also open it with any zip program.
Keep a copy of it somewhere safe. What else you may do with it is up to whoever made it: ask them.


1. INSTALL THE APP

Windows: open ${installers.find((f) => f.endsWith(".exe")) ?? "the file that ends in Windows-Setup.exe"}.
  Windows may say that it protected your PC, because it does not know who made the app. Press "More info", then "Run anyway".

Ubuntu: open ${installers.find((f) => f.endsWith(".deb")) ?? "the file that ends in Ubuntu.deb"} with the App Center. Or open a terminal in this folder and type:
  sudo apt install ./${installers.find((f) => f.endsWith(".deb")) ?? "Pawppet-*-Ubuntu.deb"}

The app does not need an account and does not use the internet. Your webcam pictures never leave it.


2. ADD YOUR CHARACTER

Open Pawppet and drop ${name}.vtuber on it.


3. MAKE IT MOVE

With a webcam: press Webcam, sit normally, look straight ahead and press "Set neutral".

With an iPhone: get the app iFacialMocap, with the iPhone on the same WiFi as this computer. Press iPhone, type the address
that iFacialMocap shows, and press Connect. If Windows asks whether Pawppet may use the network, allow it for private networks.


4. SHOW IT IN OBS

Open Pawppet before OBS. Then add a Browser source in OBS with this address, at least 1200 wide and 1080 high:
  http://127.0.0.1:4311/player/${name}

If the character does not appear, select the source and press Refresh.
Keep Pawppet open while you stream. Other windows may cover it, and you may minimise it.
`;

const KINDS = [["the Ubuntu installer", ".deb"], ["the Windows installer", ".exe"]] as const;

/** The newest finished installers, from `releases/<version>/`. None when the app has changed since they were made. */
async function newest(releasesDir: string, stamp?: string): Promise<{ dir: string; files: string[] }> {
  const versions = (await readdir(releasesDir).catch(() => [] as string[])).filter((v) => /^\d+\.\d+\.\d+$/.test(v)).sort((a, b) => a.localeCompare(b, "en", { numeric: true }));
  const dir = join(releasesDir, versions.at(-1) ?? "");
  const old = stamp !== undefined && (await readFile(join(dir, "made-from.txt"), "utf8").catch(() => "")) !== stamp;
  return { dir, files: versions.length && !old ? (await readdir(dir)).filter((f) => KINDS.some(([, end]) => f.endsWith(end))).sort() : [] };
}

/** Make the folder to send to whoever gets one character. It holds that character and no other. */
export async function deliver({ name, modelsDir, releasesDir, outDir, stamp }: { stamp?: string; name: string; modelsDir: string; releasesDir: string; outDir: string }): Promise<{ dir: string; files: string[]; missing: string[] }> {
  if (!/^[\w-]+$/.test(name) || !(await readdir(modelsDir).catch(() => [] as string[])).includes(name)) throw new Error(`There is no character called "${name}"`);
  const packed = await packCharacter(join(modelsDir, name)), installers = await newest(releasesDir, stamp);
  const dir = join(outDir, name), fresh = join(outDir, `.new-${name}`);
  await rm(fresh, { recursive: true, force: true });
  await mkdir(fresh, { recursive: true });
  try {
    await writeFile(join(fresh, `${name}.vtuber`), packed);
    // The installers are large. A second name for the same file takes no room, where that is possible.
    for (const f of installers.files) await link(join(installers.dir, f), join(fresh, f)).catch(() => copyFile(join(installers.dir, f), join(fresh, f)));
    await writeFile(join(fresh, "README.txt"), readme(name, installers.files).replaceAll("\n", "\r\n"));
    await rm(dir, { recursive: true, force: true });
    await rename(fresh, dir);
  } catch (e) {
    await rm(fresh, { recursive: true, force: true });
    throw e;
  }
  return { dir, files: ["README.txt", ...installers.files, `${name}.vtuber`], missing: KINDS.filter(([, end]) => !installers.files.some((f) => f.endsWith(end))).map(([what]) => what) };
}
