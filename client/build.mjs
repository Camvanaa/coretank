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

// Exact 32-char sentinel replaced in place with a deterministic 32-char hash ("ctz-" + 28 hex) so sourcemaps stay aligned.
const ZONES_VERSION_SENTINEL = "__CORETANK_ZONES_VER_000000000__";

const HOST_SHIMS = {
    "shared/src/zoneMap.ts": `
        import { __deps } from "zones-host:core";
        export const zoneMap = __deps ? __deps.zoneMap : undefined;
    `,
    "shared/src/story.ts": `
        import { __deps } from "zones-host:core";
        export const textPlaces = __deps ? __deps.textPlaces : undefined;
    `,
    "shared/src/catalog/pyramidMobs.ts": `
        import { __deps } from "zones-host:core";
        export const PYRAMID_MOVES = __deps ? __deps.PYRAMID_MOVES : undefined;
    `,
    "shared/src/wavyOutline.ts": `
        import { __deps } from "zones-host:core";
        export const hash = __deps ? __deps.hash : undefined;
        export const noise = __deps ? __deps.noise : undefined;
        export const wave = __deps ? __deps.wave : undefined;
    `,
    "client/src/render/groundLooks.ts": `
        import { __deps } from "zones-host:core";
        export const GROUND = __deps ? __deps.GROUND : undefined;
        export const randomAt = __deps ? __deps.randomAt : undefined;
    `,
    "client/src/render/wallLooks.ts": `
        import { __deps } from "zones-host:core";
        export const WALL = __deps ? __deps.WALL : undefined;
        export const LINE_WIDTH = __deps ? __deps.LINE_WIDTH : 15;
        export const towerPaths = __deps ? __deps.towerPaths : undefined;
        export const addTower = __deps ? __deps.addTower : undefined;
        export const paintTowers = __deps ? __deps.paintTowers : undefined;
    `,
    "client/src/render/cellLayer.ts": `
        import { __deps } from "zones-host:core";
        export const CellLayer = __deps ? __deps.CellLayer : undefined;
    `,
    "client/src/render/groundShapes.ts": `
        import { __deps } from "zones-host:core";
        const gs = __deps ? __deps.groundShapes : {};
        export const Region = gs.Region;
        export const Shape = gs.Shape;
        export const addBlade = gs.addBlade;
        export const addCrown = gs.addCrown;
        export const addCurve = gs.addCurve;
        export const addEllipse = gs.addEllipse;
        export const addLine = gs.addLine;
        export const addLobes = gs.addLobes;
        export const addLoop = gs.addLoop;
        export const addPebble = gs.addPebble;
        export const addPolygon = gs.addPolygon;
        export const addSplinter = gs.addSplinter;
        export const addStrip = gs.addStrip;
        export const circle = gs.circle;
        export const contour = gs.contour;
        export const facets = gs.facets;
        export const honeycomb = gs.honeycomb;
        export const inset = gs.inset;
        export const paintFacets = gs.paintFacets;
        export const scatter = gs.scatter;
    `,
    "client/src/render/mobParts.ts": `
        import { __deps } from "zones-host:core";
        const mp = __deps ? __deps.mobParts : null;
        const noop = () => {};
        const noopBuild = () => noop;
        export const part = mp ? mp.part : () => ({ color: 0, path: null, outline: "none", width: 1, isLine: false });
        export const shape = mp ? mp.shape : noopBuild;
        export const box = mp ? mp.box : noopBuild;
        export const discs = mp ? mp.discs : noopBuild;
        export const both = mp ? mp.both : noopBuild;
    `,
};

const FORBIDDEN_IN_ZONES = [
    /^shared\/src\//,
    /^client\/src\/i18n\//,
    /^client\/src\/ui\/arena\/settings\.ts$/,
    /^client\/src\/account\.ts$/,
    /^client\/src\/render\/shortcutMemory\.ts$/,
    /^client\/src\/hud\/storyState\.ts$/,
    /^client\/src\/render\/zonesPack\.ts$/,
    /^client\/src\/render\/landmarks\.ts$/,
    /^client\/src\/render\/shortcutCover\.ts$/,
    /^client\/src\/render\/storyObjects\.ts$/,
    /^client\/src\/render\/spiralGround\.ts$/,
    /^client\/src\/render\/zoneMobs\.ts$/,
    /^client\/src\/render\/mobBodies\.ts$/,
    /^client\/src\/render\/mobRounds\.ts$/,
    /^client\/src\/render\/mobPicture\.ts$/,
];

function resolveRepoRelative(specifier, resolveDir) {
    if (!specifier.startsWith(".")) return null;
    const base = path.resolve(resolveDir, specifier);
    for (const candidate of [base, `${base}.ts`, path.join(base, "index.ts")]) {
        if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
            return path.relative(root, candidate).split(path.sep).join("/");
        }
    }
    return null;
}

const zonesHostPlugin = {
    name: "coretank-zones-host",
    setup(build) {
        build.onResolve({ filter: /^zones-host:core$/ }, () => ({
            path: "zones-host:core",
            namespace: "zones-host",
        }));
        build.onResolve({ filter: /^\./ }, (args) => {
            if (!args.resolveDir) return null;
            const rel = resolveRepoRelative(args.path, args.resolveDir);
            if (!rel) return null;
            if (Object.hasOwn(HOST_SHIMS, rel)) {
                return { path: rel, namespace: "zones-host" };
            }
            if (FORBIDDEN_IN_ZONES.some((re) => re.test(rel))) {
                return {
                    errors: [{ text: `zones bundle must not duplicate shared/stateful module: ${rel}` }],
                };
            }
            return null;
        });
        build.onLoad({ filter: /.*/, namespace: "zones-host" }, (args) => {
            if (args.path === "zones-host:core") {
                return {
                    contents: `const __h = globalThis.__CORETANK_ZONES__; export const __deps = __h && __h.version === __CORETANK_ZONES_VERSION__ ? __h.deps : null;`,
                    loader: "js",
                };
            }
            return { contents: HOST_SHIMS[args.path], loader: "js" };
        });
    },
};

// The manifest is the complete allowlist for release staging and build parity.
const files = [];
function write(name, data, compress = false) {
    files.push(name);
    fs.writeFileSync(path.join(outDir, name), data);
    if (compress) {
        write(name + ".gz", gzipSync(data, { level: 9 }));
        write(name + ".br", brotliCompressSync(data, { params: { [constants.BROTLI_PARAM_QUALITY]: 9 } }));
    }
    return name;
}
function asset(name, data, compress = false) {
    const hash = createHash("sha256").update(data).digest("hex").slice(0, 16);
    return write(name.replace(".", `.${hash}.`), data, compress);
}

// 1. Build lazy-loaded zone visuals bundle (`zones.<hash>.js`) first so `app` knows its URL & version.
const zonesBuild = await esbuild.build({
    entryPoints: [path.join(here, "src", "zonesEntry.ts")],
    outfile: path.join(outDir, "zones.js"),
    tsconfig: path.join(here, "tsconfig.json"),
    bundle: true,
    write: false,
    platform: "browser",
    target: ["es2020"],
    format: "iife",
    minify: true,
    sourcemap: true,
    define: {
        __CORETANK_ZONES_VERSION__: JSON.stringify(ZONES_VERSION_SENTINEL),
    },
    plugins: [zonesHostPlugin],
    logLevel: "warning",
});
const rawZonesJs = zonesBuild.outputFiles.find((f) => f.path.endsWith("zones.js"))?.text;
const rawZonesMap = zonesBuild.outputFiles.find((f) => f.path.endsWith("zones.js.map"))?.text;
if (!rawZonesJs || !rawZonesMap || !rawZonesJs.includes(ZONES_VERSION_SENTINEL)) {
    throw new Error("Failed to build zones bundle with version sentinel");
}
const zonesVersion = "ctz-" + createHash("sha256").update(rawZonesJs).digest("hex").slice(0, 28);
if (zonesVersion.length !== ZONES_VERSION_SENTINEL.length) {
    throw new Error("zones version length mismatch");
}
const finalZonesJs = rawZonesJs.replaceAll(ZONES_VERSION_SENTINEL, zonesVersion);
fs.writeFileSync(path.join(outDir, "zones.js"), finalZonesJs);
fs.writeFileSync(path.join(outDir, "zones.js.map"), rawZonesMap);
const zonesScript = asset("zones.js", Buffer.from(finalZonesJs, "utf8"), true);

// 2. Build main application bundle (`app.<hash>.js`) wired to the exact zones bundle URL & version.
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
    define: {
        __CORETANK_ZONES_URL__: JSON.stringify(`./${zonesScript}`),
        __CORETANK_ZONES_VERSION__: JSON.stringify(zonesVersion),
    },
    logLevel: "warning",
});

const script = asset("app.js", fs.readFileSync(path.join(outDir, "app.js")), true);
const font = asset("ubuntu-700-latin.woff2", fs.readFileSync(path.join(vendorDir, "ubuntu-700-latin.woff2")));
const icon = asset("icon.png", fs.readFileSync(path.join(vendorDir, "icon.png")));
const css = asset("fonts.css", fs.readFileSync(path.join(vendorDir, "fonts.css"), "utf8").replace("ubuntu-700-latin.woff2", font), true);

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
    .replace('<script src="./app.js"></script>', `<script src="./${script}" data-zones="./${zonesScript}"></script>`)
    .replace("/icon.png", `/${icon}`)
    .replace("/fonts.css", `/${css}`)
    .replace("/* shared controls.css */", controlsStyle)
    .replace("<!-- source link -->", () => sourceLink)
    .replace("</head>", `<style>${sourceStyle}</style><style>${arenaStyle}</style></head>`);

if (!rootHtml.includes("#arena-hud")) {
    throw new Error("Built client page is missing the interface style (#arena-hud)");
}
if (!rootHtml.includes(`./${script}`) || !rootHtml.includes(`./${zonesScript}`)) {
    throw new Error("Built client page is missing hashed app/zones script references");
}
write("index.html", rootHtml, true);

// Verify zero external CDN, WASM, or eval references in output bundles
const bundleText =
    fs.readFileSync(path.join(outDir, "index.html"), "utf8") +
    "\n" +
    fs.readFileSync(path.join(outDir, "app.js"), "utf8") +
    "\n" +
    finalZonesJs +
    "\n" +
    fs.readFileSync(path.join(outDir, css), "utf8");

const forbidden = [
    /static\.diep\.io/i,
    /cdn\.jsdelivr\.net/i,
    /fonts\.googleapis\.com/i,
    /raw\.githubusercontent\.com/i,
    /WebAssembly\./,
    /\.wasm\b/i,
    /\beval\s*\(/,
];
for (const re of forbidden) {
    if (re.test(bundleText)) {
        throw new Error(`Forbidden external/WASM/eval reference matched ${re} in built client!`);
    }
}

fs.writeFileSync(path.join(outDir, "assets.txt"), files.join("\n") + "\n");
const appSizes = ["", ".gz", ".br"].map((ext) => fs.statSync(path.join(outDir, script + ext)).size);
const zonesSizes = ["", ".gz", ".br"].map((ext) => fs.statSync(path.join(outDir, zonesScript + ext)).size);
console.log(
    `Built CoreTank client -> ${outDir}/${script} (raw/gzip/br ${appSizes.join("/")} bytes) + ${zonesScript} (raw/gzip/br ${zonesSizes.join("/")} bytes), 0 WASM, 0 external CDNs`
);
