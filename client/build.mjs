import * as esbuild from "esbuild";
import * as fs from "fs";
import * as path from "path";
import { fileURLToPath } from "url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const outDir = path.join(here, "out");
const vendorDir = path.join(root, "deploy", "vendor");

fs.mkdirSync(outDir, { recursive: true });

await esbuild.build({
    entryPoints: [path.join(here, "src", "main.ts")],
    outfile: path.join(outDir, "app.js"),
    tsconfig: path.join(here, "tsconfig.json"),
    bundle: true,
    platform: "browser",
    target: ["es2020"],
    format: "iife",
    loader: { ".svg": "text" },
    minify: true,
    sourcemap: true,
    logLevel: "warning",
});

// Copy HTML + self-hosted font & icon assets (no external CDNs, no WASM)
const controlsStyle = fs.readFileSync(path.join(here, "public", "controls.css"), "utf8");
const sourceStyle = fs.readFileSync(path.join(here, "public", "source-link.css"), "utf8");
const arenaStyle = ["arena.css", "home.css", "panels.css"].map((name) => fs.readFileSync(path.join(here, "public", name), "utf8")).join("\n");
// AGPL-3.0 section 13: the Source link must lead to the source of the version being served. Releases set
// CORETANK_SOURCE_URL to the public tag they were built from; a modified build should point it at its own source.
const sourceUrl = process.env.CORETANK_SOURCE_URL || "https://github.com/Camvanaa/coretank";
if (!/^https:\/\/[^\s"'<>]+$/.test(sourceUrl)) {
    throw new Error(`CORETANK_SOURCE_URL must be an https URL without quotes or spaces, got: ${sourceUrl}`);
}
const sourceLink = `<a id="source-link" class="source-link" href="${sourceUrl}" target="_blank" rel="noopener" title="CoreTank source code (AGPL-3.0)">Source</a>`;

const rootHtml = fs
    .readFileSync(path.join(here, "public", "index.html"), "utf8")
    .replace("/* shared controls.css */", controlsStyle)
    .replace("<!-- source link -->", () => sourceLink)
    .replace("</head>", `<style>${sourceStyle}</style><style>${arenaStyle}</style></head>`);

if (!rootHtml.includes("#arena-hud")) {
    throw new Error("Built client page is missing the interface style (#arena-hud)");
}
fs.writeFileSync(path.join(outDir, "index.html"), rootHtml);

for (const asset of ["fonts.css", "ubuntu-700-latin.woff2", "icon.png"]) {
    const src = path.join(vendorDir, asset);
    if (!fs.existsSync(src)) {
        throw new Error(`Missing required vendor asset: ${src}`);
    }
    fs.copyFileSync(src, path.join(outDir, asset));
}

// Verify zero external CDN or WASM references in output bundle
const bundleText =
    fs.readFileSync(path.join(outDir, "index.html"), "utf8") +
    "\n" +
    fs.readFileSync(path.join(outDir, "app.js"), "utf8") +
    "\n" +
    fs.readFileSync(path.join(outDir, "fonts.css"), "utf8");

const forbidden = [
    /static\.diep\.io/i,
    /cdn\.jsdelivr\.net/i,
    /fonts\.googleapis\.com/i,
    /raw\.githubusercontent\.com/i,
    /WebAssembly\./,
    /\.wasm\b/i,
];
for (const re of forbidden) {
    if (re.test(bundleText)) {
        throw new Error(`Forbidden external/WASM reference matched ${re} in built client!`);
    }
}

const stats = fs.statSync(path.join(outDir, "app.js"));
console.log(`Built CoreTank client -> ${outDir}/app.js (${(stats.size / 1024).toFixed(1)} KB, 0 WASM, 0 external CDNs)`);
