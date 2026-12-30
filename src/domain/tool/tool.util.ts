import { execFile } from "node:child_process";
import {
  mkdtemp,
  readdir,
  readFile,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { promisify } from "node:util";

const run = promisify(execFile);
const SIPS = "/usr/bin/sips"; // the Mac's own image tool
const SIPS_MS = 30_000;
const MAX_SIDE = 1568; // pixels: models shrink bigger ones anyway

// An image a tool gives back, ready to send.
type ToolImage = { mediaType: string; base64: string };

const IMAGE = /\.(?:png|jpe?g|gif|webp|heic|tiff?|bmp)$/i;
function isImage(path: string): boolean {
  return IMAGE.test(path);
}

// An image file as a PNG or JPEG, shrunk when it's big: it's sent again with
// every message after. Null when the Mac can't open it.
async function imageFrom(path: string): Promise<ToolImage | null> {
  const folder = await mkdtemp(join(tmpdir(), "vtx-image-"));
  try {
    let format = "png";
    if (/\.(?:jpe?g|heic)$/i.test(path)) {
      format = "jpeg"; // photos: far smaller
    }
    // A plain name, so nothing in the real one can be taken for an option.
    const from = join(folder, "from");
    const to = join(folder, `to.${format}`);
    await writeFile(from, await readFile(path));
    const options = { timeout: SIPS_MS };
    const asked = ["-g", "pixelWidth", "-g", "pixelHeight", from];
    const { stdout } = await run(SIPS, asked, options);
    const sides = [...stdout.matchAll(/pixel\w+: (\d+)/g)].map(
      ([, side]): number => {
        return Number(side);
      },
    );
    const args = ["-s", "format", format];
    if (Math.max(0, ...sides) > MAX_SIDE) {
      args.push("-Z", String(MAX_SIDE));
    }
    await run(SIPS, [...args, from, "--out", to], options);
    const base64 = (await readFile(to)).toString("base64");
    return { mediaType: `image/${format}`, base64 };
  } catch {
    return null;
  } finally {
    await rm(folder, { recursive: true });
  }
}

// The file a path means. One dragged into the terminal comes with "\ " for
// its spaces, and a Mac screenshot's name has a special space before "PM" that
// models write as a plain one.
type PathInput = { cwd: string; path: string };
async function pathOf({ cwd, path }: PathInput): Promise<string> {
  const plain = resolve(cwd, path);
  for (const each of [plain, resolve(cwd, path.replaceAll(/\\(.)/g, "$1"))]) {
    if (await exists(each)) {
      return each;
    }
    const wanted = plainSpaces(basename(each));
    const names = await namesIn(dirname(each));
    const name = names.find((found): boolean => {
      return plainSpaces(found) === wanted;
    });
    if (name !== undefined) {
      return join(dirname(each), name);
    }
  }
  return plain;
}

function plainSpaces(name: string): string {
  return name.normalize("NFC").replaceAll(/\s/g, " ");
}

async function exists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}

async function namesIn(folder: string): Promise<Array<string>> {
  try {
    return await readdir(folder);
  } catch {
    return [];
  }
}

export { imageFrom, isImage, pathOf, type ToolImage };
