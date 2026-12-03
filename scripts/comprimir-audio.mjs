import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, readdir, rename, stat } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const audioDir = path.join(projectRoot, "audio", "musicafondo");
const originalsDir = path.join(projectRoot, "_originales", "audio", "musicafondo");

// Verificar que ffmpeg esté disponible
try {
  execFileSync("ffmpeg", ["-version"], { stdio: "ignore" });
} catch {
  console.error("ERROR: ffmpeg no está instalado o no está en el PATH.");
  console.error("Instálalo en Windows con: winget install Gyan.FFmpeg");
  process.exit(1);
}

function formatMB(bytes) {
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

await mkdir(originalsDir, { recursive: true });

const entries = await readdir(audioDir, { withFileTypes: true });
const mp3Files = entries
  .filter((e) => e.isFile() && path.extname(e.name).toLowerCase() === ".mp3")
  .map((e) => e.name)
  .sort();

const report = [];
let totalBefore = 0;
let totalAfter = 0;

for (const fileName of mp3Files) {
  const srcPath = path.join(audioDir, fileName);
  const backupPath = path.join(originalsDir, fileName);
  const tmpPath = path.join(audioDir, `${fileName}.tmp.mp3`);

  const beforeStat = await stat(srcPath);

  execFileSync(
    "ffmpeg",
    [
      "-y",
      "-i",
      srcPath,
      "-vn",
      "-codec:a",
      "libmp3lame",
      "-b:a",
      "96k",
      "-ac",
      "2",
      tmpPath,
    ],
    { stdio: "inherit" }
  );

  const afterStat = await stat(tmpPath);

  if (!existsSync(backupPath)) {
    await rename(srcPath, backupPath);
  }
  await rename(tmpPath, srcPath);

  totalBefore += beforeStat.size;
  totalAfter += afterStat.size;

  report.push({
    Archivo: `audio/musicafondo/${fileName}`,
    Antes: formatMB(beforeStat.size),
    Después: formatMB(afterStat.size),
    Ahorro: `${(((beforeStat.size - afterStat.size) / beforeStat.size) * 100).toFixed(1)}%`,
  });
}

if (report.length > 0) {
  report.push({
    Archivo: `TOTAL (${report.length} pistas)`,
    Antes: formatMB(totalBefore),
    Después: formatMB(totalAfter),
    Ahorro: `${(((totalBefore - totalAfter) / totalBefore) * 100).toFixed(1)}%`,
  });
}

console.table(report);
