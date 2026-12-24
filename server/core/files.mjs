import { createWriteStream } from "node:fs";
import { mkdir, open, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";

const stamp = () => new Date().toISOString().replace(/[-:]/g, "").slice(0, 15);

export function outputDir(value, folder) {
  const dir = value ?? path.join(homedir(), "Downloads", folder);
  return path.resolve(dir.replace(/^~(?=$|[\\/])/, homedir()));
}

// Creates the file exclusively, so an existing file is never overwritten.
async function reserve(dir, name, ext) {
  await mkdir(dir, { recursive: true });
  const base = `${name}-${stamp()}`;
  for (let n = 1; ; n++) {
    const file = path.join(dir, `${base}${n > 1 ? `-${n}` : ""}.${ext}`);
    try { await (await open(file, "wx")).close(); return file; }
    catch (err) { if (err.code !== "EEXIST" || n >= 100) throw err; }
  }
}

export async function save(dir, name, ext, body) {
  const file = await reserve(dir, name, ext);
  try { await pipeline(typeof body === "string" || Buffer.isBuffer(body) ? Readable.from([body]) : Readable.fromWeb(body), createWriteStream(file)); }
  catch (err) { await rm(file, { force: true }); throw err; }
  return file;
}

// Writes several files into one new folder.
export async function saveFolder(dir, name, files) {
  await mkdir(dir, { recursive: true });
  const base = path.join(dir, `${name}-${stamp()}`);
  let folder;
  for (let n = 1; !folder; n++) {
    const candidate = n > 1 ? `${base}-${n}` : base;
    try { await mkdir(candidate); folder = candidate; }
    catch (err) { if (err.code !== "EEXIST" || n >= 100) throw err; }
  }
  for (const [file, body] of Object.entries(files)) await writeFile(path.join(folder, file), body, { flag: "wx" });
  return folder;
}
