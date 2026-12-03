import { existsSync } from "node:fs";
import { mkdir, readdir, rename, stat } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const imageRoot = path.join(projectRoot, "image");
const originalsRoot = path.join(projectRoot, "_originales", "image");

const MIN_SIZE_BYTES = 150 * 1024;
const WEBP_QUALITY = 80;
const SUPPORTED_EXTS = new Set([".png", ".jpg", ".jpeg"]);

// Portadas de libros/manga pendientes de revisión/retiro: se dejan intactas
const EXCLUDED_PATTERNS = [
  /^Kanken/i,
  /^kanjimaster/i,
  /^genki/i,
  /^GIONGO/i,
  /^yotsubato/i,
  /^Sousou no Frieren/i,
  /^Flying Witch/i,
  /^また、同じ夢を見ていた/,
  /^Vervideo/i,
  /^milersan-novela1/i,
];

// Límites de ancho (2x del tamaño real en CSS para logos/íconos; 1600 px máx para fondos/plantillas)
const MAX_WIDTH_BY_BASENAME = {
  "logonnt.png": 112,
  "anki-icon.png": 44,
  "n2.png": 600,
};
const DEFAULT_MAX_WIDTH = 1600;

function isExcluded(fileName) {
  return EXCLUDED_PATTERNS.some((re) => re.test(fileName));
}

async function collectImages(dir) {
  const results = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...(await collectImages(fullPath)));
    } else if (entry.isFile()) {
      const ext = path.extname(entry.name).toLowerCase();
      if (SUPPORTED_EXTS.has(ext)) {
        results.push(fullPath);
      }
    }
  }
  return results;
}

function formatKB(bytes) {
  return `${(bytes / 1024).toFixed(1)} KB`;
}

const files = await collectImages(imageRoot);
const report = [];

for (const filePath of files) {
  const fileName = path.basename(filePath);
  if (isExcluded(fileName)) continue;

  const info = await stat(filePath);
  if (info.size <= MIN_SIZE_BYTES) continue;

  const relPath = path.relative(imageRoot, filePath);
  const parsed = path.parse(filePath);
  const webpPath = path.join(parsed.dir, `${parsed.name}.webp`);
  const backupPath = path.join(originalsRoot, relPath);
  const maxWidth = MAX_WIDTH_BY_BASENAME[fileName] || DEFAULT_MAX_WIDTH;

  const image = sharp(filePath);
  const metadata = await image.metadata();

  let pipeline = image;
  if (metadata.width && metadata.width > maxWidth) {
    pipeline = pipeline.resize({ width: maxWidth, withoutEnlargement: true });
  }

  await pipeline.webp({ quality: WEBP_QUALITY }).toFile(webpPath);
  const webpInfo = await stat(webpPath);

  await mkdir(path.dirname(backupPath), { recursive: true });
  if (!existsSync(backupPath)) {
    await rename(filePath, backupPath);
  }

  report.push({
    Archivo: `image/${relPath.replace(/\\/g, "/")}`,
    "Antes": formatKB(info.size),
    "Después (WebP)": formatKB(webpInfo.size),
    "Ahorro": `${(((info.size - webpInfo.size) / info.size) * 100).toFixed(1)}%`,
  });
}

console.table(report);
