import * as esbuild from "esbuild";
import * as fs from "fs";
import * as path from "path";
import { fileURLToPath } from "url";
import { createHash } from "node:crypto";
import { brotliCompressSync, constants, gzipSync } from "node:zlib";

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

// The manifest is the complete allowlist for release staging and build parity.
const files = [];
function write(name, data, compress = false) {
    files.push(name);
    fs.writeFileSync(path.join(outDir, name), data);
    if (compress) {
        write(name + '.gz', gzipSync(data, { level: 9 }));
        write(name + '.br', brotliCompressSync(data, { params: { [constants.BROTLI_PARAM_QUALITY]: 9 } }));
    }
    return name;
}
function asset(name, data, compress = false) {
    const hash = createHash('sha256').update(data).digest('hex').slice(0, 16);
    return write(name.replace('.', `.${hash}.`), data, compress);
}
const script = asset('app.js', fs.readFileSync(path.join(outDir, 'app.js')), true);
const font = asset('ubuntu-700-latin.woff2', fs.readFileSync(path.join(vendorDir, 'ubuntu-700-latin.woff2')));
const icon = asset('icon.png', fs.readFileSync(path.join(vendorDir, 'icon.png')));
const css = asset('fonts.css', fs.readFileSync(path.join(vendorDir, 'fonts.css'), 'utf8').replace('ubuntu-700-latin.woff2', font), true);

// Copy HTML + self-hosted font & icon assets (no external CDNs, no WASM)
const controlsStyle = fs.readFileSync(path.join(here, "public", "controls.css"), "utf8");
const sourceStyle = fs.readFileSync(path.join(here, "public", "source-link.css"), "utf8");
const arenaStyle = ["arena.css", "home.css", "panels.css", "spiral.css", "elements.css", "fullLayout.css"].map((name) => fs.readFileSync(path.join(here, "public", name), "utf8")).join("\n");
// AGPL-3.0 section 13: the Source link must lead to the source of the version being served. Releases set
// CORETANK_SOURCE_URL to the public tag they were built from; a modified build should point it at its own source.
const sourceUrl = process.env.CORETANK_SOURCE_URL || "https://github.com/Camvanaa/coretank";
if (!/^https:\/\/[^\s"'<>]+$/.test(sourceUrl)) {
    throw new Error(`CORETANK_SOURCE_URL must be an https URL without quotes or spaces, got: ${sourceUrl}`);
}
const sourceLink = `<a id="source-link" class="source-link" href="${sourceUrl}" target="_blank" rel="noopener" title="CoreTank source code (AGPL-3.0)">Source</a>`;

const rootHtml = fs
    .readFileSync(path.join(here, "public", "index.html"), "utf8")
    .replace('./app.js', `./${script}`)
    .replace('/icon.png', `/${icon}`)
    .replace('/fonts.css', `/${css}`)
    .replace("/* shared controls.css */", controlsStyle)
    .replace("<!-- source link -->", () => sourceLink)
    .replace("</head>", `<style>${sourceStyle}</style><style>${arenaStyle}</style></head>`);

if (!rootHtml.includes("#arena-hud")) {
    throw new Error("Built client page is missing the interface style (#arena-hud)");
}
write('index.html', rootHtml, true);

// Verify zero external CDN or WASM references in output bundle
const bundleText =
    fs.readFileSync(path.join(outDir, "index.html"), "utf8") +
    "\n" +
    fs.readFileSync(path.join(outDir, "app.js"), "utf8") +
    "\n" +
    fs.readFileSync(path.join(outDir, css), "utf8");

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

fs.writeFileSync(path.join(outDir, 'assets.txt'), files.join('\n') + '\n');
const sizes = ['', '.gz', '.br'].map(ext => fs.statSync(path.join(outDir, script + ext)).size);
console.log(`Built CoreTank client -> ${outDir}/${script} (raw/gzip/br ${sizes.join('/')} bytes, 0 WASM, 0 external CDNs)`);
