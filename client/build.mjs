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

// Exact 32-char sentinels replaced in place with deterministic 32-char hashes so sourcemaps stay aligned.
const ZONES_VERSION_SENTINEL = "__CORETANK_ZONES_VER_000000000__";
const SANDBOX_VERSION_SENTINEL = "__CORETANK_SANDBOX_VER_0000000__";
// Compressed JS bundle budget (owner decision 2026-12-30; mirrored in deploy/healthcheck.mjs & docs/plan/43-ui-style.md).
const MAX_COMPRESSED_SCRIPT_BYTES = 1_000_000;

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
    "shared/src/catalog/expedition.ts": `
        import { __deps } from "zones-host:core";
        export const EXPEDITION = __deps ? __deps.EXPEDITION : undefined;
        export const mobAuraRadius = __deps ? __deps.mobAuraRadius : undefined;
        export const mobRadius = __deps ? __deps.mobRadius : undefined;
        export const mobReach = __deps ? __deps.mobReach : undefined;
    `,
    "shared/src/raceTrack.ts": `
        import { __deps } from "zones-host:core";
        export const raceLane = __deps ? __deps.raceLane : undefined;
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
    "client/src/render/mobBodies.ts": `
        import { __deps } from "zones-host:core";
        export const drawMobBody = __deps ? __deps.drawMobBody : undefined;
        export const mobBody = __deps ? __deps.mobBody : undefined;
    `,
    "client/src/render/pitGear.ts": `
        import { __deps } from "zones-host:core";
        export const PIT_SHOTS = __deps ? __deps.PIT_SHOTS : undefined;
    `,
    "client/src/render/mobRounds.ts": `
        import { __deps } from "zones-host:core";
        export const ROCKETS = __deps ? __deps.ROCKETS : {};
        export const ROUNDS = __deps ? __deps.ROUNDS : {};
        export const driftMine = __deps ? __deps.driftMine : undefined;
        export const megaTrap = __deps ? __deps.megaTrap : undefined;
    `,
    "client/src/render/zoneMobs.ts": `
        import { __deps } from "zones-host:core";
        export const zoneMobRound = __deps ? __deps.zoneMobRound : undefined;
    `,
};

const SANDBOX_HOST_SHIMS = {
    "shared/src/index.ts": `
        import { __deps } from "sandbox-host:core";
        export const CORES = __deps ? __deps.CORES : [];
        export const CORE_BY_ID = __deps ? __deps.CORE_BY_ID : undefined;
        export const DEFAULT_TANK_LEVEL = __deps ? __deps.DEFAULT_TANK_LEVEL : 45;
        export const MAX_MOUNTED_WEAPONS = __deps ? __deps.MAX_MOUNTED_WEAPONS : 10;
        export const RARITIES = __deps ? __deps.RARITIES : undefined;
        export const WEAPONS = __deps ? __deps.WEAPONS : undefined;
        export const WEAPON_BY_ID = __deps ? __deps.WEAPON_BY_ID : undefined;
        export const SANDBOX_DUMMY_DEFENSE_MAX = __deps ? __deps.SANDBOX_DUMMY_DEFENSE_MAX : 400;
        export const SANDBOX_DUMMY_DEFENSE_MIN = __deps ? __deps.SANDBOX_DUMMY_DEFENSE_MIN : 0;
        export const angularDistanceDeg = __deps ? __deps.angularDistanceDeg : undefined;
        export const atRarity = __deps ? __deps.atRarity : undefined;
        export const buyTalent = __deps ? __deps.buyTalent : undefined;
        export const computeTankStats = __deps ? __deps.computeTankStats : undefined;
        export const computeWeaponStats = __deps ? __deps.computeWeaponStats : undefined;
        export const elementalPierceAt = __deps ? __deps.elementalPierceAt : undefined;
        export const expedition = __deps ? __deps.expedition : undefined;
        export const firePoints = __deps ? __deps.firePoints : undefined;
        export const fullHits = __deps ? __deps.fullHits : undefined;
        export const functionPlaces = __deps ? __deps.functionPlaces : undefined;
        export const highestBarrel = __deps ? __deps.highestBarrel : undefined;
        export const isFunctionPiece = __deps ? __deps.isFunctionPiece : undefined;
        export const loadoutFP = __deps ? __deps.loadoutFP : undefined;
        export const loadoutRecoil = __deps ? __deps.loadoutRecoil : undefined;
        export const normalizeSignedAngleDeg = __deps ? __deps.normalizeSignedAngleDeg : undefined;
        export const normalizeUnsignedAngleDeg = __deps ? __deps.normalizeUnsignedAngleDeg : undefined;
        export const talentEffects = __deps ? __deps.talentEffects : undefined;
        export const talentPointsAtLevel = __deps ? __deps.talentPointsAtLevel : undefined;
        export const tankModel = __deps ? __deps.tankModel : undefined;
        export const validateLoadout = __deps ? __deps.validateLoadout : undefined;
        export const weaponRarityFP = __deps ? __deps.weaponRarityFP : undefined;
    `,
    "shared/src/catalog/affinities.ts": `
        import { __deps } from "sandbox-host:core";
        export const elementResistanceMultiplier = __deps ? __deps.elementResistanceMultiplier : undefined;
        export const mobBaseElementResistance = __deps ? __deps.mobBaseElementResistance : undefined;
    `,
    "shared/src/catalog/expedition.ts": `
        import { __deps } from "sandbox-host:core";
        export const EXPEDITION = __deps ? __deps.EXPEDITION : undefined;
        export const mobDefensePoints = __deps ? __deps.mobDefensePoints : undefined;
        export const mobHardness = __deps ? __deps.mobHardness : undefined;
        export const mobRadius = __deps ? __deps.mobRadius : undefined;
    `,
    "shared/src/catalog/released.ts": `
        import { __deps } from "sandbox-host:core";
        export const RELEASED = __deps ? __deps.RELEASED : {};
    `,
    "shared/src/catalog/tuning.ts": `
        import { __deps } from "sandbox-host:core";
        export const TUNE_FACTOR = __deps ? __deps.TUNE_FACTOR : { min: 0.25, max: 4 };
        export const shownValue = __deps ? __deps.shownValue : undefined;
        export const tuneField = __deps ? __deps.tuneField : undefined;
        export const tuneFields = __deps ? __deps.tuneFields : undefined;
        export const tuned = __deps ? __deps.tuned : undefined;
    `,
    "shared/src/catalog/weapons.ts": `
        import { __deps } from "sandbox-host:core";
        export const writtenWeapon = __deps ? __deps.writtenWeapon : undefined;
    `,
    "client/src/i18n/index.ts": `
        import { __deps } from "sandbox-host:core";
        export const formatCombat = __deps ? __deps.formatCombat : undefined;
        export const getCatalogLocale = __deps ? __deps.getCatalogLocale : undefined;
        export const localizeText = __deps ? __deps.localizeText : undefined;
        export const t = __deps ? __deps.t : undefined;
    `,
    "client/src/elements/catalog.ts": `
        import { __deps } from "sandbox-host:core";
        export const mobExclusiveElement = __deps ? __deps.mobExclusiveElement : undefined;
        export const safeWeaponAffinity = __deps ? __deps.safeWeaponAffinity : undefined;
        export const summarizeLoadoutElements = __deps ? __deps.summarizeLoadoutElements : undefined;
    `,
    "client/src/elements/icons.ts": `
        import { __deps } from "sandbox-host:core";
        export const elementFill = __deps ? __deps.elementFill : undefined;
    `,
    "client/src/elements/text.ts": `
        import { __deps } from "sandbox-host:core";
        export const elementName = __deps ? __deps.elementName : undefined;
    `,
    "client/src/elements/ui.ts": `
        import { __deps } from "sandbox-host:core";
        export const createElementFilterBar = __deps ? __deps.createElementFilterBar : undefined;
        export const createReactionChip = __deps ? __deps.createReactionChip : undefined;
        export const matchesElementFilter = __deps ? __deps.matchesElementFilter : undefined;
    `,
    "client/src/protocol/constants.ts": `
        import { __deps } from "sandbox-host:core";
        export const ColorId = { Tank: __deps ? __deps.tankColorId : 3 };
    `,
    "client/src/ui/arena/dom.ts": `
        import { __deps } from "sandbox-host:core";
        export const closeButton = __deps ? __deps.closeButton : undefined;
        export const el = __deps ? __deps.el : undefined;
        export const noFocus = __deps ? __deps.noFocus : undefined;
        export const setText = __deps ? __deps.setText : undefined;
        export const shade = __deps ? __deps.shade : undefined;
        export const toggleClass = __deps ? __deps.toggleClass : undefined;
    `,
    "client/src/ui/arena/tankCanvas.ts": `
        import { __deps } from "sandbox-host:core";
        export const TankCanvas = __deps ? __deps.TankCanvas : undefined;
    `,
    "client/src/ui/overlay.ts": `
        import { __deps } from "sandbox-host:core";
        export const isModalOpen = __deps ? __deps.isModalOpen : undefined;
    `,
    "client/src/ui/arena/clipboard.ts": `
        import { __deps } from "sandbox-host:core";
        export const copyTextWithFallback = __deps ? __deps.copyTextWithFallback : undefined;
    `,
    "client/src/ui/components/barrelCell.ts": `
        import { __deps } from "sandbox-host:core";
        export const createBarrelCell = __deps ? __deps.createBarrelCell : undefined;
        export const rarityTextColor = __deps ? __deps.rarityTextColor : undefined;
    `,
    "client/src/ui/components/confirmDialog.ts": `
        import { __deps } from "sandbox-host:core";
        export const confirmDialog = __deps ? __deps.confirmDialog : undefined;
    `,
    "client/src/ui/components/weaponSummary.ts": `
        import { __deps } from "sandbox-host:core";
        export const weaponStatsForDef = __deps ? __deps.weaponStatsForDef : undefined;
    `,
    "client/src/ui/components/xpBar.ts": `
        import { __deps } from "sandbox-host:core";
        export const formatGroupedInt = __deps ? __deps.formatGroupedInt : undefined;
    `,
    "client/src/hangar/editorModel.ts": `
        import { __deps } from "sandbox-host:core";
        export const clampAimToMount = __deps ? __deps.clampAimToMount : undefined;
    `,
    "client/src/hangar/store.ts": `
        import { __deps } from "sandbox-host:core";
        export const loadoutToPreviewBuild = __deps ? __deps.loadoutToPreviewBuild : undefined;
    `,
};

const FORBIDDEN_IN_SANDBOX = [
    /^shared\/src\//,
    /^client\/src\/i18n\/(?!zh-CN\.ts$)/,
    /^client\/src\/account\.ts$/,
    /^client\/src\/net\//,
    /^client\/src\/protocol\//,
    /^client\/src\/hangar\/(?!recommender)/,
    /^client\/src\/ui\/arena\/settings\.ts$/,
    /^client\/src\/hud\/sandboxPack\.ts$/,
    /^client\/src\/render\//,
];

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

const sandboxHostPlugin = {
    name: "coretank-sandbox-host",
    setup(build) {
        build.onResolve({ filter: /^sandbox-host:core$/ }, () => ({
            path: "sandbox-host:core",
            namespace: "sandbox-host",
        }));
        build.onResolve({ filter: /^\./ }, (args) => {
            if (!args.resolveDir) return null;
            const rel = resolveRepoRelative(args.path, args.resolveDir);
            if (!rel) return null;
            if (Object.hasOwn(SANDBOX_HOST_SHIMS, rel)) {
                return { path: rel, namespace: "sandbox-host" };
            }
            if (FORBIDDEN_IN_SANDBOX.some((re) => re.test(rel))) {
                return {
                    errors: [{ text: `sandbox bundle must not duplicate shared/stateful module: ${rel}` }],
                };
            }
            return null;
        });
        build.onLoad({ filter: /.*/, namespace: "sandbox-host" }, (args) => {
            if (args.path === "sandbox-host:core") {
                return {
                    contents: `const __h = globalThis.__CORETANK_SANDBOX__; export const __deps = __h && __h.version === __CORETANK_SANDBOX_VERSION__ ? __h.deps : null;`,
                    loader: "js",
                };
            }
            return { contents: SANDBOX_HOST_SHIMS[args.path], loader: "js" };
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

// 2. Build lazy-loaded Sandbox UI bundle (`sandbox.<hash>.js`) so first paint never parses Sandbox panels.
const sandboxBuild = await esbuild.build({
    entryPoints: [path.join(here, "src", "sandboxEntry.ts")],
    outfile: path.join(outDir, "sandbox.js"),
    tsconfig: path.join(here, "tsconfig.json"),
    bundle: true,
    write: false,
    platform: "browser",
    target: ["es2020"],
    format: "iife",
    minify: true,
    sourcemap: true,
    define: {
        __CORETANK_SANDBOX_VERSION__: JSON.stringify(SANDBOX_VERSION_SENTINEL),
    },
    plugins: [sandboxHostPlugin],
    logLevel: "warning",
});
const rawSandboxJs = sandboxBuild.outputFiles.find((f) => f.path.endsWith("sandbox.js"))?.text;
const rawSandboxMap = sandboxBuild.outputFiles.find((f) => f.path.endsWith("sandbox.js.map"))?.text;
if (!rawSandboxJs || !rawSandboxMap || !rawSandboxJs.includes(SANDBOX_VERSION_SENTINEL)) {
    throw new Error("Failed to build sandbox bundle with version sentinel");
}
const sandboxVersion = "cts-" + createHash("sha256").update(rawSandboxJs).digest("hex").slice(0, 28);
if (sandboxVersion.length !== SANDBOX_VERSION_SENTINEL.length) {
    throw new Error("sandbox version length mismatch");
}
const finalSandboxJs = rawSandboxJs.replaceAll(SANDBOX_VERSION_SENTINEL, sandboxVersion);
fs.writeFileSync(path.join(outDir, "sandbox.js"), finalSandboxJs);
fs.writeFileSync(path.join(outDir, "sandbox.js.map"), rawSandboxMap);
const sandboxScript = asset("sandbox.js", Buffer.from(finalSandboxJs, "utf8"), true);

const appHostPlugin = {
    name: "coretank-app-lazy-zh",
    setup(build) {
        build.onResolve({ filter: /^\./ }, (args) => {
            if (!args.resolveDir) return null;
            const rel = resolveRepoRelative(args.path, args.resolveDir);
            if (rel === "client/src/i18n/zh-CN.ts") {
                return { path: rel, namespace: "app-lazy-zh" };
            }
            return null;
        });
        build.onLoad({ filter: /.*/, namespace: "app-lazy-zh" }, () => ({
            contents: `export const zhCN = {};`,
            loader: "js",
        }));
    },
};

// 3. Build main application bundle (`app.<hash>.js`) wired to the exact lazy bundle URLs & versions.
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
        __CORETANK_SANDBOX_URL__: JSON.stringify(`./${sandboxScript}`),
        __CORETANK_SANDBOX_VERSION__: JSON.stringify(sandboxVersion),
    },
    plugins: [appHostPlugin],
    logLevel: "warning",
});

const assetPrefix = process.env.CORETANK_RELATIVE_ASSETS === "1" ? "./" : "/";
const script = asset("app.js", fs.readFileSync(path.join(outDir, "app.js")), true);
const font = asset("ubuntu-700-latin.woff2", fs.readFileSync(path.join(vendorDir, "ubuntu-700-latin.woff2")));
const icon = asset("icon.svg", fs.readFileSync(path.join(vendorDir, "icon.svg")));
const css = asset("fonts.css", fs.readFileSync(path.join(vendorDir, "fonts.css"), "utf8").replace("/ubuntu-700-latin.woff2", `${assetPrefix}${font}`), true);

// Copy HTML + self-hosted font & icon assets (no external CDNs, no WASM)
const controlsStyle = fs.readFileSync(path.join(here, "public", "controls.css"), "utf8");
const sourceStyle = fs.readFileSync(path.join(here, "public", "source-link.css"), "utf8");
const arenaStyle = ["arena.css", "home.css", "panels.css", "spiral.css", "elements.css"].map((name) => fs.readFileSync(path.join(here, "public", name), "utf8")).join("\n");
// AGPL-3.0 section 13: the Source link must lead to the source of the version being served. Releases set
// CORETANK_SOURCE_URL to the public tag they were built from; a modified build should point it at its own source.
const sourceUrl = process.env.CORETANK_SOURCE_URL || "https://github.com/Camvanaa/coretank";
if (!/^https:\/\/[^\s"'<>]+$/.test(sourceUrl)) {
    throw new Error(`CORETANK_SOURCE_URL must be an https URL without quotes or spaces, got: ${sourceUrl}`);
}
const sourceLink = `<a id="source-link" class="source-link" href="${sourceUrl}" target="_blank" rel="noopener" title="CoreTank source code (AGPL-3.0)">Source</a>`;

const rootHtml = fs
    .readFileSync(path.join(here, "public", "index.html"), "utf8")
    .replace('<script src="./app.js"></script>', `<script src="./${script}" data-zones="./${zonesScript}" data-sandbox="./${sandboxScript}"></script>`)
    .replace("/icon.svg", `${assetPrefix}${icon}`)
    .replace("/fonts.css", `${assetPrefix}${css}`)
    .replace("/* shared controls.css */", controlsStyle)
    .replace("<!-- source link -->", () => sourceLink)
    .replace("</head>", `<style>${sourceStyle}</style><style>${arenaStyle}</style></head>`);

if (!rootHtml.includes("#arena-hud")) {
    throw new Error("Built client page is missing the interface style (#arena-hud)");
}
if (!rootHtml.includes(`./${script}`) || !rootHtml.includes(`./${zonesScript}`) || !rootHtml.includes(`./${sandboxScript}`)) {
    throw new Error("Built client page is missing hashed app/zones/sandbox script references");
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
    finalSandboxJs +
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
const sandboxSizes = ["", ".gz", ".br"].map((ext) => fs.statSync(path.join(outDir, sandboxScript + ext)).size);
for (const [bundleName, sizes] of [[script, appSizes], [zonesScript, zonesSizes], [sandboxScript, sandboxSizes]]) {
    for (const [idx, ext] of [[1, ".gz"], [2, ".br"]]) {
        if (sizes[idx] >= MAX_COMPRESSED_SCRIPT_BYTES) {
            throw new Error(`Compressed script ${bundleName}${ext} is ${sizes[idx]} bytes, exceeding limit ${MAX_COMPRESSED_SCRIPT_BYTES} bytes`);
        }
    }
}
console.log(
    `Built CoreTank client -> ${outDir}/${script} (raw/gzip/br ${appSizes.join("/")} bytes) + ${zonesScript} (raw/gzip/br ${zonesSizes.join("/")} bytes) + ${sandboxScript} (raw/gzip/br ${sandboxSizes.join("/")} bytes), limit ${MAX_COMPRESSED_SCRIPT_BYTES} B, 0 WASM, 0 external CDNs`
);
