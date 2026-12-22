import { existsSync } from "node:fs";
import { cp, mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as esbuild from "esbuild";

const projectRoot = path.dirname(fileURLToPath(import.meta.url));
const outputDirectory = path.join(projectRoot, "dist");
const publicDirectories = [
  "audio",
  "css",
  "dict",
  "fonts",
  "image",
  "js",
  "KANA",
  "manga",
];
const publicExtensions = new Set([
  ".css",
  ".html",
  ".ico",
  ".js",
  ".png",
  ".svg",
  ".txt",
  ".webmanifest",
  ".xml",
]);
const ignoredAssetNames = new Set([".ds_store", "desktop.ini", "thumbs.db"]);
const excludedJsMinification = new Set(["jszip.min.js", "panzoom.min.js"]);

async function resolveLocalCssImports(cssFilePath, visited = new Set()) {
  const resolved = path.resolve(cssFilePath);
  if (visited.has(resolved)) return "";
  visited.add(resolved);

  const cssText = await readFile(resolved, "utf8");
  const dir = path.dirname(resolved);
  const importRegex = /^@import\s+(?:url\(\s*(['"]?)([^'")]+)\1\s*\)|(['"])([^'"]+)\3)\s*;\s*$/gm;

  let output = "";
  let lastIndex = 0;
  for (const match of cssText.matchAll(importRegex)) {
    const rawTarget = (match[2] || match[4] || "").trim();
    const isRemote = /^(https?:)?\/\//i.test(rawTarget);
    if (isRemote) {
      continue;
    }
    output += cssText.slice(lastIndex, match.index);
    const importedPath = path.resolve(dir, rawTarget);
    if (existsSync(importedPath)) {
      output += `\n/* ${rawTarget} */\n` + (await resolveLocalCssImports(importedPath, visited));
    } else {
      console.warn(`[build] Aviso: @import CSS no encontrado: ${rawTarget}`);
    }
    lastIndex = match.index + match[0].length;
  }
  output += cssText.slice(lastIndex);
  return output;
}

async function validateCssUrls(cssContent, cssOutputDir) {
  const urlRegex = /url\(\s*(['"]?)([^'")]+)\1\s*\)/gi;
  const checked = new Set();

  for (const match of cssContent.matchAll(urlRegex)) {
    const rawUrl = (match[2] || "").trim();
    if (!rawUrl || /^(data:|https?:|#|\/\/)/i.test(rawUrl)) continue;

    const cleanUrl = rawUrl.split(/[?#]/)[0];
    if (!cleanUrl || checked.has(cleanUrl)) continue;
    checked.add(cleanUrl);

    const targetPath = cleanUrl.startsWith("/")
      ? path.join(outputDirectory, cleanUrl.slice(1))
      : path.resolve(cssOutputDir, cleanUrl);

    if (!existsSync(targetPath)) {
      console.warn(`[build] Aviso: recurso referenciado en CSS no existe en dist/: ${rawUrl}`);
    }
  }
}

async function minifyDistJsFiles(jsDir) {
  for (const entry of await readdir(jsDir, { withFileTypes: true })) {
    const fullPath = path.join(jsDir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name.toLowerCase() === "vendor") continue;
      await minifyDistJsFiles(fullPath);
      continue;
    }
    if (!entry.isFile() || path.extname(entry.name).toLowerCase() !== ".js") continue;
    if (excludedJsMinification.has(entry.name.toLowerCase())) continue;

    const source = await readFile(fullPath, "utf8");
    const result = await esbuild.transform(source, {
      loader: "js",
      minifyWhitespace: true,
      minifySyntax: true,
      minifyIdentifiers: false,
      pure: ["console.log", "console.debug"],
      drop: ["debugger"],
    });
    await writeFile(fullPath, result.code, "utf8");
  }
}

await rm(outputDirectory, { recursive: true, force: true });
await mkdir(outputDirectory, { recursive: true });

for (const entry of await readdir(projectRoot, { withFileTypes: true })) {
  if (entry.isFile() && publicExtensions.has(path.extname(entry.name).toLowerCase())) {
    await cp(path.join(projectRoot, entry.name), path.join(outputDirectory, entry.name));
  }
}

for (const directory of publicDirectories) {
  const sourcePath = path.join(projectRoot, directory);
  if (!existsSync(sourcePath)) {
    console.warn(`[build] Aviso: el directorio "${directory}" no existe y se omitirá.`);
    continue;
  }
  await cp(sourcePath, path.join(outputDirectory, directory), {
    recursive: true,
    filter: (source) => !ignoredAssetNames.has(path.basename(source).toLowerCase()),
  });
}

// 1. Unir y minificar styles.css en dist/css/styles.min.css sin reescribir url()
const distCssDir = path.join(outputDirectory, "css");
await mkdir(distCssDir, { recursive: true });
const combinedCss = await resolveLocalCssImports(path.join(projectRoot, "styles.css"));
const minifiedCss = await esbuild.transform(combinedCss, {
  loader: "css",
  minifyWhitespace: true,
  minifySyntax: true,
});
const distMinCssPath = path.join(distCssDir, "styles.min.css");
await writeFile(distMinCssPath, minifiedCss.code, "utf8");

// 2. Actualizar los HTML de dist/ para apuntar a css/styles.min.css
for (const entry of await readdir(outputDirectory, { withFileTypes: true })) {
  if (entry.isFile() && path.extname(entry.name).toLowerCase() === ".html") {
    const htmlPath = path.join(outputDirectory, entry.name);
    const html = await readFile(htmlPath, "utf8");
    const updatedHtml = html.replace(
      /(<link\b[^>]*\bhref=["'])styles\.css(["'][^>]*>)/gi,
      "$1css/styles.min.css$2"
    );
    if (updatedHtml !== html) {
      await writeFile(htmlPath, updatedHtml, "utf8");
    }
  }
}

// 3. Validar todos los url(...) del CSS unido dentro de dist/
await validateCssUrls(minifiedCss.code, distCssDir);

// 4. Minificar js/*.js de dist/ individualmente sin renombrar identificadores
const distJsDir = path.join(outputDirectory, "js");
if (existsSync(distJsDir)) {
  await minifyDistJsFiles(distJsDir);
}
