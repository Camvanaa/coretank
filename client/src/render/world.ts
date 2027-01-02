import { zoneMap } from "../../../shared/src/zoneMap";
import type { WallOutline } from "../../../shared/src/wallOutline";
import { checkpointRadius, type Drop } from "../../../shared/src/expedition";
import {
    AbilityActivePhase,
    CONDOR_RESONANCE_MARK_COLOR,
    EFFECT_BIT_BY_ID,
    TetherKind,
    VisualEventKind,
    computeHoldDeployDistance,
    computeHoldDeployTarget,
    CORE_BY_ID,
    boostSkill,
    getHoldDeploySpec,
    programLookOf,
    resolvePodFormationTargets,
    talentEffects,
    type DeployWallContext,
} from "../../../shared/src";
import { ownMortars, ownTalents } from "../input/mortar";
import { account } from "../account";
import { isSoloZone } from "../hud/colosseum";
import { CHECKPOINT_COLOR_LOCKED, CHECKPOINT_COLOR_OPEN, checkpointVisualState } from "../hud/waypoints";
import { PlayerPredictor } from "../input/predictor";
import { getLocale, isZhLocaleReady, localizeText, t, type MessageKey } from "../i18n";
import { RARITIES, WEAPON_BY_ID, atRarity, lookOf, wearCodeOfFlags, type BuildInfoRecord, type Rarity, type WeaponId } from "../../../shared/src";
import { EXPEDITION, mobChargeScale, mobFarRange, mobRadius, mobReach } from "../../../shared/src/catalog/expedition";
import { rarityTextColor, renderBarrelTileSprite } from "../ui/components/barrelCell";
import {
    ZONE_THEMES,
    getZoneMapCanvas,
    getZoneTheme,
    drawSuperMarker, drawEyeMarker,
    type ZoneId,
    type ZoneTheme,
    resolveZoneId,
} from "./zoneTheme";
import { ZoneGroundLayer } from "./zoneGround";
import { requestZonesPack } from "./zonesPack";
import { PORTAL_COLOR, Portals } from "./portals";
import { StoryObjects, TRACKED_TEXT_COLOR, drawStoryTargetMarker } from "./storyObjects";
import { getTrackedText, storyTargetPlaces } from "../hud/storyState";
import { localToWorld } from "../hud/worldMapMath";
import { originOf } from "../../../shared/src/world";
import { BEACON_HOMECOMING_COLOR, BeaconFieldLayer, drawMapBeaconMark } from "./beacon";
import { isReducedEffects as isReducedMotion } from "../ui/components/alloyFly";
import { ShortcutCover } from "./shortcutCover";
import { DomeRenderer } from './domes';
import { clear as clearBeam } from './beams';
import {
    ArenaFlags,
    CameraFlags,
    ColorId,
    ComponentBit,
    NameFlags,
    PhysicsFlags,
    PositionFlags,
    StyleFlags,
    TeamFlags,
} from "../protocol/constants";
import type { CardPose } from "../protocol/groundDrops";
import { EDGE_CYAN, EDGE_RED, frenzyShift, ownFrenzy } from "./frenzy";
import { ClientEntity, DAMAGE_FLASH_MS, SampledPose, WorldState, isSpiralRoom, shortestAngleDiff } from "../protocol/state";
import { SpiralGroundLayer, SPIRAL_ARENA_HALF, drawSpiralArenaMinimap, paintSpiralGroundFallback } from "./spiralGround";
import { drawSpiralMinimapFeature, isSpiralUnlocked } from "./spiralMap";
import {
    bakeSurface,
    canvasEpoch,
    checkCanvasContext,
    createTrackedCanvas,
    releaseCanvasBacking,
    releaseSurface,
    type CachedSurface,
} from "./canvasGuard";
import { ColorPalette } from "./colors";
import { drawEntityElementRim, drawReactionBursts } from "../elements/render";
import { EntityOverlays } from "./entityOverlays";
import { EntityDrawTarget, EntitySurfaces, invalidateStyle } from "./entitySurfaces";
import { HOLLOW, TankSpriteCache, drawArcShield, drawEntityShape, hullReach } from "./geometry";
import { drawHealthBar, fullHealth, healthParts } from "./health";
import { cachedSeamsOf, drawSeamWeather, findNearestSeam, onSeamRoad, seamArrow, WEATHER_FULL_COVER } from "./seamWeather";
import { MinimapMarkers } from "./minimapMarkers";
import { drawFlames, drawLaserBeam, drawLaserLine, drawPrismBeam, drawPrismLine, drawPrismSector, graveOf, type Walls } from "./beams";
import { LEAF, MobSprites, SpriteBudget, drawGrave, drawGroundPatch, drawMobBody, florrMobUnitBorder, mobBody, weldSparks, type BodyColors, type MobBody } from "./mobBodies";
import { box, discs, part } from "./mobParts";
import { PIT_SHOTS } from "./pitGear";
import { dummyBody, dummyTag } from "./dummyLook";
import { MobLabels, bodyRadius, mobTag, type MobTag } from "./mobLabels";
import { SUPER_LOOKS, crackBody, dizzy } from "./superLooks";
import {
    WARN_CAT_CHARGE,
    WARN_CAT_CONTROL,
    WARN_CAT_SHOT,
    WARN_CAT_SKILL,
    WARN_SHAPE_CIRCLE,
    WARN_SHAPE_DASH,
    WARN_SHAPE_SECTOR,
    WARN_SHAPE_SHOT,
    WARN_SUB_PLAIN,
    WARN_SUB_SECTOR_OUTLINE,
    WARN_SUB_SUDDEN,
    WarningBatch,
    type SpecialEntry,
} from "./attackWarnings";
import {
    drawZoneAntEggCracks,
    drawZoneAnthillUnderlay,
    drawZonePitWarning,
    drawZonePyramidMobState,
    drawZoneStormCharge,
    drawZoneStormDizzy,
    isAnthillKind,
    isAnthillLegged,
    isPyramidMob,
    zoneForgePourTrail,
    zoneForgeSlagTrail,
    zoneFrozenIceTrail,
    zoneMobBuilder,
    zoneMobsRevision,
} from "./zoneMobs";
import { PyramidDarkness, isAbovePyramidDarkness } from "./darkness";
import { CANVAS_FONT, TextCache } from "./textCache";
import {
    NUO_HARMONY_TETHER_COLOR,
    drawAsuraWaveEffect,
    drawBlizzardZoneEffect,
    drawCondorArcEffect,
    drawCondorResonanceMark,
    drawDarkLightFieldEffect,
    drawFurnacePurgeEffect,
    drawHarmonicTetherEffect,
    drawHarmonyChordEffect,
    drawScorpionStingEffect,
    drawSiegeStanceEffect,
} from "./coreEffects";
import {
    drawArcEffect,
    drawCapacitorCells,
    drawDischargeEffect,
    drawFrozenAnchorGround,
    drawFrozenBurstEffect,
    drawFrozenCableGround,
    drawFrozenDrillGround,
    drawFrozenEruptionGround,
    drawFrozenFogGround,
    drawFrozenMineWarning,
    drawGravityFieldEffect,
    drawHarpoonLineEffect,
    drawRepairBeamEffect,
    drawSonicWaveEffect,
    drawStormPinGround,
    drawThunderboltEffect,
    drawWindTunnelGround,
    drawWireTetherEffect,
} from "./weaponEffects";
import { barrelFrame, barrelLook, drawBodyLines, heatedBarrel, shieldPlateLook } from "./weaponLooks";
import { drawDendroCore, isDendroCoreEntity } from "./dendroCore";
import {
    drawSpiralBarrelOverlay,
    drawSpiralBurst,
    drawSpiralGround,
    drawSpiralLiveAura,
    isSpiralBurstColor,
    isSpiralFragmentShot,
    spiralFragmentLook,
} from "./spiralGear";
import {
    PHEROMONE_MARK_COLOR,
    anthillFragmentLook,
    drawAnthillBarrelOverlay,
    drawAnthillBurst,
    drawAnthillGround,
    drawLeafBladeCracks,
    drawPheromoneMark,
    isAnthillBurstColor,
    isAnthillFragmentShot,
} from "./anthillGear";
import {
    PYRAMID_BANDAGE_TETHER_COLOR,
    drawPyramidBandageTether,
    drawPyramidBarrelOverlay,
    drawPyramidBurst,
    drawPyramidGround,
    drawPyramidLiveAura,
    isPyramidBurstColor,
    pyramidFragmentLook,
} from "./pyramidGear";
import { drawCaseBurst, drawCaseGround, drawCaseHydroTrail, drawCaseLiveAura, isCaseBurstColor } from "./caseGear";
import { hasShotLook, shotLook, splitShardLook, type ShotLook as WeaponShotLook } from "./weaponShots";
import { PROGRAM_BORDER, programShot } from "./programShots";
import { ProgramLines, programRing } from "./programEffects";
import { drawProgramGround } from "./programGrounds";
import {
    drawCrucibleChargeEffect,
    drawEmberBodyMark,
    drawEmberExplosion,
    drawForgeMoltenPatch,
    drawForgeSlabAim,
    drawForgeSlabGround,
    drawForgeSlabWarning,
    drawForgeSlagTrail,
    drawOverheaterSteam,
    drawRecasterBarrelOverlay,
} from "./forgeGear";

const THORNS = Array.from({ length: 7 }, (_, i) => SUPER_LOOKS.thorns(i));
const PLANTED_SPEAR = SUPER_LOOKS.spear();
const GROUND_LAYERS = [
    "mob:", "ground:mud", "ground:twister", "ground:thorns", "ground:crack", "ground:burn",
    "ground:smoke", "ground:fire", "ground:grave", "ground:cloud", "ground:ice", "ground:spear",
] as const;
const POISON_SPRITE_SIDE = 128;
const POISON_SPRITE_RING_RATIO = 0.72;
let poisonAuraSprite: CachedSurface | null = null;
let poisonAuraEpoch = -1;

function getPoisonAuraSprite(): CachedSurface | null {
    const ep = canvasEpoch();
    if (poisonAuraSprite && poisonAuraEpoch === ep) return poisonAuraSprite;
    if (poisonAuraSprite) {
        releaseSurface(poisonAuraSprite);
        poisonAuraSprite = null;
    }
    if (typeof document === "undefined") return null;
    poisonAuraEpoch = ep;
    poisonAuraSprite = bakeSurface(POISON_SPRITE_SIDE, POISON_SPRITE_SIDE, true, (c) => {
        const half = POISON_SPRITE_SIDE * 0.5;
        const ringR = half * POISON_SPRITE_RING_RATIO;
        c.lineCap = "round";
        c.lineJoin = "round";
        // Flat translucent toxic ring (replaces per-frame radial gradient)
        c.beginPath();
        c.arc(half, half, half * 0.92, 0, PI2);
        c.fillStyle = "rgba(130, 238, 44, 0.24)";
        c.fill();
        // Dashed toxic ring
        c.beginPath();
        c.setLineDash([9, 7]);
        c.arc(half, half, ringR, 0, PI2);
        c.lineWidth = 3.5;
        c.strokeStyle = "rgba(149, 255, 46, 0.86)";
        c.stroke();
        c.setLineDash([]);
        // Three orbiting venom droplets
        const dotR = 4.6;
        c.fillStyle = "#95ff2e";
        c.strokeStyle = "#265412";
        c.lineWidth = 2.2;
        for (let k = 0; k < 3; k++) {
            const a = (k * PI2) / 3;
            const dx = half + Math.cos(a) * (ringR + dotR * 0.45);
            const dy = half + Math.sin(a) * (ringR + dotR * 0.45);
            c.beginPath();
            c.arc(dx, dy, dotR, 0, PI2);
            c.fill();
            c.stroke();
        }
    });
    return poisonAuraSprite;
}

const TELEGRAPH_ACTIONS: ReadonlySet<string> = new Set([
    "charge", "leap", "sector", "ice", "port", "starboard", "snare", "snap", "bite", "burst", "fuse",
]);
const GRID_STEP = 50; // Exact WASM grid tile size in world units (Func 980 op 7815)
const FRAME_MS_60 = 1000.0 / 60.0; // Exact WASM smoothing base (16.666666666666668)
/** A gap this large between two positions of the own tank is a teleport, not movement, unless it was that fast already. */
const TELEPORT_DISTANCE = 400;
const PI2 = Math.PI * 2;
const BURST_RAY_STEPS = 96;
const CIRCLE_STEPS_96 = 96;
const CIRCLE_STEPS_128 = 128;
const CIRCLE_COS_96 = new Float64Array(CIRCLE_STEPS_96);
const CIRCLE_SIN_96 = new Float64Array(CIRCLE_STEPS_96);
for (let j = 0; j < CIRCLE_STEPS_96; j++) {
    const a = (j * PI2) / CIRCLE_STEPS_96;
    CIRCLE_COS_96[j] = Math.cos(a);
    CIRCLE_SIN_96[j] = Math.sin(a);
}
const CIRCLE_COS_128 = new Float64Array(CIRCLE_STEPS_128);
const CIRCLE_SIN_128 = new Float64Array(CIRCLE_STEPS_128);
for (let j = 0; j < CIRCLE_STEPS_128; j++) {
    const a = (j * PI2) / CIRCLE_STEPS_128;
    CIRCLE_COS_128[j] = Math.cos(a);
    CIRCLE_SIN_128[j] = Math.sin(a);
}
const wallRayScratch96 = new Float64Array(CIRCLE_STEPS_96);
const wallRayScratch128 = new Float64Array(CIRCLE_STEPS_128);

function hasNearbyWall(walls: Walls, x: number, y: number, r: number): boolean {
    if (walls.domes?.near(x, y)) return true;
    return Boolean(walls.outline?.near(x, y, r)) || hasNearbyBox(walls, x, y, r);
}

function hasNearbyBox({ boxes }: Walls, x: number, y: number, r: number): boolean {
    for (let i = 0; i < boxes.length; i++) {
        const w = boxes[i];
        if (Math.abs(x - w.worldX) <= w.renderSize * 0.5 + r && Math.abs(y - w.worldY) <= w.renderWidth * 0.5 + r) {
            return true;
        }
    }
    return false;
}

function clipWallCircle96(ctx: CanvasRenderingContext2D, walls: Walls, x: number, y: number, r: number): void {
    if (!hasNearbyWall(walls, x, y, r)) return;
    let clipped = false;
    const limit = r - 1e-3;
    for (let j = 0; j < CIRCLE_STEPS_96; j++) {
        const d = clearBeam(walls, x, y, (j * PI2) / CIRCLE_STEPS_96, r);
        wallRayScratch96[j] = d;
        if (d < limit) clipped = true;
    }
    if (!clipped) return;
    ctx.beginPath();
    for (let j = 0; j < CIRCLE_STEPS_96; j++) {
        const d = wallRayScratch96[j];
        ctx.lineTo(d * CIRCLE_COS_96[j], d * CIRCLE_SIN_96[j]);
    }
    ctx.closePath();
    ctx.clip();
}

const burstRayCache = new WeakMap<
    object,
    { outline: unknown; domes: unknown; boxesLen: number; pts: Float32Array }
>();

function getCachedBurstRays(
    ev: { readonly x: number; readonly y: number; readonly radius: number },
    walls: Walls,
    startAngle: number,
    spanAngle: number
): Float32Array {
    let entry = burstRayCache.get(ev);
    const boxesLen = walls.boxes.length;
    if (entry && entry.outline === walls.outline && entry.domes === walls.domes && entry.boxesLen === boxesLen) {
        return entry.pts;
    }
    const pts = entry ? entry.pts : new Float32Array((BURST_RAY_STEPS + 1) * 2);
    const reach = ev.radius + 4;
    const nearWall = hasNearbyWall(walls, ev.x, ev.y, reach);
    for (let j = 0; j <= BURST_RAY_STEPS; j++) {
        const a = startAngle + (spanAngle * j) / BURST_RAY_STEPS;
        const d = nearWall ? clearBeam(walls, ev.x, ev.y, a, reach) : reach;
        pts[j * 2] = d * Math.cos(a);
        pts[j * 2 + 1] = d * Math.sin(a);
    }
    if (entry) {
        entry.outline = walls.outline;
        entry.domes = walls.domes;
        entry.boxesLen = boxesLen;
    } else {
        burstRayCache.set(ev, { outline: walls.outline, domes: walls.domes, boxesLen, pts });
    }
    return pts;
}

function makeBurstClipPoly(
    pts: Float32Array,
    sx: number,
    sy: number,
    scale: number,
    includeOrigin: boolean
): (c: CanvasRenderingContext2D) => void {
    return (c: CanvasRenderingContext2D) => {
        c.beginPath();
        if (includeOrigin) c.moveTo(sx, sy);
        for (let j = 0; j <= BURST_RAY_STEPS; j++) {
            c.lineTo(sx + scale * pts[j * 2], sy + scale * pts[j * 2 + 1]);
        }
        c.closePath();
    };
}

/** Draws a Dash visual event under tanks: three flat fading discs along the path, or one fading line under reduced motion. */
export function drawDashTrail(
    ctx: CanvasRenderingContext2D,
    sx: number,
    sy: number,
    ex: number,
    ey: number,
    radius: number,
    fill: string,
    t: number,
    reducedMotion: boolean
): void {
    const fade = Math.max(0, 1 - t);
    if (fade <= 0) return;
    if (reducedMotion) {
        ctx.globalAlpha = 0.52 * fade;
        ctx.strokeStyle = fill;
        ctx.lineWidth = Math.max(3, radius * 0.36);
        ctx.lineCap = "round";
        ctx.beginPath();
        ctx.moveTo(sx, sy);
        ctx.lineTo(ex, ey);
        ctx.stroke();
        ctx.globalAlpha = 1;
        return;
    }
    const dx = ex - sx;
    const dy = ey - sy;
    ctx.fillStyle = fill;
    for (let k = 0; k < 3; k++) {
        const end = 0.56 + k * 0.22;
        if (t >= end) continue;
        // Each stays behind where the tank has already passed
        const start = 0.05 + k * 0.17;
        if (t < start) continue;
        const life = (end - t) / (end - start);
        const alpha = (0.32 + k * 0.12) * life;
        if (alpha <= 0.004) continue;
        const frac = 0.12 + k * 0.32;
        ctx.globalAlpha = alpha;
        ctx.beginPath();
        ctx.arc(sx + dx * frac, sy + dy * frac, radius, 0, PI2);
        ctx.fill();
    }
    ctx.globalAlpha = 1;
}
const f32 = Math.fround;
/** The head of a harpoon is as large as this on every tank. */
const HARPOON_RADIUS = 17;
const PHASE_LINE = "#4fc3ff", PHASE_ALPHA = .8;
/** How often a Mimic that lies there opens a crack, and for how long. */
const MIMIC_PEEK = { every: 4200, open: 640 };

interface GroundClipCacheEntry {
    x: number;
    y: number;
    r: number;
    outline: unknown;
    domes: unknown;
    boxed: boolean;
    clipped: boolean;
    pts: Float32Array;
}
const groundClipCache = new WeakMap<ClientEntity, GroundClipCacheEntry>();

function clipGroundCircle(ctx: CanvasRenderingContext2D, walls: Walls, e: ClientEntity, radius: number): void {
    const r = radius + 3;
    const x = e.worldX, y = e.worldY;
    if (!hasNearbyWall(walls, x, y, r)) return;
    // Boxes come, go and move, so a footprint beside one is measured anew every frame.
    const boxed = hasNearbyBox(walls, x, y, r);
    let entry = groundClipCache.get(e);
    if (
        boxed ||
        !entry ||
        entry.boxed ||
        entry.x !== x ||
        entry.y !== y ||
        entry.r !== r ||
        entry.outline !== walls.outline ||
        entry.domes !== walls.domes
    ) {
        const pts = entry ? entry.pts : new Float32Array(CIRCLE_STEPS_128 * 2);
        let clipped = false;
        const limit = r - 1e-3;
        for (let j = 0; j < CIRCLE_STEPS_128; j++) {
            const d = clearBeam(walls, x, y, (j * PI2) / CIRCLE_STEPS_128, r);
            if (d < limit) clipped = true;
            pts[j * 2] = d * CIRCLE_COS_128[j];
            pts[j * 2 + 1] = d * CIRCLE_SIN_128[j];
        }
        if (entry) {
            entry.x = x;
            entry.y = y;
            entry.r = r;
            entry.outline = walls.outline;
            entry.domes = walls.domes;
            entry.boxed = boxed;
            entry.clipped = clipped;
        } else {
            entry = { x, y, r, outline: walls.outline, domes: walls.domes, boxed, clipped, pts };
            groundClipCache.set(e, entry);
        }
    }
    if (!entry.clipped) return;
    const pts = entry.pts;
    ctx.beginPath();
    for (let j = 0; j < CIRCLE_STEPS_128; j++) {
        ctx.lineTo(pts[j * 2], pts[j * 2 + 1]);
    }
    ctx.closePath();
    ctx.clip();
}

type ShotLook = WeaponShotLook | ReturnType<typeof programShot>;

/** Whose shot an entity is, if that has a picture of its own. The guns of a rocket and of a minion are part of theirs. */
function shotOf({ sides, styleFlags }: ClientEntity): ShotLook | undefined {
    if (sides === 2 || styleFlags & StyleFlags.isShield) return;
    const kind = lookOf(styleFlags);
    if (kind) return hasShotLook(kind) ? kind : undefined;
    const program = programLookOf(styleFlags);
    return program && programShot(program);
}

/** Small summons (legacy factory minions, skimmers) skip per-entity offscreen compositing when fading. */
function isSmallSummon(e: ClientEntity): boolean {
    if (e.parentKey !== 0 || (e.mask & ComponentBit.Name) !== 0) return false;
    const n = e.childrenBelow.length;
    if (n === 0 || n > 2 || e.childrenAbove.length !== 0) return false;
    if (e.renderSize >= 38 || (e.styleFlags & (StyleFlags.isDeployable | StyleFlags.isShield)) !== 0) return false;
    for (let i = 0; i < n; i++) {
        const c = e.childrenBelow[i];
        if (c.sides !== 2 || c.childrenBelow.length !== 0 || c.childrenAbove.length !== 0) return false;
    }
    return true;
}

/** Whether a shot sprite is rotationally symmetric so it can be blitted axis-aligned without setTransform. */
function isAxisAlignedShot(shot: ShotLook | undefined): boolean {
    return shot === "cannon" || shot === "destroyer" || shot === "snowcannon" || shot === "cruciblecannon";
}

function clamp01(v: number): number {
    return v <= 0 ? 0 : v >= 1 ? 1 : v;
}

export interface RenderConfig {
    solidBackground: boolean;
    showGrid: boolean;
    showHealthBars: boolean;
    rawHealthValues: boolean;
    showNames: boolean;
    chatBubbles: boolean;
    showHitboxes: boolean;
    showMinimap: boolean;
    minimapViewport: boolean;
    strokeSoftColor: boolean;
    showFps: boolean;
    showPerf: boolean;
    uncappedFps: boolean;
    fpsMax: number;
    noRetina: boolean;
    predictAim: boolean;
}

export interface FramePerfStats {
    fps: number;
    frameTimeMs: number;
    renderMs: number;
    visibleEntities: number;
    totalEntities: number;
    bufferTicks: number;
    spritesPerSec: number;
    softwareRenderer: boolean;
}

export interface FrameInputContext {
    flags: number;
    mouseScreenX: number;
    mouseScreenY: number;
    autoSpin: boolean;
    autoSpinAngle: number;
    pingMs: number;
    move?: { readonly x: number; readonly y: number };
    aimAngle?: number;
    /** How far from the tank the aim stick points. */
    aimDistance?: number;
}

/**
 * Canvas 2D world renderer modeled on the pinned diep.io WASM build:
 * - Per-field 100ms continuous InterpFloat (linear X/Y, smoothstep angle/size/width/opacity/health)
 * - Exact WASM `net_predict_movement` (continuous 0.9 friction + 300ms reconciliation)
 * - The own tank stays at the exact centre of the screen; only free cameras glide (0.9^(dt/16.667)). FOV is smoothed per frame
 * - Exact WASM 0ms own-tank aim prediction (Func 786)
 * - Exact WASM barrel recoil (Func 1026), spawn flash (Func 200),
 *   spawn pop-in (40ms), two-disc circles, 1.75 trapezoids, 0.4 trap stars, 7.5 borders
 * - Backing-pixel grid, border-over-grid draw order, health bars, minimap
 */
export interface TopRightExclusion {
    /** Left X (CSS px from viewport left) of the top-right box to avoid. */
    readonly left: number;
    /** Bottom Y (CSS px from viewport top) of the top-right box to avoid. */
    readonly bottom: number;
}

/**
 * Project a ray from screen center along `angle` onto the padded viewport border,
 * pulling it cleanly out of the top-right minimap box when `avoidTopRight` is present.
 */
export function computeOffscreenArrowPos(
    viewW: number,
    viewH: number,
    angle: number,
    pad: number,
    avoidTopRight?: TopRightExclusion | null,
    avoidMargin = 24
): { x: number; y: number } {
    const cx = viewW * 0.5;
    const cy = viewH * 0.5;
    const rx = Math.max(1, cx - pad);
    const ry = Math.max(1, cy - pad);
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    let t = Math.min(
        Math.abs(cos) > 1e-4 ? rx / Math.abs(cos) : Infinity,
        Math.abs(sin) > 1e-4 ? ry / Math.abs(sin) : Infinity
    );
    let ax = cx + cos * t;
    let ay = cy + sin * t;

    if (avoidTopRight && avoidTopRight.left > 0 && avoidTopRight.bottom > 0 && cos > 1e-4 && sin < -1e-4) {
        const exLeft = avoidTopRight.left - avoidMargin;
        const exBottom = avoidTopRight.bottom + avoidMargin;
        if (ax > exLeft && ay < exBottom) {
            const tX = exLeft > cx ? (exLeft - cx) / cos : 0;
            const tY = exBottom < cy ? (exBottom - cy) / sin : 0;
            const tNotch = Math.max(tX, tY);
            if (tNotch > 24 && tNotch < t) {
                t = tNotch;
                ax = cx + cos * t;
                ay = cy + sin * t;
            }
        }
    }

    return { x: ax, y: ay };
}

export class WorldRenderer {
    public readonly palette: ColorPalette;
    public readonly textCache: TextCache;
    private readonly beaconField = new BeaconFieldLayer();
    public readonly predictor = new PlayerPredictor();
    public readonly config: RenderConfig = {
        solidBackground: false,
        showGrid: true,
        showHealthBars: true,
        rawHealthValues: false,
        showNames: true,
        chatBubbles: true,
        showHitboxes: false,
        showMinimap: true,
        minimapViewport: false,
        strokeSoftColor: true,
        showFps: false,
        showPerf: false,
        uncappedFps: false,
        fpsMax: 0,
        noRetina: false,
        predictAim: true,
    };

    /** Centre of the screen in world units: the own tank, or where a free camera has got to. */
    public camX = 0;
    public camY = 0;
    /** Only world drawing uses the shake offset. Input, prediction and the minimap keep camX/Y. */
    /** The border whose weather was drawn last, and how much of it surrounds the tank. */
    private seamShown?: ReturnType<typeof cachedSeamsOf>[number];
    private seamPresence = 0;
    /** How far the own tank was from its latest position on the server, lately. */
    private ownGap = 0;
    private drawCamX = 0;
    private drawCamY = 0;
    /** One colour for all parts of the tank being drawn, for its Frenzy edges. */
    private flat: string | null = null;
    /** Whether only the lines of the tank being drawn are wanted, while it is phased. */
    private wire = false;
    public camFov = 0.35;
    public viewW = 1280;
    public viewH = 720;
    public scale = 0.35;
    /** `scale` once the camera's zoom animation has finished. */
    private targetScale = 0.35;
    public uiScale = 1.0;
    public lastLeaderArrowPos: { x: number; y: number; visible: boolean } = { x: 0, y: 0, visible: false };
    private leaderArrowAvoidTopRight: TopRightExclusion | null = null;
    private camInitialized = false;
    private cameraPlayerKey = 0;
    private leaderInitialized = false;
    private smoothLeaderX = 0;
    private smoothLeaderY = 0;
    private readonly arenaEdges = { left: 0, top: 0, right: 0, bottom: 0 };
    private gridBlend = 0;
    private gridTile: CanvasRenderingContext2D | null = null;
    private gridPattern: CanvasPattern | null = null;
    private gridTarget: CanvasRenderingContext2D | null = null;
    private gridEpoch = -1;
    private renderEpoch = -1;
    private gridScale = 0;
    private gridAlpha = 0;
    private gridBackground = "";
    private gridLineColor = "";

    // Reusable zero-GC scratch arrays & structs
    private renderFirstRoots: ClientEntity[] = [];
    private normalRoots: ClientEntity[] = [];
    private readonly visibleNormalRoots: ClientEntity[] = [];
    private readonly visibleNormalMobs: (MobTag | null)[] = [];
    private readonly visibleNormalShots: (ShotLook | undefined)[] = [];
    private readonly glowIndices: number[] = [];
    private readonly programLines = new ProgramLines();
    private readonly programGrounds: ClientEntity[] = [];
    private readonly wallBoxes: ClientEntity[] = [];
    private readonly frameWalls: { outline: WallOutline | null; boxes: ClientEntity[]; domes?: Walls["domes"] } = { outline: null, boxes: [] };
    private readonly groundLayerBuckets: ClientEntity[][] = GROUND_LAYERS.map(() => []);
    private readonly groundLayerMobs: (MobTag | null)[] = [];
    private readonly telegraphRoots: ClientEntity[] = [];
    private readonly warningBatch = new WarningBatch<ClientEntity>();
    private readonly warningRayClip = (x: number, y: number, angle: number, reach: number): number =>
        clearBeam(this.frameWalls, x, y, angle, reach);
    private telCtx: CanvasRenderingContext2D | null = null;
    private telViewW = 0;
    private telViewH = 0;
    private telDpr = 1;
    private telScale = 1;
    private telNow = 0;
    private telCalm = false;
    private telFrozen = false;
    private telForge = false;
    private telAnthill = false;
    private telPyramid = false;
    private readonly drawSpecialWarning = (entry: SpecialEntry<ClientEntity>, alpha: number): void => {
        const ctx = this.telCtx;
        if (!ctx) return;
        const e = entry.item;
        const scale = this.telScale;
        ctx.save();
        ctx.setTransform(this.telDpr, 0, 0, this.telDpr, 0, 0);
        ctx.globalAlpha = alpha;
        ctx.translate(
            (e.worldX - this.drawCamX) * scale + this.telViewW * 0.5,
            (e.worldY - this.drawCamY) * scale + this.telViewH * 0.5
        );
        ctx.scale(scale, scale);
        if (entry.wallClip) {
            const r = entry.clipRadius;
            let clipped = false;
            const limit = r - 1e-3;
            for (let j = 0; j < CIRCLE_STEPS_128; j++) {
                const d = clearBeam(this.frameWalls, e.worldX, e.worldY, (j * PI2) / CIRCLE_STEPS_128, r);
                wallRayScratch128[j] = d;
                if (d < limit) clipped = true;
            }
            if (clipped) {
                ctx.beginPath();
                for (let j = 0; j < CIRCLE_STEPS_128; j++) {
                    const d = wallRayScratch128[j];
                    ctx.lineTo(d * CIRCLE_COS_128[j], d * CIRCLE_SIN_128[j]);
                }
                ctx.closePath();
                ctx.clip();
            }
        }
        if (entry.rotated) ctx.rotate(e.worldAngle);
        drawZonePitWarning(
            ctx,
            e.name,
            e.renderSize,
            e.renderWidth,
            this.bodyColors(0, false),
            this.telNow,
            this.telCalm,
            this.telFrozen,
            this.telForge,
            this.telAnthill,
            this.telPyramid,
            scale
        );
        ctx.restore();
    };
    private readonly prismRoots: ClientEntity[] = [];
    private readonly mimicRoots: ClientEntity[] = [];
    private readonly exposedRoots: ClientEntity[] = [];
    private readonly aboveWeatherKeys = new Set<number>();
    private readonly aboveWeatherRoots: ClientEntity[] = [];
    private readonly aboveDarknessRoots: ClientEntity[] = [];
    private readonly pyramidDarkness = new PyramidDarkness();
    private readonly weatherFilterBelow = { set: this.aboveWeatherKeys, include: false } as const;
    private readonly weatherFilterAbove = { set: this.aboveWeatherKeys, include: true } as const;
    private readonly crossingSprites = new TankSpriteCache();
    private readonly crossingHealth = fullHealth();
    private crossingSnap: {
        zone: ZoneId;
        mapWidth: number;
        camX: number;
        camY: number;
        scale: number;
        build: BuildInfoRecord | null;
        angle: number;
        color: number;
        size: number;
        showHealth: boolean;
    } | null = null;
    private readonly overlays: EntityOverlays;
    private readonly mobLabels: MobLabels;
    private readonly spriteBudget = new SpriteBudget();
    private readonly mobSprites = new MobSprites({ budget: this.spriteBudget });
    private readonly shotSprites = new MobSprites({ maxEntries: 256, maxHalf: 256, sizeSteps: 6, budget: this.spriteBudget });
    private paintVersion = -1;
    private paintSoftStroke = true;
    private paintNormal = "";
    private paintInvinc = "";
    private readonly normalBodyColors: BodyColors;
    private readonly invincBodyColors: BodyColors;
    private readonly scratchBodyColors: BodyColors;
    private scratchDmg = 0;
    private scratchInvinc = false;
    private readonly pitBodies = new Map<string, MobBody & { key: string }>();
    private readonly plainDiscBodies = new Map<number, MobBody & { readonly key: string }>();
    private readonly legacyMinionBodies = new Map<string, MobBody & { readonly key: string }>();
    private readonly ringSprites = new Map<number, {
        canvas: CachedSurface;
        half: number;
        radius: number;
        lastFrame: number;
    }>();
    private ringColor = "";
    private minimapStaticSurface: CachedSurface | null = null;
    private minimapStaticKey = "";
    private minimapStaticBg: CanvasImageSource | null = null;

    private discardRingSprites(): void {
        for (const entry of this.ringSprites.values()) {
            releaseSurface(entry.canvas);
        }
        this.ringSprites.clear();
        this.ringColor = "";
    }

    private discardMinimapStatic(): void {
        if (this.minimapStaticSurface) {
            releaseSurface(this.minimapStaticSurface);
            this.minimapStaticSurface = null;
        }
        this.minimapStaticKey = "";
        this.minimapStaticBg = null;
    }

    private plainDiscBody(hex: number): MobBody & { readonly key: string } {
        let look = this.plainDiscBodies.get(hex);
        if (!look) {
            look = { key: `disc:${hex}`, reach: 1.05, parts: [part(hex, discs([0, 0, 1]))] };
            this.plainDiscBodies.set(hex, look);
        }
        return look;
    }

    /** Whole-unit sprite for a legacy 1-barrel mini-tank (circle body + 1 plain barrel), avoiding per-entity offscreen compositing. */
    private legacyMinionBody(e: ClientEntity, bodyHex: number): (MobBody & { readonly key: string }) | undefined {
        if (e.sides !== 1 || e.childrenBelow.length !== 1 || e.renderSize <= 0) return;
        const c = e.childrenBelow[0];
        if (
            (c.styleFlags & (StyleFlags.isVisible | StyleFlags.isShield)) !== StyleFlags.isVisible ||
            (c.physFlags & PhysicsFlags.isTrapezoid) !== 0 ||
            lookOf(c.styleFlags) !== undefined ||
            c.renderSize <= 0 ||
            c.renderWidth <= 0
        ) {
            return;
        }
        // Let active recoil kick draw live so firing still animates cleanly.
        if ((c.mask & ComponentBit.Barrel) !== 0) {
            const elapsedTicks = (this.frameNow - c.lastShotMs) / 40.0;
            const rt = c.reloadTime > 0 ? c.reloadTime : 7.0;
            const animTicks = Math.trunc(rt < 1.0 ? 1.0 : rt > 7.0 ? 7.0 : rt);
            if (elapsedTicks >= 0 && elapsedTicks < animTicks) return;
        }
        const angleDiff = Math.abs(Math.atan2(Math.sin(c.worldAngle - e.worldAngle), Math.cos(c.worldAngle - e.worldAngle)));
        if (angleDiff > 0.02) return;
        const cos = Math.cos(e.worldAngle), sin = Math.sin(e.worldAngle);
        const dx = c.worldX - e.worldX, dy = c.worldY - e.worldY;
        const localY = (-dx * sin + dy * cos) / e.renderSize;
        if (Math.abs(localY) > 0.05) return;
        const localX = (dx * cos + dy * sin) / e.renderSize;
        const len = c.renderSize / e.renderSize;
        const wid = c.renderWidth / e.renderSize;
        const barrelHex = this.palette.get(c.color).hex;
        const qX = Math.round(localX * 20), qL = Math.round(len * 20), qW = Math.round(wid * 20);
        const key = `lmin:${bodyHex}:${barrelHex}:${qX}:${qL}:${qW}`;
        let look = this.legacyMinionBodies.get(key);
        if (!look) {
            const rx = qX / 20, rl = qL / 20, rw = qW / 20;
            const reach = Math.max(1.2, Math.hypot(rx + rl * 0.5, rw * 0.5) + 0.08);
            look = {
                key,
                reach,
                parts: [
                    part(barrelHex, box(rx - rl * 0.5, -rw * 0.5, rl, rw)),
                    part(bodyHex, discs([0, 0, 1])),
                ],
            };
            this.legacyMinionBodies.set(key, look);
        }
        return look;
    }

    private pitBodiesRev = -1;
    private pitBody(name: string, color = 0) {
        const rev = zoneMobsRevision();
        if (this.pitBodiesRev !== rev) {
            this.pitBodies.clear();
            this.pitBodiesRev = rev;
        }
        const key = `pit:${name}:${color}`, cached = this.pitBodies.get(key);
        if (cached) return cached;
        let body: MobBody;
        if (name === "beast") {
            const builder = zoneMobBuilder("beast");
            if (!builder) { requestZonesPack(); return; }
            body = builder(name, color);
        } else if (name === "lance") {
            const builder = zoneMobBuilder("gladiator");
            if (!builder) { requestZonesPack(); return; }
            body = { reach: 2, parts: builder("", color).parts.slice(0, 2) };
        } else if (name === "blade" || name === "bolt" || name === "bundle" || name === "net") body = PIT_SHOTS[name]();
        else return;
        const look = { key, ...body };
        this.pitBodies.set(key, look);
        return look;
    }
    private minimapEntities: ClientEntity[] = [];
    private readonly minimapMarkers = new MinimapMarkers();
    private sampledPose: SampledPose = {
        x: 0,
        y: 0,
        angle: 0,
        size: 0,
        width: 0,
        opacity: 1,
        health: 1,
        borderWidth: 7.5,
    };
    private mainTarget?: EntityDrawTarget;
    private readonly entitySurfaces = new EntitySurfaces();
    private readonly zoneGround = new ZoneGroundLayer();
    private readonly spiralGround = new SpiralGroundLayer();
    private wasSpiralRoom = false;
    private readonly portals = new Portals();
    private readonly storyObjects = new StoryObjects();
    private readonly shortcutCover = new ShortcutCover();
    private readonly domeRenderer = new DomeRenderer();
    private frameStamp = 0;
    private frameNow = 0;
    private frameState: WorldState | null = null;
    private crowdLevel: 0 | 1 | 2 = 0;

    public get loadShedLevel(): 0 | 1 | 2 {
        return this.crowdLevel;
    }

    /** Hysteresis crowd tier based on visible on-screen entities (enter 140/220, exit 105/175). */
    private updateCrowdLevel(onScreen: number): 0 | 1 | 2 {
        if (this.crowdLevel === 0) {
            if (onScreen >= 220) this.crowdLevel = 2;
            else if (onScreen >= 140) this.crowdLevel = 1;
        } else if (this.crowdLevel === 1) {
            if (onScreen >= 220) this.crowdLevel = 2;
            else if (onScreen <= 105) this.crowdLevel = 0;
        } else {
            if (onScreen <= 105) this.crowdLevel = 0;
            else if (onScreen <= 175) this.crowdLevel = 1;
        }
        return this.crowdLevel;
    }

    // Latest evaluated hold-to-deploy ground preview (shared formula with server)
    public readonly deployPreview = {
        active: false,
        x: 0,
        y: 0,
        distance: 0,
        angleRad: 0,
        holdSec: 0,
    };

    // Perf telemetry
    public readonly perf: FramePerfStats = {
        fps: 60,
        frameTimeMs: 16.6,
        renderMs: 0,
        visibleEntities: 0,
        totalEntities: 0,
        bufferTicks: 2.5, // 100ms WASM InterpFloat window
        spritesPerSec: 0,
        softwareRenderer: false,
    };
    private fpsAccumMs = 0;
    private fpsFrames = 0;
    private spritesAccum = 0;

    public constructor(palette: ColorPalette, textCache: TextCache) {
        this.palette = palette;
        this.textCache = textCache;
        this.overlays = new EntityOverlays(palette, textCache, this.config);
        this.mobLabels = new MobLabels(textCache, palette);
        this.normalBodyColors = {
            fill: (color) => this.palette.ofHex(color).fill,
            outline: (color, outline) => {
                if (this.config.strokeSoftColor && outline !== "shade") return this.palette.ofHex(outline).fill;
                return this.config.strokeSoftColor ? this.palette.ofHex(color).stroke : this.palette.solidStrokeColor;
            },
        };
        this.invincBodyColors = {
            fill: (color) => this.palette.ofHex(color).invincFill,
            outline: (color, outline) => {
                if (this.config.strokeSoftColor && outline !== "shade") return this.palette.ofHex(outline).invincFill;
                return this.config.strokeSoftColor ? this.palette.ofHex(color).stroke : this.palette.solidStrokeColor;
            },
        };
        this.scratchBodyColors = {
            fill: (color) => {
                const entry = this.palette.ofHex(color);
                return this.scratchDmg > 0
                    ? this.palette.getDamageFlashFill(entry, this.scratchDmg, this.scratchInvinc)
                    : this.scratchInvinc ? entry.invincFill : entry.fill;
            },
            outline: (color, outline) => {
                const soft = this.config.strokeSoftColor;
                if (soft && outline !== "shade") return this.scratchBodyColors.fill(outline);
                const entry = this.palette.ofHex(color);
                return this.scratchDmg > 0
                    ? this.palette.getDamageFlashStroke(entry, this.scratchDmg, soft)
                    : soft ? entry.stroke : this.palette.solidStrokeColor;
            },
        };
    }

    public resetCamera(): void {
        this.camInitialized = false;
        this.cameraPlayerKey = 0;
        this.camX = this.camY = 0;
        this.arenaEdges.left = this.arenaEdges.top = this.arenaEdges.right = this.arenaEdges.bottom = 0;
        this.gridBlend = 0;
        this.leaderInitialized = false;
        this.lastLeaderArrowPos = { x: 0, y: 0, visible: false };
        this.predictor.reset();
    }

    /** Snap to the first complete picture without running the new-life zoom. */
    public arrive(state: WorldState, dashHeld: boolean): void {
        const player = state.getPlayer()!;
        player.snapPosition();
        this.camX = player.worldX = player.x;
        this.camY = player.worldY = player.y;
        this.cameraPlayerKey = player.key;
        this.predictor.arrive(player, !!state.crossing.side, dashHeld);
        if (state.arena) {
            const { leftX, topY, rightX, bottomY } = state.arena;
            Object.assign(this.arenaEdges, { left: leftX, top: topY, right: rightX, bottom: bottomY });
        }
    }

    public setLeaderArrowAvoidTopRight(left: number, bottom: number): void {
        if (left > 0 && bottom > 0) {
            this.leaderArrowAvoidTopRight = { left, bottom };
        } else {
            this.leaderArrowAvoidTopRight = null;
        }
    }

    public screenToWorld(screenX: number, screenY: number, out: { x: number; y: number }): void {
        out.x = this.camX + (screenX - this.viewW * 0.5) / this.scale;
        out.y = this.camY + (screenY - this.viewH * 0.5) / this.scale;
    }

    public worldToScreen(worldX: number, worldY: number, out: { x: number; y: number }): void {
        out.x = (worldX - this.camX) * this.scale + this.viewW * 0.5;
        out.y = (worldY - this.camY) * this.scale + this.viewH * 0.5;
    }

    private resolveWorldTransform(
        ent: ClientEntity,
        state: WorldState,
        now: number,
        stamp: number,
        selfPlayerKey: number,
        usePredPos: boolean,
        usePredAim: boolean,
        predAimAngle: number
    ): void {
        if (ent.transformStamp === stamp) return;
        ent.transformStamp = stamp;

        const pose = this.sampledPose;
        ent.sampleAtTime(now, pose);
        let lx = pose.x;
        let ly = pose.y;
        let la = pose.angle;
        let lop = pose.opacity;
        ent.renderSize = pose.size;
        ent.renderWidth = pose.width;
        ent.renderHealth = pose.health;
        ent.renderBorderWidth = pose.borderWidth;
        ent.overlayOpacity = clamp01(Math.fround(lop));

        // Exact WASM Func 200 ops 386..401: 40ms spawn pop-in opacity ramp
        const ageMs = now - ent.createdAtMs;
        if (ageMs >= 0 && ageMs < 40.0) {
            lop *= ageMs / 40.0;
        }
        ent.renderOpacity = clamp01(Math.fround(lop));

        // Apply client-side prediction on own tank root (Func 982 / Func 470 / Func 980 / Func 786)
        if (ent.key === selfPlayerKey && ent.parentKey === 0) {
            if (usePredPos) {
                lx = this.predictor.x;
                ly = this.predictor.y;
            }
            if (usePredAim) {
                la = predAimAngle;
            }
        }

        // Exact WASM Func 1026 barrel recoil:
        //   animTicks = trunc(clamp(reloadTime, 1, 7))
        //   kick = -5.0 * sin((elapsedTicks / animTicks) * PI) * (width / 42.0)
        //   applied along (localAngle + trapezoidDirection) in parent space
        let recoilX = 0;
        let recoilY = 0;
        if ((ent.mask & ComponentBit.Barrel) !== 0) {
            const elapsedTicks = (now - ent.lastShotMs) / 40.0;
            const rt = ent.reloadTime > 0 ? ent.reloadTime : 7.0;
            const animTicks = Math.trunc(rt < 1.0 ? 1.0 : rt > 7.0 ? 7.0 : rt);
            if (elapsedTicks >= 0 && elapsedTicks < animTicks) {
                const kick = -5.0 * Math.sin((elapsedTicks / animTicks) * Math.PI) * (ent.renderWidth / 42.0);
                const recoilAngle = la + ent.trapezoidDirection;
                recoilX = Math.cos(recoilAngle) * kick;
                recoilY = Math.sin(recoilAngle) * kick;
            }
        }

        if (ent.parentKey !== 0) {
            const parent = state.entities.get(ent.parentKey);
            if (parent) {
                this.resolveWorldTransform(
                    parent,
                    state,
                    now,
                    stamp,
                    selfPlayerKey,
                    usePredPos,
                    usePredAim,
                    predAimAngle
                );
                const pa = parent.worldAngle;
                const cos = Math.cos(pa);
                const sin = Math.sin(pa);
                const scaleMul = parent.renderScaleMul;
                ent.renderScaleMul = scaleMul;
                let px = lx + recoilX;
                let py = ly + recoilY;
                if (scaleMul !== 1) {
                    ent.renderSize *= scaleMul;
                    ent.renderWidth *= scaleMul;
                    ent.renderBorderWidth *= scaleMul;
                    px *= scaleMul;
                    py *= scaleMul;
                }
                // Match self stealth visual translucency on above-parent children (emblems, top turrets)
                if (
                    parent.key === selfPlayerKey &&
                    (ent.styleFlags & StyleFlags.showsAboveParent) !== 0 &&
                    (state.selfEffectMask & (EFFECT_BIT_BY_ID.stealth | EFFECT_BIT_BY_ID.invisibility)) !== 0
                ) {
                    ent.renderOpacity = clamp01(Math.fround(ent.renderOpacity * 0.62));
                }
                ent.worldX = parent.worldX + px * cos - py * sin;
                ent.worldY = parent.worldY + px * sin + py * cos;
                ent.worldAngle = (ent.posFlags & PositionFlags.absoluteRotation) !== 0 ? la : pa + la;
                return;
            }
        }

        // Lock attached shields (Shell/Condor plates, Ammit/Typhon arcs, Weapon Shield Plates)
        // directly to their owner's resolved transform so predicted movement & aim have 0ms offset.
        if (isAttachedTankShield(ent)) {
            const owner = state.entities.get(ent.ownerKey);
            if (owner && owner.sides > 0) {
                this.resolveWorldTransform(
                    owner,
                    state,
                    now,
                    stamp,
                    selfPlayerKey,
                    usePredPos,
                    usePredAim,
                    predAimAngle
                );
                if (!ent.shieldAnchored) {
                    ent.shieldAnchored = true;
                    const rawAngle = ent.sides === 2 ? ent.angle - Math.PI * 0.5 : ent.angle;
                    let off = shortestAngleDiff(owner.angle, rawAngle);
                    if (ent.sides === 2) {
                        const snapped = Math.round(off / (Math.PI * 0.25)) * (Math.PI * 0.25);
                        if (Math.abs(off - snapped) < 0.025) off = snapped;
                        const rawRatio = owner.size > 0 ? Math.hypot(ent.x - owner.x, ent.y - owner.y) / owner.size : 1.22;
                        ent.shieldDistRatio = Math.abs(rawRatio - 1.22) < 0.12 ? 1.22 : rawRatio;
                    } else {
                        const snapped = Math.round(off / (Math.PI * 0.5)) * (Math.PI * 0.5);
                        if (Math.abs(off - snapped) < 0.018) off = snapped;
                        ent.shieldDistRatio = 0;
                    }
                    ent.shieldAngleOff = off;
                }
                const dir = owner.worldAngle + ent.shieldAngleOff;
                const scaleMul = owner.renderScaleMul;
                ent.renderScaleMul = scaleMul;
                if (scaleMul !== 1) {
                    ent.renderSize *= scaleMul;
                    if (ent.sides === 2) ent.renderWidth *= scaleMul;
                    ent.renderBorderWidth *= scaleMul;
                }
                if (ent.sides === 2) {
                    const dist = owner.renderSize * ent.shieldDistRatio;
                    ent.worldX = owner.worldX + Math.cos(dir) * dist;
                    ent.worldY = owner.worldY + Math.sin(dir) * dist;
                    ent.worldAngle = dir + Math.PI * 0.5;
                } else {
                    ent.worldX = owner.worldX;
                    ent.worldY = owner.worldY;
                    ent.worldAngle = dir;
                }
                return;
            }
        }

        const rootMask = state.entityEffects.size > 0 ? (state.entityEffects.get(ent.key) ?? 0) : 0;
        const scaleMul = (rootMask & EFFECT_BIT_BY_ID.levitate) !== 0 ? 1.15 : 1;
        ent.renderScaleMul = scaleMul;
        if (scaleMul !== 1) {
            ent.renderSize *= scaleMul;
            ent.renderWidth *= scaleMul;
            ent.renderBorderWidth *= scaleMul;
        }
        // Client-only self stealth cue (server sends normal 1.0 wire opacity to self & allies)
        if (
            ent.key === selfPlayerKey &&
            (state.selfEffectMask & (EFFECT_BIT_BY_ID.stealth | EFFECT_BIT_BY_ID.invisibility)) !== 0
        ) {
            ent.renderOpacity = clamp01(Math.fround(ent.renderOpacity * 0.62));
        }

        ent.worldX = lx + recoilX;
        ent.worldY = ly + recoilY;
        ent.worldAngle = la;
    }

    /**
     * Step 1 of each frame: updates prediction, camera, aim, and world transforms
     * BEFORE input packets are sent so mouse world coordinates are 0 frames stale.
     */
    public prepareFrame(
        state: WorldState,
        viewW: number,
        viewH: number,
        now: number,
        dtSec: number,
        inputCtx?: FrameInputContext
    ): void {
        this.viewW = viewW;
        this.viewH = viewH;
        this.frameStamp++;
        const dtMs = Math.min(1000.0, Math.max(0.0, dtSec * 1000.0));

        const list = state.entityList;
        const count = list.length;

        // 1. Reset child lists & link children / classify roots
        const renderFirstRoots = this.renderFirstRoots;
        const normalRoots = this.normalRoots;
        const minimapEntities = this.minimapEntities;
        renderFirstRoots.length = 0;
        normalRoots.length = 0;
        minimapEntities.length = 0;
        this.overlays.beginFrame();

        for (let i = 0; i < count; i++) {
            list[i].childrenBelow.length = 0;
            list[i].childrenAbove.length = 0;
        }

        // f193/f897: upper siblings follow creation order, not zIndex. Use Map order here;
        // swap-removing an unrelated entity from entityList must not reorder the siblings.
        for (const e of state.entities.values()) {
            const isObj = (e.mask & ComponentBit.Physics) !== 0 && (e.mask & ComponentBit.Position) !== 0;
            if (!isObj) continue;
            this.overlays.include(e);

            if ((e.physFlags & PhysicsFlags.showsOnMap) !== 0) {
                minimapEntities.push(e);
            }

            if (e.parentKey !== 0) {
                const p = state.entities.get(e.parentKey);
                if (p) {
                    const children = (e.styleFlags & StyleFlags.showsAboveParent) ? p.childrenAbove : p.childrenBelow;
                    children.push(e);
                    continue;
                }
            }
            if ((e.styleFlags & StyleFlags.renderFirst) !== 0) {
                renderFirstRoots.push(e);
            } else {
                normalRoots.push(e);
            }
        }

        // 2. Step own-tank movement prediction (exact WASM Func 982 / 470 / 980)
        const cam = state.camera;
        const player = state.getPlayer();
        const selfPlayerKey = cam ? cam.playerKey : 0;

        // Interpolating a teleport would drag tank and camera across the map for 100 ms
        const gap = player ? Math.hypot(player.x - player.evalX(now), player.y - player.evalY(now)) : 0;
        // A tank that is driven by its recoil can have gaps as wide, but they grow from one update to the next
        const teleported = gap > TELEPORT_DISTANCE && gap > 2 * this.ownGap;
        if (teleported) player!.snapPosition();
        this.ownGap = teleported ? 0 : Math.max(gap, this.ownGap * Math.pow(0.95, dtMs / FRAME_MS_60));

        const usePredPos =
            inputCtx !== undefined &&
            this.predictor.step(state, player, inputCtx.flags, inputCtx.pingMs, now, dtSec, inputCtx.move);

        // Player anchor position for camera & aim
        let playerPosX = 0;
        let playerPosY = 0;
        if (player) {
            if (usePredPos) {
                playerPosX = this.predictor.x;
                playerPosY = this.predictor.y;
            } else {
                playerPosX = player.evalX(now);
                playerPosY = player.evalY(now);
            }
        }

        // 3. The own tank is the centre of the screen. A free camera (skill, death screen) glides to its target
        // instead, by time; the FOV takes a 5% step per rendered frame (f980).
        const frames60 = dtMs / FRAME_MS_60;
        const posAlpha = clamp01(1.0 - Math.pow(0.9, frames60));

        if (cam) {
            const targetFov = cam.fov || 0.35;
            const useCoords = player === null || (cam.cameraFlags & CameraFlags.usesCameraCoords) !== 0;
            const targetX = useCoords ? cam.cameraX : playerPosX;
            const targetY = useCoords ? cam.cameraY : playerPosY;
            const playerKey = useCoords ? 0 : selfPlayerKey;
            const acquired = playerKey !== 0 && playerKey !== this.cameraPlayerKey;

            if (playerKey !== 0) {
                // During a dash the tank leaps ahead and the camera follows
                const isTrailing = usePredPos && !isReducedMotion();
                this.camX = isTrailing ? targetX - this.predictor.trailX : targetX;
                this.camY = isTrailing ? targetY - this.predictor.trailY : targetY;
            } else {
                this.camX = Math.fround(this.camX + (targetX - this.camX) * posAlpha);
                this.camY = Math.fround(this.camY + (targetY - this.camY) * posAlpha);
            }
            if (!this.camInitialized) this.camFov = targetFov;
            else if (acquired) this.camFov = 1.3 * targetFov;
            const fovAlpha = clamp01(1.0 - Math.pow(0.95, frames60));
            this.camFov = Math.fround(this.camFov + (targetFov - this.camFov) * fovAlpha);
            this.camInitialized = true;
            this.cameraPlayerKey = playerKey;
        }

        // Exact WASM leader arrow position smoothing (Func 980 ops 12131..12195)
        const arena = state.arena;
        if (arena) {
            const edges = this.arenaEdges;
            const edgeAlpha = clamp01(1.0 - Math.pow(0.8, frames60));
            edges.left = Math.fround(edges.left + (arena.leftX - edges.left) * edgeAlpha);
            edges.top = Math.fround(edges.top + (arena.topY - edges.top) * edgeAlpha);
            edges.right = Math.fround(edges.right + (arena.rightX - edges.right) * edgeAlpha);
            edges.bottom = Math.fround(edges.bottom + (arena.bottomY - edges.bottom) * edgeAlpha);
        }
        const blendAlpha = 1 - Math.pow(0.95, frames60);
        this.gridBlend = Math.fround(this.gridBlend + ((cam ? 1 : 0) - this.gridBlend) * blendAlpha);
        if (arena) {
            if ((arena.arenaFlags & ArenaFlags.showsLeaderArrow) === 0) {
                this.leaderInitialized = false;
            } else if (!this.leaderInitialized) {
                this.smoothLeaderX = arena.leaderX;
                this.smoothLeaderY = arena.leaderY;
                this.leaderInitialized = true;
            } else {
                this.smoothLeaderX = this.smoothLeaderX * (1.0 - posAlpha) + arena.leaderX * posAlpha;
                this.smoothLeaderY = this.smoothLeaderY * (1.0 - posAlpha) + arena.leaderY * posAlpha;
            }
        }

        // Exact WASM viewport scale (Func 980 ops 6988..7004)
        const baseScale = Math.max(viewW / 1920.0, viewH / 1080.0);
        this.uiScale = Math.max(0.65, Math.min(1.5, baseScale));
        this.scale = baseScale * Math.max(0.05, this.camFov);
        this.targetScale = baseScale * Math.max(0.05, cam ? cam.fov || 0.35 : this.camFov);

        // 4. Exact WASM 0ms own-tank aim prediction (Func 786)
        let usePredAim = false;
        let predAimAngle = 0;
        if (
            this.config.predictAim &&
            inputCtx !== undefined &&
            player !== null &&
            player.opacity > 0.01 &&
            cam !== null &&
            cam.movementSpeed > 0.01
        ) {
            if (inputCtx.autoSpin || inputCtx.aimAngle !== undefined) {
                usePredAim = true;
                predAimAngle = inputCtx.autoSpin ? inputCtx.autoSpinAngle : inputCtx.aimAngle!;
            } else {
                const mouseWorldX = this.camX + (inputCtx.mouseScreenX - viewW * 0.5) / this.scale;
                const mouseWorldY = this.camY + (inputCtx.mouseScreenY - viewH * 0.5) / this.scale;
                const dx = mouseWorldX - playerPosX;
                const dy = mouseWorldY - playerPosY;
                if (dx * dx + dy * dy > 1e-4) {
                    usePredAim = true;
                    predAimAngle = Math.atan2(dy, dx);
                }
            }
        }

        // 5. Resolve all world transforms once.
        const stamp = this.frameStamp;
        for (let i = 0; i < count; i++) {
            const e = list[i];
            if ((e.mask & ComponentBit.Position) !== 0) {
                this.resolveWorldTransform(
                    e,
                    state,
                    now,
                    stamp,
                    selfPlayerKey,
                    usePredPos,
                    usePredAim,
                    predAimAngle
                );
            }
        }
    }

    private setDrawCamera(player: ClientEntity | null, now: number): void {
        this.drawCamX = this.camX;
        this.drawCamY = this.camY;
        if (!player || isReducedMotion()) return;
        const radius = player.shakeRadius(now);
        if (radius <= 0.01) return;
        const angle = Math.random() * PI2, distance = Math.sqrt(Math.random()) * radius;
        this.drawCamX += Math.cos(angle) * distance;
        this.drawCamY += Math.sin(angle) * distance;
    }

    public get isGroundRecovering(): boolean {
        return this.zoneGround.isRecovering || this.spiralGround.isRecovering;
    }

    private syncRenderContext(ctx: CanvasRenderingContext2D): void {
        checkCanvasContext(ctx);
        const ep = canvasEpoch();
        if (this.renderEpoch === ep) return;
        this.renderEpoch = ep;
        if (this.mainTarget) invalidateStyle(this.mainTarget.style);
        if (this.gridTile) {
            releaseCanvasBacking(this.gridTile.canvas);
            this.gridTile = null;
        }
        this.discardRingSprites();
        this.discardMinimapStatic();
        this.gridPattern = null;
        this.gridTarget = null;
        this.gridEpoch = ep;
        ctx.lineJoin = "round";
        ctx.lineCap = "round";
        ctx.globalAlpha = 1;
        ctx.globalCompositeOperation = "source-over";
    }

    public render(
        ctx: CanvasRenderingContext2D,
        state: WorldState,
        viewW: number,
        viewH: number,
        dpr: number,
        now: number,
        dtSec: number,
        inputCtx?: FrameInputContext,
        alreadyPrepared = false
    ): void {
        const tStart = performance.now();
        this.frameNow = now;
        this.frameState = state;
        this.syncRenderContext(ctx);
        if (!alreadyPrepared) {
            this.prepareFrame(state, viewW, viewH, now, dtSec, inputCtx);
        }
        this.textCache.beginFrame();
        const canvasPixels = ctx.canvas ? ctx.canvas.width * ctx.canvas.height : Math.trunc(viewW * dpr) * Math.trunc(viewH * dpr);
        this.mobSprites.beginFrame(canvasPixels);
        this.shotSprites.beginFrame(Math.trunc(canvasPixels * 0.5));
        if (this.paintVersion !== this.palette.version || this.paintSoftStroke !== this.config.strokeSoftColor) {
            this.paintVersion = this.palette.version;
            this.paintSoftStroke = this.config.strokeSoftColor;
            const prefix = `${this.paintVersion}:${this.paintSoftStroke ? 1 : 0}:`;
            this.paintNormal = `${prefix}0`;
            this.paintInvinc = `${prefix}1`;
        }
        this.setDrawCamera(state.getPlayer(), now);

        const scale = this.scale;
        const arena = state.arena;

        const halfWorldW = (viewW * 0.5) / scale;
        const halfWorldH = (viewH * 0.5) / scale;
        const visMinX = this.drawCamX - halfWorldW;
        const visMaxX = this.drawCamX + halfWorldW;
        const visMinY = this.drawCamY - halfWorldH;
        const visMaxY = this.drawCamY + halfWorldH;

        // 1–2. Opaque background and the reference's backing-pixel grid tile, or the ground of the zone / Spiral island.
        const spiralRoom = isSpiralRoom(state);
        if (!spiralRoom && this.wasSpiralRoom) {
            this.wasSpiralRoom = false;
            this.spiralGround.clear();
        }
        const zoneTheme = spiralRoom ? null : getZoneTheme(state.serverGamemode);
        const mobScene = Boolean(zoneTheme || spiralRoom);

        // Unclipped identity clearRect triggers Blink's CheckOverdraw / WillOverwriteCanvas optimization,
        // avoiding Copy-On-Write texture copies from the previous frame's front buffer.
        if (ctx.canvas && ctx.canvas.width > 0 && ctx.canvas.height > 0) {
            ctx.setTransform(1, 0, 0, 1, 0, 0);
            ctx.globalCompositeOperation = "source-over";
            ctx.globalAlpha = 1;
            ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);
        }
        ctx.imageSmoothingEnabled = !this.perf.softwareRenderer;
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        if (spiralRoom) {
            this.wasSpiralRoom = true;
            requestZonesPack();
            const half = arena ? Math.max(arena.rightX - arena.leftX, arena.bottomY - arena.topY) * 0.5 : SPIRAL_ARENA_HALF;
            const arenaHalf = half > 0 ? half : SPIRAL_ARENA_HALF;
            paintSpiralGroundFallback(ctx, viewW, viewH, this.drawCamX, this.drawCamY, this.scale, arenaHalf);
            this.spiralGround.draw(
                ctx,
                {
                    camX: this.drawCamX,
                    camY: this.drawCamY,
                    width: viewW * dpr,
                    height: viewH * dpr,
                    scale: this.scale * dpr,
                    targetScale: this.targetScale * dpr,
                },
                arenaHalf
            );
            ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        } else if (zoneTheme) {
            this.drawZoneGround(ctx, state, zoneTheme, viewW, viewH, dpr, now);
        } else if (
            !this.config.showGrid ||
            this.config.solidBackground ||
            !this.drawGrid(ctx, viewW, viewH, dpr, this.palette.background, "#000000", this.palette.gridBaseAlpha)
        ) {
            ctx.fillStyle = this.palette.background;
            ctx.fillRect(0, 0, viewW, viewH);
        }
        // 3. Dimmed out-of-bounds arena border (a zone has walls all around; Spiral has its island sea border)
        if (arena && !zoneTheme && !spiralRoom) {
            const { left, top, right, bottom } = this.arenaEdges;
            const x0 = Math.max(0, Math.min(viewW, (left - this.drawCamX) * scale + viewW * 0.5));
            const x1 = Math.max(x0, Math.min(viewW, (right - this.drawCamX) * scale + viewW * 0.5));
            const y0 = Math.max(0, Math.min(viewH, (top - this.drawCamY) * scale + viewH * 0.5));
            const y1 = Math.max(y0, Math.min(viewH, (bottom - this.drawCamY) * scale + viewH * 0.5));

            ctx.fillStyle = this.palette.border;
            ctx.globalAlpha = this.palette.borderAlpha;
            // Match f980's four non-overlapping rectangles, including its corner ownership.
            if (x0 > 0 && viewH > y0) ctx.fillRect(0, y0, x0, viewH - y0);
            if (y0 > 0) ctx.fillRect(0, 0, x1, y0);
            if (x1 < viewW && y1 > 0) ctx.fillRect(x1, 0, viewW - x1, y1);
            if (y1 < viewH) ctx.fillRect(x0, y1, viewW - x0, viewH - y1);
            ctx.globalAlpha = 1;
        }

        // 4. Sort roots by zIndex
        const renderFirstRoots = this.renderFirstRoots;
        const normalRoots = this.normalRoots;

        sortByDrawOrder(renderFirstRoots);
        sortByDrawOrder(normalRoots);

        ctx.lineJoin = "round";
        ctx.lineCap = "round";
        const target = this.mainTarget ??= { ctx, style: { fill: "", stroke: "", lineWidth: -1, alpha: -1 }, scale: 1, originX: 0, originY: 0 };
        target.ctx = ctx;
        target.scale = scale * dpr;
        target.originX = (viewW * 0.5 - this.drawCamX * scale) * dpr;
        target.originY = (viewH * 0.5 - this.drawCamY * scale) * dpr;
        invalidateStyle(target.style);

        let visibleCount = 0;
        const pad = 260;
        const cullMinX = visMinX - pad;
        const cullMaxX = visMaxX + pad;
        const cullMinY = visMinY - pad;
        const cullMaxY = visMaxY + pad;

        // Pass A: renderFirst entities (Team Bases)
        for (let i = 0; i < renderFirstRoots.length; i++) {
            const e = renderFirstRoots[i];
            if (this.isCulled(e, cullMinX, cullMaxX, cullMinY, cullMaxY)) continue;
            visibleCount += this.drawRootEntity(target, e, now);
        }

        const map = zoneTheme ? zoneMap(zoneTheme.id) : null;
        const sweepRange = zoneTheme && map ? map.boss.radius : spiralRoom ? 2600 : 0;

        // Single classification & culling pass over normalRoots: computes mobTag/shotOf once per root
        // and populates reusable per-pass lists with zero per-frame array allocations.
        const visibleNormalRoots = this.visibleNormalRoots;
        const visibleNormalMobs = this.visibleNormalMobs;
        const visibleNormalShots = this.visibleNormalShots;
        const wallBoxes = this.wallBoxes;
        const telegraphRoots = this.telegraphRoots;
        const prismRoots = this.prismRoots;
        const mimicRoots = this.mimicRoots;
        const exposedRoots = this.exposedRoots;
        visibleNormalRoots.length = 0;
        visibleNormalMobs.length = 0;
        visibleNormalShots.length = 0;
        this.glowIndices.length = 0;
        this.programGrounds.length = 0;
        wallBoxes.length = 0;
        telegraphRoots.length = 0;
        prismRoots.length = 0;
        mimicRoots.length = 0;
        exposedRoots.length = 0;
        for (let l = 0; l < GROUND_LAYERS.length; l++) this.groundLayerBuckets[l].length = 0;
        this.groundLayerMobs.length = 0;
        let hasGround = false;

        for (let i = 0; i < normalRoots.length; i++) {
            const e = normalRoots[i];
            const isWall = (e.physFlags & PhysicsFlags.isSolidWall) !== 0;
            if (isWall && e.sides === 2) wallBoxes.push(e);

            const hasName = e.name.length > 0;
            const hiddenName = hasName && (e.nameFlags & NameFlags.hiddenName) !== 0;
            const mob = hiddenName ? mobTag(e) : null;
            const shot = shotOf(e);

            // Ground layers (expedition & spiral only)
            if (mobScene && hiddenName && e.renderOpacity > 0.02) {
                if (mob) {
                    const around = mobBody(mob.kind, mob.action, mob.rarity).around;
                    if (around) {
                        const r = typeof around.radius === "function" ? around.radius(e.renderSize) : (around.radius ?? e.renderSize);
                        const gr = r * 1.1;
                        if (e.worldX + gr >= visMinX && e.worldX - gr <= visMaxX && e.worldY + gr >= visMinY && e.worldY - gr <= visMaxY) {
                            this.groundLayerBuckets[0].push(e);
                            this.groundLayerMobs.push(mob);
                            hasGround = true;
                        }
                    }
                } else if (e.name.charCodeAt(0) === 103 /* 'g' */ && e.name.startsWith("ground:")) {
                    for (let l = 1; l < GROUND_LAYERS.length; l++) {
                        if (e.name.startsWith(GROUND_LAYERS[l])) {
                            const gr = (l === 4 || l === 5 ? Math.max(e.renderSize * 1.1, e.renderSize + 120) : Math.max(e.renderSize, e.renderWidth) * (l === 11 ? PLANTED_SPEAR.reach : 1.1)) + 40;
                            if (e.worldX + gr >= visMinX && e.worldX - gr <= visMaxX && e.worldY + gr >= visMinY && e.worldY - gr <= visMaxY) {
                                this.groundLayerBuckets[l].push(e);
                                hasGround = true;
                            }
                            break;
                        }
                    }
                }
            }

            // Prisms (expedition & spiral only)
            if (mobScene && e.renderOpacity > 0.02) {
                if ((mob?.kind === "prism" && mob.action) || (hiddenName && e.sides === 0 && (e.name === "ground:pit:bend" || e.name.startsWith("ground:pit:prism:") || e.name === "ground:pit:beam"))) {
                    prismRoots.push(e);
                }
            }

            // Telegraphs & ground weapon effects (cull localized effects outside viewport)
            if (hiddenName && !e.sides && e.name.startsWith("ground:program:")) {
                if (!this.isCulledWithMob(e, mob, cullMinX, cullMaxX, cullMinY, cullMaxY)) this.programGrounds.push(e);
                continue;
            }
            const isGroundTel = hiddenName && e.name.charCodeAt(0) === 103 /* 'g' */ && (
                e.name === "ground:storm:wind" || e.name === "ground:storm:pin" ||
                e.name.startsWith("ground:pit:") || e.name.startsWith("ground:frozen:") ||
                e.name.startsWith("ground:forge:") || e.name.startsWith("ground:spiral:") ||
                e.name.startsWith("ground:anthill:") || e.name.startsWith("ground:pyramid:") ||
                e.name.startsWith("ground:case:")
            );
            const isLiveAura = (shot === "sunflare" || shot === "voltpulse" || (shot === "rimewheel" && (e.styleFlags & StyleFlags.isFragment) !== 0) || (shot === "scarabgun" && e.renderWidth > 0))
                && (e.styleFlags & StyleFlags.isVisible) !== 0 && e.renderOpacity > 0.05;
            const isMobTel = mob !== null && TELEGRAPH_ACTIONS.has(mob.action);
            if (isGroundTel || isLiveAura || isMobTel) {
                const unculled = isGroundTel && (
                    e.name.startsWith("ground:pit:curve:") ||
                    e.name.startsWith("ground:pit:wave:track") ||
                    e.name.startsWith("ground:pit:wave:course") ||
                    e.name.startsWith("ground:forge:slag") ||
                    e.name.startsWith("ground:case:hydro")
                );
                if (unculled) {
                    telegraphRoots.push(e);
                } else {
                    const tr = mob?.action === "sector"
                        ? sweepRange + 80
                        : Math.max(e.renderSize * 3 + 900, e.renderWidth * 2 + 900, 1400);
                    if (e.worldX + tr >= visMinX && e.worldX - tr <= visMaxX && e.worldY + tr >= visMinY && e.worldY - tr <= visMaxY) {
                        telegraphRoots.push(e);
                    }
                }
            }

            // Mimics in ground drops
            if (zoneTheme && mob?.disguise && e.renderOpacity > 0.02) {
                mimicRoots.push(e);
            }

            // Expedition walls are drawn seamlessly as connected rounded polygons above (no rectangle seams).
            if (zoneTheme && isWall) continue;
            if (this.isCulledWithMob(e, mob, cullMinX, cullMaxX, cullMinY, cullMaxY)) continue;

            if (hiddenName && e.name.startsWith("glow:") && e.name !== "glow:faint" && e.sides > 0 && (e.styleFlags & StyleFlags.isVisible)) {
                this.glowIndices.push(visibleNormalRoots.length);
            }
            visibleNormalRoots.push(e);
            visibleNormalMobs.push(mob);
            visibleNormalShots.push(shot);
            if (mobScene && mob?.action === "exposed") exposedRoots.push(e);
        }

        const walls = this.frameWalls;
        walls.outline = map?.walls ?? null;
        walls.domes = map?.domeGrid;
        walls.boxes = wallBoxes;
        const crowdLevel = this.updateCrowdLevel(visibleNormalRoots.length);
        const selfPlayerKey = state.camera ? state.camera.playerKey : 0;
        const selfEntForSeam = state.getPlayer();
        const nearSeam = zoneTheme && map
            ? findNearestSeam(zoneTheme.id, map.width, selfEntForSeam ? selfEntForSeam.worldX : this.drawCamX, selfEntForSeam ? selfEntForSeam.worldY : this.drawCamY,
                Math.max(viewW, viewH) * .5 / scale)
            : null;

        if (nearSeam) {
            const { side } = nearSeam, onRoad = onSeamRoad(zoneTheme!.id, side, selfEntForSeam?.worldX ?? this.drawCamX, selfEntForSeam?.worldY ?? this.drawCamY);
            // Through a side door the weather closes in within a moment
            this.seamPresence = this.seamShown === side ? this.seamPresence + (Number(onRoad) - this.seamPresence) * (1 - Math.exp(-dtSec / 0.25)) : Number(onRoad);
        }
        this.seamShown = nearSeam?.side;

        this.aboveWeatherRoots.length = 0;
        if (nearSeam) {
            this.aboveWeatherKeys.clear();
            if (selfPlayerKey !== 0) this.aboveWeatherKeys.add(selfPlayerKey);
            const markers = state.squad?.markers;
            if (markers && markers.length > 0) {
                for (let m = 0; m < markers.length; m++) {
                    const mate = markers[m];
                    for (let i = 0; i < visibleNormalRoots.length; i++) {
                        const r = visibleNormalRoots[i];
                        if (r.sides <= 0 || r.sides === 2 || r.renderOpacity <= 0.02 || visibleNormalMobs[i] || (r.name.length > 0 && dummyTag(r))) continue;
                        if (r.name === mate.name && Math.hypot(r.worldX - mate.x, r.worldY - mate.y) < 220) {
                            this.aboveWeatherKeys.add(r.key);
                            break;
                        }
                    }
                }
            }
            for (let i = 0; i < visibleNormalRoots.length; i++) {
                const e = visibleNormalRoots[i];
                if ((e.styleFlags & StyleFlags.isShield) !== 0 && this.aboveWeatherKeys.has(e.ownerKey)) {
                    this.aboveWeatherKeys.add(e.key);
                }
            }
        }

        const isPyramidZone = zoneTheme?.id === "pyramid";
        const selfTeamKey = selfEntForSeam ? selfEntForSeam.teamKey : (state.camera?.teamKey ?? 0);
        const reduced = isReducedMotion();
        this.aboveDarknessRoots.length = 0;

        // Keep fields below warnings and creatures, including under the darkness veil.
        for (let i = 0; i < this.programGrounds.length; i++) {
            const e = this.programGrounds[i];
            const friendly = (selfPlayerKey !== 0 && e.ownerKey === selfPlayerKey) || (selfTeamKey !== 0 && e.teamKey === selfTeamKey);
            ctx.save();
            ctx.setTransform(target.scale, 0, 0, target.scale, e.worldX * target.scale + target.originX, e.worldY * target.scale + target.originY);
            clipGroundCircle(ctx, walls, e, e.renderSize);
            drawProgramGround(ctx, e.name, e.renderSize, this.palette.get(e.color).hex, friendly, this.normalBodyColors, now, e.createdAtMs, scale, reduced, this.shotSprites, this.paintNormal, target.scale);
            ctx.restore();
        }

        // Pass A.5: story objects, ground-plane Beacon circles, VisualEvents (HealPulse, BlastRing), persistent tether beams, hold-deploy preview,
        // Expedition telegraphs & ground drops, and self stealth halo under tanks
        if (zoneTheme && state.story) {
            this.storyObjects.draw(ctx, zoneTheme.id, {
                camX: this.drawCamX,
                camY: this.drawCamY,
                scale,
                width: viewW,
                height: viewH,
                dpr,
            });
            invalidateStyle(target.style);
        }
        if (mobScene && state.squad) {
            if (!isPyramidZone) this.drawBeaconRanges(target, state, visibleNormalRoots, viewW * dpr, viewH * dpr, now, false);
        } else {
            this.beaconField.reset();
        }
        if (state.visualEvents.length || state.programEvents.length) {
            state.pruneVisualEvents(now);
            if (state.programEvents.length) this.programLines.draw(target, state.programEvents, this.normalBodyColors, now, reduced);
            if (!isPyramidZone && state.visualEvents.length) this.drawVisualEvents(target, state, walls, now, false);
        }
        if (zoneTheme) {
            const isFrozen = zoneTheme.id === "frozensea";
            const isForge = zoneTheme.id === "firstforge";
            const isAnthill = zoneTheme.id === "anthill";
            if (hasGround) this.drawMobGround(target, now, isFrozen, isForge);
            this.domeRenderer.draw(target, zoneMap(zoneTheme.id), normalRoots, state.entities, now, state.zone?.closed);
            if (!isPyramidZone && telegraphRoots.length > 0) {
                this.drawZoneTelegraphs(ctx, telegraphRoots, walls, sweepRange, viewW, viewH, dpr, scale, now, isFrozen, isForge, isAnthill, false);
            }
            if (prismRoots.length > 0) this.drawPrisms(target, prismRoots, walls, now, false);
            if (state.zone && (state.groundDrops.size > 0 || mimicRoots.length > 0)) {
                this.drawZoneDrops(ctx, state, mimicRoots, viewW, viewH, dpr, scale, now);
            }
            invalidateStyle(target.style);
        } else if (spiralRoom) {
            if (hasGround) this.drawMobGround(target, now, true, true);
            if (telegraphRoots.length > 0) this.drawZoneTelegraphs(ctx, telegraphRoots, walls, 2600, viewW, viewH, dpr, scale, now, true, true, false, false, true);
            if (prismRoots.length > 0) this.drawPrisms(target, prismRoots, walls, now, true);
            if (state.groundDrops.size > 0) {
                this.drawZoneDrops(ctx, state, [], viewW, viewH, dpr, scale, now);
            }
            invalidateStyle(target.style);
        }
        if (!mobScene && telegraphRoots.length > 0) this.drawZoneTelegraphs(ctx, telegraphRoots, walls, 0, viewW, viewH, dpr, scale, now);
        if (!isPyramidZone) {
            if (state.tethers.length > 0) {
                this.drawTetherBeams(target, state, walls, now);
            }
            this.drawHoldDeployPreview(target, state, walls, now, inputCtx);
            if (inputCtx) this.drawMortarAim(target, state, inputCtx);
            if (!nearSeam && (state.selfEffectMask & (EFFECT_BIT_BY_ID.stealth | EFFECT_BIT_BY_ID.invisibility)) !== 0) {
                const selfEnt = state.getPlayer();
                if (selfEnt) this.drawSelfStealthHalo(target, selfEnt, (state.selfEffectMask & EFFECT_BIT_BY_ID.invisibility) !== 0);
            }
        }

        // Pass B: regular world entities (own deployables get a crisp outer outline per docs/plan/06-ui.md)
        if (this.glowIndices.length) this.drawProgramRings(target, now, reduced);
        const hasEntityEffects = state.entityEffects.size > 0 || state.selfEffectMask !== 0;
        const hasSelfEffects = state.selfEffects.length > 0;
        const ownFrenzyCount = hasSelfEffects ? (ownFrenzy(state, now)?.stacks ?? 0) : 0;
        const hasAnyElements = state.elements.hasAnyPersistent;
        const markBudget = crowdLevel >= 2 ? 24 : Infinity;
        let drawnSecondaryMarks = 0;
        const drawEntity = (e: ClientEntity, mob: MobTag | null, shot: ShotLook | undefined): number => {
            if (
                selfPlayerKey !== 0 &&
                e.ownerKey === selfPlayerKey &&
                (e.styleFlags & StyleFlags.isDeployable) !== 0 &&
                e.renderOpacity > 0.02
            ) {
                this.drawOwnDeployableOutline(target, e);
            }
            const important = e.key === selfPlayerKey || Boolean(mob?.isBoss) || (e.name.length > 0 && !mob);
            const effMask = hasEntityEffects
                ? ((e.key === selfPlayerKey ? state.selfEffectMask : 0) | (state.entityEffects.get(e.key) ?? 0))
                : 0;
            if (effMask !== 0 && e.renderOpacity > 0.02 && e.sides > 0 && e.sides !== 2) {
                if ((effMask & EFFECT_BIT_BY_ID.poison) !== 0 && (important || drawnSecondaryMarks < markBudget)) {
                    this.drawPoisonAura(target, e, now);
                    if (!important) drawnSecondaryMarks++;
                }
                if ((effMask & EFFECT_BIT_BY_ID.ember) !== 0 && (important || drawnSecondaryMarks < markBudget)) {
                    const baseR = (e.sides >= 3 ? e.renderSize * Math.SQRT2 : e.renderSize) * target.scale;
                    drawEmberBodyMark(target.ctx, e.worldX * target.scale + target.originX, e.worldY * target.scale + target.originY, baseR, target.scale, e.key, clamp01(e.renderOpacity), now, reduced);
                    target.style.identity = false;
                    if (!important) drawnSecondaryMarks++;
                }
            }
            if (hasAnyElements) {
                const elemAuras = state.elements.getAuras(e.key);
                const elemFlags = state.elements.getStatusFlags(e.key);
                const elemShield = state.elements.getShield(e.key);
                if (elemAuras || elemFlags || elemShield) {
                    // Under heavy crowd load, skip rotating aura arcs on small non-boss/non-player targets
                    // while always preserving Frozen shells and Crystallize shields.
                    const rimCalm = reduced || (crowdLevel >= 1 && !important && e.renderSize < (crowdLevel >= 2 ? 68 : 42));
                    drawEntityElementRim(
                        target,
                        e,
                        elemAuras,
                        elemFlags,
                        elemShield,
                        now,
                        rimCalm,
                        (effMask & EFFECT_BIT_BY_ID.phase) !== 0
                    );
                }
            }
            if (zoneTheme && mob?.disguise) return 0;
            const frenzy = e.key === selfPlayerKey && hasSelfEffects
                ? ownFrenzyCount
                : ((effMask & EFFECT_BIT_BY_ID.frenzy) !== 0 ? 3 : 0);
            return (effMask & EFFECT_BIT_BY_ID.phase) !== 0 ? this.drawPhased(target, e)
                : this.drawRootEntity(target, e, now, frenzy, mob, shot);
        };

        for (let i = 0; i < visibleNormalRoots.length; i++) {
            const e = visibleNormalRoots[i];
            if (nearSeam && this.aboveWeatherKeys.has(e.key)) {
                this.aboveWeatherRoots.push(e);
                continue;
            }
            if (isPyramidZone && isAbovePyramidDarkness(e, selfPlayerKey, selfTeamKey)) {
                this.aboveDarknessRoots.push(e);
                continue;
            }
            visibleCount += drawEntity(e, visibleNormalMobs[i], visibleNormalShots[i]);
        }

        // Pass B.2: Pyramid flat two-step darkness veil; warnings, safe lights, Boss, own shots, player and mates draw above it.
        if (isPyramidZone && map) {
            this.pyramidDarkness.draw(
                ctx,
                state,
                normalRoots,
                { camX: this.drawCamX, camY: this.drawCamY, scale, viewW, viewH },
                dpr
            );
            if (state.squad) {
                this.drawBeaconRanges(target, state, visibleNormalRoots, viewW * dpr, viewH * dpr, now, true);
            }
            if (telegraphRoots.length > 0) {
                this.drawZoneTelegraphs(ctx, telegraphRoots, walls, map.boss.radius, viewW, viewH, dpr, scale, now, false, false, false, true);
            }
            invalidateStyle(target.style);
            if (state.visualEvents.length > 0) this.drawVisualEvents(target, state, walls, now, false);
            if (state.tethers.length > 0) this.drawTetherBeams(target, state, walls, now);
            this.drawHoldDeployPreview(target, state, walls, now, inputCtx);
            if (inputCtx) this.drawMortarAim(target, state, inputCtx);
            if ((state.selfEffectMask & (EFFECT_BIT_BY_ID.stealth | EFFECT_BIT_BY_ID.invisibility)) !== 0 && selfEntForSeam) {
                this.drawSelfStealthHalo(target, selfEntForSeam, (state.selfEffectMask & EFFECT_BIT_BY_ID.invisibility) !== 0);
            }
            for (let i = 0; i < this.aboveDarknessRoots.length; i++) {
                const e = this.aboveDarknessRoots[i];
                visibleCount += drawEntity(e, e.name ? mobTag(e) : null, shotOf(e));
            }
        }

        // Pass B.5: foreground VisualEvents (BlinkFlash) above tanks
        if (state.visualEvents.length > 0) {
            this.drawVisualEvents(target, state, walls, now, true);
        }
        const maxBursts = crowdLevel >= 2 ? 8 : crowdLevel >= 1 ? 16 : Infinity;
        drawReactionBursts(
            target,
            state,
            Math.trunc(viewW * dpr),
            Math.trunc(viewH * dpr),
            now,
            reduced,
            nearSeam ? this.weatherFilterBelow : undefined,
            maxBursts
        );

        if (zoneTheme) {
            const tank = state.getPlayer();
            this.shortcutCover.draw(ctx, zoneTheme.id, { l: visMinX, t: visMinY, r: visMaxX, b: visMaxY }, scale * dpr, this.targetScale * dpr,
                tank ? { x: tank.worldX, y: tank.worldY } : null);
            invalidateStyle(target.style);
        }

        if (this.config.showHitboxes) {
            this.drawHitboxes(ctx, visibleNormalRoots, zoneTheme ? zoneMap(zoneTheme.id).shores : null, viewW, viewH, dpr, scale);
            invalidateStyle(target.style);
        }

        // Pass C: Beacon foreground marks (above tanks/barrels, clear of names/HP), f804 nameplates, then f807 health bars.
        if (mobScene && state.squad && this.beaconField.drawMarks(target.ctx)) {
            invalidateStyle(target.style);
        }
        if (mobScene) this.mobLabels.prepare(visibleNormalRoots, state);
        else this.mobLabels.clear();
        const dtMs = Math.min(1000, Math.max(0, dtSec * 1000));
        this.overlays.draw(
            target,
            Math.trunc(viewW * dpr),
            Math.trunc(viewH * dpr),
            state,
            now,
            dtMs,
            dpr,
            this.leaderArrowAvoidTopRight,
            this.mobLabels.pinnedBars,
            nearSeam ? this.weatherFilterBelow : undefined,
            crowdLevel
        );
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.globalAlpha = 1;

        if (mobScene) {
            this.drawZoneForegroundOverlays(ctx, state, exposedRoots, viewW, viewH, dpr, scale, now, Boolean(nearSeam));
        }

        // Pass C.5: Border weather in the world plane; own tank, squad mates and their health bars sit above it.
        if (zoneTheme && map && nearSeam) {
            drawSeamWeather(
                ctx,
                zoneTheme.id,
                map.width,
                nearSeam.side,
                nearSeam.edgeDistance,
                this.drawCamX,
                this.drawCamY,
                scale,
                viewW,
                viewH,
                dpr,
                now,
                isReducedMotion(),
                this.seamPresence
            );
            ctx.lineJoin = "round";
            ctx.lineCap = "round";
            invalidateStyle(target.style);
            if ((state.selfEffectMask & (EFFECT_BIT_BY_ID.stealth | EFFECT_BIT_BY_ID.invisibility)) !== 0 && selfEntForSeam) {
                this.drawSelfStealthHalo(target, selfEntForSeam, (state.selfEffectMask & EFFECT_BIT_BY_ID.invisibility) !== 0);
            }
            for (let i = 0; i < this.aboveWeatherRoots.length; i++) {
                const e = this.aboveWeatherRoots[i];
                const effMask = (e.key === selfPlayerKey ? state.selfEffectMask : 0) | (state.entityEffects.get(e.key) ?? 0);
                if (e.renderOpacity > 0.02 && e.sides > 0 && e.sides !== 2 && (effMask & EFFECT_BIT_BY_ID.poison) !== 0) {
                    this.drawPoisonAura(target, e, now);
                }
                if (e.renderOpacity > 0.02 && e.sides > 0 && e.sides !== 2 && (effMask & EFFECT_BIT_BY_ID.ember) !== 0) {
                    const baseR = (e.sides >= 3 ? e.renderSize * Math.SQRT2 : e.renderSize) * target.scale;
                    drawEmberBodyMark(target.ctx, e.worldX * target.scale + target.originX, e.worldY * target.scale + target.originY, baseR, target.scale, e.key, clamp01(e.renderOpacity), now, reduced);
                    target.style.identity = false;
                }
                const elemAuras = state.elements.getAuras(e.key);
                const elemFlags = state.elements.getStatusFlags(e.key);
                const elemShield = state.elements.getShield(e.key);
                if (elemAuras || elemFlags || elemShield) {
                    drawEntityElementRim(
                        target,
                        e,
                        elemAuras,
                        elemFlags,
                        elemShield,
                        now,
                        isReducedMotion(),
                        (effMask & EFFECT_BIT_BY_ID.phase) !== 0
                    );
                }
                const frenzy = e.key === selfPlayerKey && hasSelfEffects
                    ? ownFrenzyCount
                    : ((effMask & EFFECT_BIT_BY_ID.frenzy) !== 0 ? 3 : 0);
                visibleCount += (effMask & EFFECT_BIT_BY_ID.phase) !== 0 ? this.drawPhased(target, e)
                    : this.drawRootEntity(target, e, now, frenzy);
            }
            drawReactionBursts(
                target,
                state,
                Math.trunc(viewW * dpr),
                Math.trunc(viewH * dpr),
                now,
                isReducedMotion(),
                this.weatherFilterAbove
            );
            this.overlays.draw(
                target,
                Math.trunc(viewW * dpr),
                Math.trunc(viewH * dpr),
                state,
                now,
                dtMs,
                dpr,
                this.leaderArrowAvoidTopRight,
                this.mobLabels.pinnedBars,
                this.weatherFilterAbove
            );
            ctx.setTransform(1, 0, 0, 1, 0, 0);
            this.mobLabels.drawLooseMates(
                ctx,
                { x: this.drawCamX, y: this.drawCamY, scale: scale * dpr, dpr, width: viewW * dpr, height: viewH * dpr },
                this.config.showNames,
                this.config.showHealthBars,
                now
            );
            ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
            ctx.globalAlpha = 1;

            if (selfEntForSeam) {
                const build = state.camera ? state.builds.get(state.camera.tank) ?? null : null;
                healthParts(selfEntForSeam, state, now, this.crossingHealth);
                const snap = this.crossingSnap ?? (this.crossingSnap = {
                    zone: zoneTheme.id,
                    mapWidth: map.width,
                    camX: this.drawCamX,
                    camY: this.drawCamY,
                    scale,
                    build,
                    angle: selfEntForSeam.worldAngle,
                    color: selfEntForSeam.color,
                    size: selfEntForSeam.renderSize || 50,
                    showHealth: selfEntForSeam.healthBarAlpha > 0.01,
                });
                snap.zone = zoneTheme.id;
                snap.mapWidth = map.width;
                snap.camX = this.drawCamX;
                snap.camY = this.drawCamY;
                snap.scale = scale;
                snap.build = build;
                snap.angle = selfEntForSeam.worldAngle;
                snap.color = selfEntForSeam.color;
                snap.size = selfEntForSeam.renderSize || 50;
                snap.showHealth = selfEntForSeam.healthBarAlpha > 0.01;
            }
        }
        // Pass D: Smoothed Leader arrow & Mothership arrows
        this.lastLeaderArrowPos.visible = false;
        if (arena) {
            if ((arena.arenaFlags & ArenaFlags.showsLeaderArrow) !== 0) {
                const pos = this.drawOffscreenArrow(ctx, this.smoothLeaderX, this.smoothLeaderY, "rgba(0,0,0,0.38)", t("hud.leader"));
                if (pos) {
                    this.lastLeaderArrowPos = { x: pos.x, y: pos.y, visible: true };
                }
            }
            for (let i = 0; i < state.teams.length; i++) {
                const team = state.teams[i];
                if ((team.teamFlags & TeamFlags.hasMothership) !== 0) {
                    const tc = this.palette.get(team.teamColor);
                    this.drawOffscreenArrow(ctx, team.mothershipX, team.mothershipY, tc.fill, "");
                }
            }
        }

        const renderMs = performance.now() - tStart;
        const dtMsPerf = Math.max(0, dtSec * 1000);
        const perfAlpha = clamp01(1.0 - Math.pow(0.85, Math.max(0.05, dtMsPerf / FRAME_MS_60)));
        this.perf.renderMs += (renderMs - this.perf.renderMs) * perfAlpha;
        this.perf.frameTimeMs += (dtMsPerf - this.perf.frameTimeMs) * perfAlpha;
        this.perf.visibleEntities = visibleCount;
        this.perf.totalEntities = state.entityList.length;

        this.fpsAccumMs += dtMsPerf;
        this.fpsFrames++;
        this.spritesAccum += this.mobSprites.createdThisFrame + this.shotSprites.createdThisFrame;
        if (this.fpsAccumMs >= 500 && this.fpsAccumMs > 0) {
            this.perf.fps = Number(((this.fpsFrames * 1000) / this.fpsAccumMs).toFixed(1));
            this.perf.spritesPerSec = Number(((this.spritesAccum * 1000) / this.fpsAccumMs).toFixed(1));
            this.fpsAccumMs = 0;
            this.fpsFrames = 0;
            this.spritesAccum = 0;
        }
    }

    /**
     * Continues drifting the full-cover border weather and keeps the own tank visible while a border
     * crossing handoff is in flight (`crossing.active && crossing.side`).
     */
    public renderCrossing(
        ctx: CanvasRenderingContext2D,
        state: WorldState,
        viewW: number,
        viewH: number,
        dpr: number,
        now: number
    ): void {
        const side = state.crossing.side;
        const snap = this.crossingSnap;
        if (!side || !snap || viewW <= 0 || viewH <= 0) return;
        this.frameNow = now;
        this.syncRenderContext(ctx);

        drawSeamWeather(
            ctx,
            snap.zone,
            snap.mapWidth,
            side,
            WEATHER_FULL_COVER,
            snap.camX,
            snap.camY,
            snap.scale,
            viewW,
            viewH,
            dpr,
            now,
            isReducedMotion()
        );

        const devScale = snap.scale * dpr;
        const cx = viewW * 0.5 * dpr;
        const cy = viewH * 0.5 * dpr;
        // Once the state was cleared for the next map its pool reuses these entities
        if (resolveZoneId(state.serverGamemode) !== snap.zone || !state.getPlayer()) this.aboveWeatherRoots.length = 0;
        if (this.aboveWeatherRoots.length > 0 && this.mainTarget) {
            this.mainTarget.ctx = ctx;
            this.mainTarget.scale = devScale;
            this.mainTarget.originX = cx - snap.camX * devScale;
            this.mainTarget.originY = cy - snap.camY * devScale;
            invalidateStyle(this.mainTarget.style);
            ctx.lineJoin = "round";
            ctx.lineCap = "round";
            for (let i = 0; i < this.aboveWeatherRoots.length; i++) {
                this.drawRootEntity(this.mainTarget, this.aboveWeatherRoots[i], now, 0);
            }
        } else {
            ctx.setTransform(1, 0, 0, 1, 0, 0);
            const scaleMul = snap.size / 50;
            if (snap.build) {
                this.crossingSprites.draw(ctx, snap.build, this.palette, cx, cy, devScale * scaleMul, dpr, snap.angle, true, snap.color);
            } else {
                const c = this.palette.get(snap.color);
                ctx.beginPath();
                ctx.arc(cx, cy, snap.size * devScale, 0, PI2);
                ctx.fillStyle = c.fill;
                ctx.fill();
                ctx.lineWidth = 7.5 * devScale;
                ctx.strokeStyle = c.stroke;
                ctx.stroke();
            }
        }

        if (snap.showHealth && this.config.showHealthBars) {
            ctx.setTransform(1, 0, 0, 1, 0, 0);
            ctx.lineCap = "round";
            const half = snap.size * devScale;
            const y = cy + (snap.size + 35) * devScale;
            drawHealthBar(ctx, this.crossingHealth, cx - half, cx + half, y, 16 * devScale, 10 * devScale, this.palette.healthBarBg, this.palette.healthBarFg);
        }
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.globalAlpha = 1;
    }

    /** The ground of a zone with nobody on it, for the home page; `scale` is in CSS pixels per world unit. */
    public drawBackdrop(ctx: CanvasRenderingContext2D, zone: ZoneId, camX: number, camY: number, dpr: number, scale: number): void {
        this.syncRenderContext(ctx);
        const { width, height } = ctx.canvas;
        const theme = ZONE_THEMES[zone];
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.globalAlpha = 1;
        ctx.fillStyle = theme.ground;
        ctx.fillRect(0, 0, width, height);
        const pixels = scale * dpr;
        this.zoneGround.draw(ctx, theme, { camX, camY, width, height, scale: pixels, targetScale: pixels }, -1);
    }

    /** Cached Expedition ground plus the pulsing halo of the active checkpoint. */
    private drawZoneGround(
        ctx: CanvasRenderingContext2D,
        state: WorldState,
        theme: ZoneTheme,
        viewW: number,
        viewH: number,
        dpr: number,
        now: number
    ): void {
        requestZonesPack();
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.globalAlpha = 1;
        if (this.zoneGround.isRecovering) {
            ctx.fillStyle = theme.ground;
            ctx.fillRect(0, 0, viewW, viewH);
        }
        const activeIdx = isSoloZone(theme.id) ? -1 : state.zone?.checkpoint ?? -1;
        this.zoneGround.draw(
            ctx,
            theme,
            {
                camX: this.drawCamX,
                camY: this.drawCamY,
                width: viewW * dpr,
                height: viewH * dpr,
                scale: this.scale * dpr,
                targetScale: this.targetScale * dpr,
            },
            activeIdx,
            state.zone?.open
        );

        const active = zoneMap(theme.id).checkpoints[activeIdx];
        if (active) {
            const pulse = 0.5 + 0.5 * Math.sin(now * 0.004);
            const { scale, x, y } = this.zoneGround.transform;
            ctx.setTransform(scale, 0, 0, scale, x, y);
            ctx.beginPath();
            ctx.arc(active.x, active.y, checkpointRadius + 16 + pulse * 14, 0, PI2);
            ctx.strokeStyle = `rgba(0, 225, 110, ${(0.45 - 0.25 * pulse).toFixed(3)})`;
            ctx.lineWidth = 10;
            ctx.stroke();
        }
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        const player = state.getPlayer();
        this.portals.draw(ctx, zoneMap(theme.id), player && state.isAlive() ? { x: player.worldX, y: player.worldY } : null, now, isReducedMotion(),
            this.textCache, { camX: this.drawCamX, camY: this.drawCamY, scale: this.scale, width: viewW, height: viewH, dpr }, state.squad?.active === true);
    }

    /** The funnels and storms around mobs, and what mobs have left on the ground, under everybody who stands on it. */
    private drawMobGround({ ctx, style, scale, originX, originY }: EntityDrawTarget, now: number, isFrozen = false, isForge = false): void {
        const colors = this.bodyColors(0, false), { width, height } = ctx.canvas;
        ctx.save();
        // Blocks of ice stand on the sand and the mud; each bucket preserves exact layer order without rescanning all roots.
        for (let l = 0; l < GROUND_LAYERS.length; l++) {
            const bucket = this.groundLayerBuckets[l];
            if (bucket.length === 0) continue;
            const layer = GROUND_LAYERS[l];
            const kind = l === 0 ? "" : layer.slice(7);
            for (let i = 0; i < bucket.length; i++) {
                const e = bucket[i];
                const tag = l === 0 ? this.groundLayerMobs[i] : null;
                const around = tag ? mobBody(tag.kind, tag.action, tag.rarity).around : undefined;
                if (l === 0 && !around) continue;
                const radius = typeof around?.radius === "function" ? around.radius(e.renderSize) : (around?.radius ?? e.renderSize);
                const x = e.worldX * scale + originX, y = e.worldY * scale + originY;
                const reach = (l === 4 || l === 5 ? Math.max(radius * 1.1, radius + 120) : radius * (l === 11 ? PLANTED_SPEAR.reach : 1.1)) * scale;
                if (x < -reach || x > width + reach || y < -reach || y > height + reach) continue;
                ctx.globalAlpha = clamp01(e.renderOpacity);
                if (around) {
                    ctx.setTransform(scale, 0, 0, scale, x, y);
                    around.draw(ctx, radius, now, colors);
                    continue;
                }
                const dead = l === 8 ? graveOf(e.name) : null;
                if (dead) {
                    const cos = Math.cos(e.worldAngle) * e.renderSize * scale, sin = Math.sin(e.worldAngle) * e.renderSize * scale;
                    ctx.setTransform(cos, sin, -sin, cos, x, y);
                    drawGrave(ctx, dead, florrMobUnitBorder(e.renderBorderWidth, e.renderSize), now, colors);
                    continue;
                }
                const half = kind === "ice" ? e.renderSize / 2 : e.renderSize;
                if (kind === "crack" || kind === "burn") {
                    const cos = Math.cos(e.worldAngle) * scale, sin = Math.sin(e.worldAngle) * scale;
                    ctx.setTransform(cos, sin, -sin, cos, x, y);
                    const trailWidth = Number(e.name.split(":")[2]);
                    const trail = isFrozen && kind === "crack"
                        ? (zoneFrozenIceTrail(e.renderSize, trailWidth) ?? crackBody(e.renderSize, trailWidth, false))
                        : isForge && kind === "burn" && trailWidth === EXPEDITION.mobMoves.slagladle.width
                            ? (zoneForgeSlagTrail(e.renderSize, trailWidth) ?? crackBody(e.renderSize, trailWidth, true))
                            : isForge && kind === "burn" && trailWidth === EXPEDITION.bossMoves.forgeheart.pour.width
                                ? (zoneForgePourTrail(e.renderSize, trailWidth) ?? crackBody(e.renderSize, trailWidth, true))
                                : crackBody(e.renderSize, trailWidth, kind === "burn");
                    drawMobBody(ctx, trail, e.renderBorderWidth, colors);
                    continue;
                }
                ctx.setTransform(half * scale, 0, 0, half * scale, x, y);
                if (kind === "spear") drawMobBody(ctx, PLANTED_SPEAR, e.renderBorderWidth / half, colors);
                else if (kind === "thorns") drawMobBody(ctx, THORNS[e.key % THORNS.length], e.renderBorderWidth / half, colors);
                else if (kind === "twister") drawMobBody(ctx, SUPER_LOOKS.twister(now), e.renderBorderWidth / half, colors);
                else if (kind === "smoke") drawMobBody(ctx, SUPER_LOOKS.smoke(e.key % 7, now), e.renderBorderWidth / half, colors);
                else drawGroundPatch(ctx, kind, e.renderBorderWidth / half, e.sides === 2, e.key % 7, now, colors, e.name.split(":")[2]);
            }
        }
        ctx.restore();
        invalidateStyle(style);
    }

    /** The beams of Prisms, and where they are about to be. The angle and the width of the mob are those of its beam. */
    private drawPrisms(target: EntityDrawTarget, roots: readonly ClientEntity[], walls: Walls, now: number, spiral = false): void {
        for (const e of roots) {
            const tag = mobTag(e);
            const bend = e.name === "ground:pit:bend";
            const wing = e.sides === 0 && (e.nameFlags & NameFlags.hiddenName) &&
                (bend || e.name.startsWith("ground:pit:prism:") || e.name === "ground:pit:beam");
            if ((!wing && (tag?.kind !== "prism" || !tag.action)) || e.renderOpacity <= 0.02) continue;
            const from = { x: e.worldX, y: e.worldY };
            target.ctx.save();
            const beam = wing ? e.name === "ground:pit:beam" : tag?.action === "beam";
            const right = wing ? e.name.endsWith(":1") : tag?.action === "right";
            const rarity = wing ? 7 : tag!.rarity;
            const baseReach = spiral ? EXPEDITION.prism.reach : mobFarRange(EXPEDITION.prism.reach, rarity);
            if (!beam && !bend) drawPrismSector(target, e, right ? 1 : -1, walls, now, wing ? mobRadius("prism", 7) : e.renderSize, baseReach);
            const length = clearBeam(walls, from.x, from.y, e.worldAngle, wing ? e.renderSize : e.renderWidth);
            const start = bend ? EXPEDITION.species.cluster.radius * .6 : wing ? mobRadius("prism", 7) : e.renderSize;
            if (beam) drawPrismBeam(target, from, e.worldAngle, start, length, this.palette);
            else drawPrismLine(target, from, e.worldAngle, start, length, now);
            target.ctx.restore();
        }
        invalidateStyle(target.style);
    }

    /** Ground-plane mob attack telegraphs (charge lanes, sweep sectors, ice rings) drawn UNDER entities. */
    private drawZoneTelegraphs(
        ctx: CanvasRenderingContext2D,
        roots: readonly ClientEntity[],
        walls: Walls,
        sweepRange: number,
        viewW: number,
        viewH: number,
        dpr: number,
        scale: number,
        now: number,
        isFrozen = false,
        isForge = false,
        isAnthill = false,
        isPyramid = false,
        isSpiral = false
    ): void {
        ctx.save();
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        const state = this.frameState;
        const selfEnt = state?.getPlayer() ?? null;
        const hasSelf =
            selfEnt !== null &&
            selfEnt.renderOpacity > 0.02 &&
            state !== null &&
            state.camera !== null &&
            (state.camera.cameraFlags & CameraFlags.showingDeathStats) === 0;
        const selfPlayerKey = selfEnt?.key ?? 0;
        this.warningBatch.begin(hasSelf, selfEnt ? selfEnt.worldX : 0, selfEnt ? selfEnt.worldY : 0, selfEnt ? selfEnt.renderSize : 0);

        const resolveShotRarity = (ent: ClientEntity, kind: WeaponId): Rarity => {
            if (state && selfPlayerKey !== 0 && ent.ownerKey === selfPlayerKey && state.camera) {
                const ownBuild = state.builds.get(state.camera.tank);
                if (ownBuild) {
                    let best: Rarity = 0, found = false;
                    for (const w of ownBuild.weapons) {
                        if (w.kind === kind && (!found || w.rarity > best)) { best = w.rarity; found = true; }
                    }
                    if (found) return best;
                }
            }
            const owner = state && ent.ownerKey ? state.entities.get(ent.ownerKey) : undefined;
            const scaleFactor = ((owner?.renderSize || 50) / 50);
            const def = WEAPON_BY_ID[kind];
            let bestR: Rarity = 0, bestDiff = Infinity;
            for (let r = 0; r < 8; r++) {
                const b = def.rarities[r]?.barrels[0];
                if (!b) continue;
                const expected = b.width * 0.5 * b.sizeRatio * scaleFactor;
                const diff = Math.abs(ent.renderSize - expected);
                if (diff < bestDiff) { bestDiff = diff; bestR = r as Rarity; }
            }
            return bestR;
        };

        for (let i = 0; i < roots.length; i++) {
            const e = roots[i];
            if (e.name === "ground:storm:wind" && !e.sides && (e.nameFlags & NameFlags.hiddenName)) {
                ctx.save();
                ctx.translate((e.worldX - this.drawCamX) * scale + viewW / 2, (e.worldY - this.drawCamY) * scale + viewH / 2);
                ctx.scale(scale, scale);
                ctx.rotate(e.worldAngle);
                drawWindTunnelGround(ctx, e.renderSize, e.renderWidth, this.palette.get(e.color).hex, this.bodyColors(0, false), now, isReducedMotion());
                ctx.restore();
                continue;
            }
            const pin = e.name === "ground:storm:pin";
            const frozen = e.name.startsWith("ground:frozen:");
            const forge = e.name.startsWith("ground:forge:");
            const spiral = e.name.startsWith("ground:spiral:");
            const anthill = e.name.startsWith("ground:anthill:");
            const pyramid = e.name.startsWith("ground:pyramid:");
            const caseGround = e.name.startsWith("ground:case:");
            const liveShot = e.sides === 1 && (e.styleFlags & StyleFlags.isShield) === 0 ? lookOf(e.styleFlags) : undefined;
            const spiralAura = liveShot === "sunflare" || (liveShot === "rimewheel" && (e.styleFlags & StyleFlags.isFragment) !== 0);
            if (spiralAura && (e.styleFlags & StyleFlags.isVisible) !== 0 && e.renderOpacity > 0.05) {
                const shotRarity = resolveShotRarity(e, liveShot);
                const auraR = liveShot === "rimewheel"
                    ? atRarity(WEAPON_BY_ID.rimewheel, shotRarity).rime!.grindRadius
                    : atRarity(WEAPON_BY_ID.sunflare, shotRarity).flare!.auraRadius;
                ctx.save();
                ctx.translate((e.worldX - this.drawCamX) * scale + viewW / 2, (e.worldY - this.drawCamY) * scale + viewH / 2);
                ctx.scale(scale, scale);
                clipWallCircle96(ctx, walls, e.worldX, e.worldY, auraR + 4);
                ctx.globalAlpha = e.renderOpacity;
                drawSpiralLiveAura(ctx, liveShot, e.renderWidth, this.palette.get(e.color).hex, this.bodyColors(0, false), now, isReducedMotion(), auraR);
                ctx.restore();
            }
            if (liveShot === "scarabgun" && e.renderWidth > 0 && (e.styleFlags & StyleFlags.isVisible) !== 0 && e.renderOpacity > 0.05) {
                const auraR = atRarity(WEAPON_BY_ID.scarabgun, resolveShotRarity(e, "scarabgun")).scarab!.blastRadius;
                ctx.save();
                ctx.translate((e.worldX - this.drawCamX) * scale + viewW / 2, (e.worldY - this.drawCamY) * scale + viewH / 2);
                ctx.scale(scale, scale);
                clipWallCircle96(ctx, walls, e.worldX, e.worldY, auraR + 4);
                ctx.globalAlpha = e.renderOpacity;
                drawPyramidLiveAura(ctx, e.renderWidth, this.palette.get(e.color).hex, this.bodyColors(0, false), auraR);
                ctx.restore();
            }
            if (liveShot === "voltpulse" && (e.styleFlags & StyleFlags.isVisible) !== 0 && e.renderOpacity > 0.05) {
                const auraR = atRarity(WEAPON_BY_ID.voltpulse, resolveShotRarity(e, "voltpulse")).voltpulse!.zapRadius;
                ctx.save();
                ctx.translate((e.worldX - this.drawCamX) * scale + viewW / 2, (e.worldY - this.drawCamY) * scale + viewH / 2);
                ctx.scale(scale, scale);
                clipWallCircle96(ctx, walls, e.worldX, e.worldY, auraR + 4);
                ctx.globalAlpha = e.renderOpacity;
                drawCaseLiveAura(ctx, auraR, e.renderSize, this.palette.get(e.color).hex, this.bodyColors(0, false), now, isReducedMotion());
                ctx.restore();
            }
            if (frozen && !e.sides && (e.nameFlags & NameFlags.hiddenName) && (e.name === "ground:frozen:cable" || e.name === "ground:frozen:anchor" || e.name === "ground:frozen:drill")) {
                ctx.save();
                ctx.translate((e.worldX - this.drawCamX) * scale + viewW / 2, (e.worldY - this.drawCamY) * scale + viewH / 2);
                ctx.scale(scale, scale);
                const teamHex = this.palette.get(e.color).hex;
                const colors = this.bodyColors(0, false);
                if (e.name === "ground:frozen:cable") {
                    ctx.rotate(e.worldAngle);
                    drawFrozenCableGround(ctx, e.renderSize, teamHex, colors);
                } else if (e.name === "ground:frozen:anchor") {
                    drawFrozenAnchorGround(ctx, e.renderSize, teamHex, colors);
                } else {
                    ctx.rotate(e.worldAngle);
                    drawFrozenDrillGround(ctx, e.renderSize, teamHex, colors, now, isReducedMotion());
                }
                ctx.restore();
                continue;
            }
            if (e.name.startsWith("ground:forge:slag") && !e.sides && (e.nameFlags & NameFlags.hiddenName)) {
                ctx.save();
                ctx.translate(viewW / 2 - this.drawCamX * scale, viewH / 2 - this.drawCamY * scale);
                ctx.scale(scale, scale);
                drawForgeSlagTrail(ctx, e.name, e.worldX, e.worldY, e.worldAngle, e.renderSize, e.renderWidth, this.palette.get(e.color).hex, this.bodyColors(0, false), now, isReducedMotion());
                ctx.restore();
                continue;
            }
            if (e.name.startsWith("ground:case:hydro") && !e.sides && (e.nameFlags & NameFlags.hiddenName)) {
                ctx.save();
                ctx.translate(viewW / 2 - this.drawCamX * scale, viewH / 2 - this.drawCamY * scale);
                ctx.scale(scale, scale);
                drawCaseHydroTrail(ctx, e.name, e.worldX, e.worldY, e.worldAngle, e.renderSize, e.renderWidth, this.palette.get(e.color).hex, this.bodyColors(0, false), now, isReducedMotion());
                ctx.restore();
                continue;
            }
            // Queue `ground:pit:*` mob marks into the unified non-stacking layered batch
            if (e.name.startsWith("ground:pit:") && !e.sides && (e.nameFlags & NameFlags.hiddenName)) {
                const wave = e.name.startsWith("ground:pit:wave");
                const arc = wave && (e.name.startsWith("ground:pit:wave:track") || e.name.startsWith("ground:pit:wave:course"));
                let arcW = 0;
                if (arc) {
                    const lastColon = e.name.lastIndexOf(":");
                    const parsedW = lastColon > 15 ? Number(e.name.slice(lastColon + 1)) : NaN;
                    arcW = parsedW > 0 ? parsedW : EXPEDITION.superSkills.iceskiff.width;
                }
                const drumWave = wave && e.name.startsWith("ground:pit:wave:drum");
                const frozenWave = wave && !arc && (isFrozen || e.name.startsWith("ground:pit:wave:full") || e.name.startsWith("ground:pit:wave:in"));
                const forgeWave = isForge && wave;
                const antWave = wave && e.name.startsWith("ground:pit:wave:60");
                const clipR = e.renderSize + (forgeWave || antWave ? 44 : drumWave || frozenWave ? 18 : arc ? 3 + arcW * 0.5 : 3);
                const needClip = hasNearbyWall(walls, e.worldX, e.worldY, clipR);
                if (this.warningBatch.addPitMark(
                    e,
                    e.name,
                    e.worldX,
                    e.worldY,
                    e.worldAngle,
                    e.renderSize,
                    e.renderWidth,
                    needClip,
                    needClip ? this.warningRayClip : null,
                    clipR
                )) {
                    continue;
                }
            }
            const mine = e.name === "ground:frozen:mine" && e.renderWidth > 0;
            if ((pin || frozen || forge || spiral || anthill || pyramid || caseGround) && (!e.sides || mine) && (e.nameFlags & NameFlags.hiddenName)) {
                ctx.save();
                ctx.translate((e.worldX - this.drawCamX) * scale + viewW / 2, (e.worldY - this.drawCamY) * scale + viewH / 2);
                ctx.scale(scale, scale);
                const circle = frozen || pin || spiral || anthill || pyramid || caseGround || e.name === "ground:forge:molten";
                const radius = mine ? atRarity(WEAPON_BY_ID.minelayer, resolveShotRarity(e, "minelayer")).mine!.radius : e.renderSize;
                if (circle) clipGroundCircle(ctx, walls, e, radius);
                if (!circle) ctx.rotate(e.worldAngle);
                if (caseGround) {
                    drawCaseGround(ctx, e.name, radius, e.renderWidth, e.worldAngle, this.palette.get(e.color).hex, this.bodyColors(0, false), now, isReducedMotion());
                } else if (pyramid) {
                    if ((e.styleFlags & StyleFlags.isVisible) !== 0) {
                        drawPyramidGround(ctx, e.name, radius, e.renderWidth, e.worldAngle, this.palette.get(e.color).hex, this.bodyColors(0, false), now, isReducedMotion());
                    }
                } else if (spiral) {
                    drawSpiralGround(ctx, e.name, radius, e.renderWidth, this.palette.get(e.color).hex, this.bodyColors(0, false), now, isReducedMotion());
                } else if (anthill) {
                    drawAnthillGround(ctx, e.name, radius, e.renderWidth, this.palette.get(e.color).hex, this.bodyColors(0, false), now, isReducedMotion());
                } else if (e.name === "ground:forge:molten") {
                    const totalTicks = Math.ceil(WEAPON_BY_ID.cruciblecannon.crucible!.duration * 25);
                    drawForgeMoltenPatch(ctx, radius, e.renderWidth, totalTicks, this.palette.get(e.color).hex, this.bodyColors(0, false), now, isReducedMotion());
                } else if (e.name === "ground:forge:slabWarn") {
                    const delayMs = WEAPON_BY_ID.slabcaster.slab!.delaySec * 1000;
                    const progress = clamp01((now - e.createdAtMs) / Math.max(1, delayMs));
                    drawForgeSlabWarning(ctx, e.renderSize, e.renderWidth, progress, this.palette.get(e.color).hex, this.bodyColors(0, false), isReducedMotion());
                } else if (frozen) {
                    const teamHex = this.palette.get(e.color).hex;
                    const colors = this.bodyColors(0, false);
                    if (mine) {
                        const totalTicks = Math.ceil(WEAPON_BY_ID.minelayer.mine!.delay * 25);
                        drawFrozenMineWarning(ctx, radius, e.renderWidth, totalTicks, teamHex, colors, now, isReducedMotion());
                    } else if (e.name === "ground:frozen:eruption") {
                        const totalTicks = Math.ceil(WEAPON_BY_ID.burrower.drill!.delaySec * 25);
                        drawFrozenEruptionGround(ctx, radius, e.renderWidth, totalTicks, teamHex, colors);
                    } else if (e.name === "ground:frozen:fog") {
                        drawFrozenFogGround(ctx, radius, e.renderWidth, WEAPON_BY_ID.fogcannon.fog!.ticks, teamHex, colors, now, isReducedMotion());
                    }
                } else if (pin) {
                    const totalTicks = Math.ceil(WEAPON_BY_ID.lightningrod.pin!.delaySec * 25);
                    drawStormPinGround(ctx, e.renderSize, e.renderWidth, totalTicks, this.palette.get(e.color).hex, this.bodyColors(0, false), now, isReducedMotion());
                }
                ctx.restore();
                continue;
            }
            const mob = mobTag(e);
            if (!mob) continue;
            const { kind, action } = mob;

            if (action === "sector") {
                this.warningBatch.addActionWarning(
                    WARN_CAT_SHOT,
                    WARN_SHAPE_SECTOR,
                    WARN_SUB_SECTOR_OUTLINE,
                    e.worldX,
                    e.worldY,
                    e.worldAngle,
                    sweepRange,
                    0,
                    EXPEDITION.defender.halfArc,
                    0,
                    sweepRange,
                    false,
                    null
                );
            } else if (action === "snare" || action === "ice") {
                const r = mobReach(kind, e.renderSize, action === "snare" ? EXPEDITION.snarevine.range : EXPEDITION.ice.radius);
                this.warningBatch.addActionWarning(
                    WARN_CAT_CONTROL,
                    WARN_SHAPE_CIRCLE,
                    WARN_SUB_PLAIN,
                    e.worldX,
                    e.worldY,
                    0,
                    r,
                    0,
                    0,
                    0,
                    r,
                    false,
                    null
                );
            } else if (action === "snap" || action === "bite" || action === "burst" || action === "fuse") {
                const baseCircle =
                    action === "snap" ? EXPEDITION.antlion.bite :
                    action === "bite" ? EXPEDITION.mimic.bite :
                    action === "burst" ? EXPEDITION.burrower.radius :
                    EXPEDITION[kind === "barrel" ? "barrel" : "sporecap"].radius;
                const r = mobReach(kind, e.renderSize, baseCircle);
                this.warningBatch.addActionWarning(
                    WARN_CAT_SKILL,
                    WARN_SHAPE_CIRCLE,
                    action === "fuse" ? WARN_SUB_PLAIN : WARN_SUB_SUDDEN,
                    e.worldX,
                    e.worldY,
                    0,
                    r,
                    0,
                    0,
                    0,
                    r,
                    false,
                    null
                );
            } else if (action === "charge" || action === "leap") {
                const far = isSpiral || kind !== "sucker" && kind !== "wraith" && kind !== "triangle" && kind !== "charger" ? 1 : mobChargeScale(mob.rarity);
                const len =
                    action === "leap" ? EXPEDITION.sucker.speed * Math.round(EXPEDITION.sucker.fly * far) :
                    kind === "wraith" ? EXPEDITION.wraith.speed * Math.round(EXPEDITION.wraith.dash * far) :
                    EXPEDITION.charge.speed * Math.round(EXPEDITION.charge.ticks * far);
                const halfW = Math.max(10 / scale, e.renderSize + 4 / scale);
                const segEnd = len > halfW ? len - halfW : halfW;
                let age = -1;
                if (action === "charge") {
                    const warnTicks =
                        kind === "wraith" ? EXPEDITION.wraith.warn :
                        selfEnt ? Math.max(EXPEDITION.charge.warn, Math.floor((e.renderSize + selfEnt.renderSize + EXPEDITION.contact.gap) / EXPEDITION.mobMoves.dodgeSpeed) + 1) :
                        EXPEDITION.charge.warn;
                    age = clamp01((now - e.nameChangedMs) / (warnTicks * 40));
                }
                this.warningBatch.addActionWarning(
                    WARN_CAT_CHARGE,
                    WARN_SHAPE_DASH,
                    WARN_SUB_PLAIN,
                    e.worldX,
                    e.worldY,
                    e.worldAngle,
                    len,
                    halfW * 2,
                    0,
                    halfW,
                    segEnd,
                    false,
                    null,
                    age
                );
            } else if (action === "port" || action === "starboard") {
                const broadside = action === "port" ? -1 : 1;
                const { guns, life, warn } = EXPEDITION.gunboat;
                const shellRadius = mobRadius("shell", mob.rarity);
                const heading = e.worldAngle;
                const fireAngle = heading + broadside * (Math.PI * 0.5);
                const cosF = Math.cos(fireAngle), sinF = Math.sin(fireAngle);
                const cosH = Math.cos(heading), sinH = Math.sin(heading);
                const shotLen = EXPEDITION.ruins.shellSpeed * life + shellRadius;
                const age = clamp01((now - e.nameChangedMs) / (warn * 40));
                for (let g = 0; g < guns.length; g++) {
                    const gun = guns[g];
                    const sx = e.worldX + e.renderSize * (cosF + gun * cosH);
                    const sy = e.worldY + e.renderSize * (sinF + gun * sinH);
                    this.warningBatch.addActionWarning(
                        WARN_CAT_SHOT,
                        WARN_SHAPE_SHOT,
                        WARN_SUB_PLAIN,
                        sx,
                        sy,
                        fireAngle,
                        shotLen,
                        shellRadius * 2,
                        0,
                        0,
                        shotLen,
                        false,
                        null,
                        age
                    );
                }
            }
        }

        if (this.warningBatch.hasAny) {
            this.telCtx = ctx;
            this.telViewW = viewW;
            this.telViewH = viewH;
            this.telDpr = dpr;
            this.telScale = scale;
            this.telNow = now;
            this.telCalm = isReducedMotion();
            this.telFrozen = isFrozen;
            this.telForge = isForge;
            this.telAnthill = isAnthill;
            this.telPyramid = isPyramid;
            const originX = (viewW * 0.5 - this.drawCamX * scale) * dpr;
            const originY = (viewH * 0.5 - this.drawCamY * scale) * dpr;
            this.warningBatch.render(ctx, scale, originX, originY, dpr, this.drawSpecialWarning);
            this.telCtx = null;
        }
        ctx.restore();
    }

    /** Loot as the same flat rarity cells as in the inventory. A name appears only where it covers no other card or name. */
    private drawZoneDrops(
        ctx: CanvasRenderingContext2D,
        state: WorldState,
        mimics: readonly ClientEntity[],
        viewW: number,
        viewH: number,
        dpr: number,
        scale: number,
        now: number
    ): void {
        const tile = Math.max(36, Math.min(54, Math.round(76 * scale)));
        const half = tile * 0.5;
        const self = state.getPlayer();
        const resting: { drop: Pick<Drop, "id" | "kind" | "rarity">; x: number; y: number }[] = [];
        ctx.save();
        const draw = (card: Omit<CardPose, "drop"> & { drop: Pick<Drop, "id" | "kind" | "rarity"> }): void => {
            const x = (card.x - this.drawCamX) * scale + viewW * 0.5;
            const y = (card.y - this.drawCamY) * scale + viewH * 0.5;
            if (x < -80 || x > viewW + 80 || y < -80 || y > viewH + 80) return;
            const cos = Math.cos(card.angle) * card.scale * dpr;
            const sin = Math.sin(card.angle) * card.scale * dpr;
            ctx.globalAlpha = card.alpha;
            ctx.setTransform(cos, sin, -sin, cos, x * dpr, y * dpr);
            const sprite = renderBarrelTileSprite(card.drop.kind, card.drop.rarity as Rarity, this.palette, tile, dpr);
            ctx.drawImage(sprite, -half, -half, tile, tile);
            if (card.onGround) resting.push({ drop: card.drop, x, y });
        };
        state.groundDrops.forEach(now, self ? { x: self.worldX, y: self.worldY } : null, draw);
        for (const e of mimics) {
            const { disguise, rarity } = mobTag(e)!;
            // Other than a drop it never moves, and every few seconds it opens a crack
            draw({ drop: { id: e.key, kind: disguise!, rarity }, x: e.worldX, y: e.worldY, scale: 1, angle: e.worldAngle, alpha: clamp01(e.renderOpacity), onGround: true });
            const age = (now + e.key * 977) % MIMIC_PEEK.every, gap = age < MIMIC_PEEK.open ? 0.15 * Math.sin(age / MIMIC_PEEK.open * Math.PI) : 0;
            if (gap <= 0) continue;
            // In the transform of the card just drawn, which spans one unit from its middle
            ctx.scale(half, half);
            ctx.fillStyle = "#3a1f33";
            ctx.fillRect(-0.92, -gap, 1.84, 2 * gap);
            ctx.fillStyle = "#ffffff";
            ctx.beginPath();
            for (let i = 0; i < 6; i++) for (const side of [-1, 1]) {
                ctx.moveTo(-0.9 + i * 0.3, side * gap);
                ctx.lineTo(-0.75 + i * 0.3, side * gap * 0.1);
                ctx.lineTo(-0.6 + i * 0.3, side * gap);
            }
            ctx.fill();
        }

        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.globalAlpha = 1;
        const hud = this.leaderArrowAvoidTopRight;
        const taken = resting.map(({ x, y }) => ({ left: x - half, right: x + half, top: y - half, bottom: y + half }));
        if (hud && hud.left > 0) taken.push({ left: hud.left, right: viewW, top: 0, bottom: hud.bottom });
        // The rarest first: it keeps its name when there is no room for all
        resting.sort((a, b) => b.drop.rarity - a.drop.rarity || a.drop.id - b.drop.id);
        for (const { drop, x, y } of resting) {
            const name = localizeText(WEAPON_BY_ID[drop.kind].name);
            const text = this.textCache.getOutlined(name, 13 * dpr, rarityTextColor(drop.rarity as Rarity), "#1b2026", 0.27);
            // The bitmap has room around the glyphs, which are centred in it
            const middle = y - half - 11;
            const reach = (text.width / 2 - text.pad) / dpr + 2;
            const box = { left: x - reach, right: x + reach, top: middle - 8, bottom: middle + 8 };
            if (taken.some((b) => box.left < b.right && box.right > b.left && box.top < b.bottom && box.bottom > b.top)) continue;
            taken.push(box);
            ctx.drawImage(text.canvas, Math.round(x * dpr - text.width / 2), Math.round(middle * dpr - text.height / 2));
        }
        ctx.restore();
    }

    /** What the server collides, for players who turn it on: mobs in their rarity colour, tanks and an Expedition map's walls in white. */
    private drawHitboxes(
        ctx: CanvasRenderingContext2D,
        roots: readonly ClientEntity[],
        walls: WallOutline | null,
        viewW: number,
        viewH: number,
        dpr: number,
        scale: number
    ): void {
        ctx.save();
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        if (walls) {
            const halfW = viewW * 0.5 / scale, halfH = viewH * 0.5 / scale;
            ctx.beginPath();
            for (const { ax, ay, bx, by } of walls.edges) {
                if (Math.max(ax, bx) < this.drawCamX - halfW || Math.min(ax, bx) > this.drawCamX + halfW ||
                    Math.max(ay, by) < this.drawCamY - halfH || Math.min(ay, by) > this.drawCamY + halfH) continue;
                ctx.moveTo((ax - this.drawCamX) * scale + viewW * 0.5, (ay - this.drawCamY) * scale + viewH * 0.5);
                ctx.lineTo((bx - this.drawCamX) * scale + viewW * 0.5, (by - this.drawCamY) * scale + viewH * 0.5);
            }
            ctx.lineCap = "round";
            ctx.strokeStyle = "#1b2026";
            ctx.lineWidth = 3.5;
            ctx.stroke();
            ctx.strokeStyle = "#ffffff";
            ctx.lineWidth = 1.75;
            ctx.stroke();
        }
        for (const e of roots) {
            if (e.renderOpacity <= 0.02 || e.sides <= 0 || e.sides === 2) continue;
            const mob = mobTag(e);
            if (mob?.disguise) continue;
            if (!mob && ((e.mask & ComponentBit.Name) === 0 || (e.nameFlags & NameFlags.hiddenName) !== 0)) continue;
            const x = (e.worldX - this.drawCamX) * scale + viewW * 0.5;
            const y = (e.worldY - this.drawCamY) * scale + viewH * 0.5;
            const radius = e.renderSize * scale;
            if (x < -radius || x > viewW + radius || y < -radius || y > viewH + radius) continue;
            ctx.globalAlpha = clamp01(e.renderOpacity);
            ctx.beginPath();
            ctx.arc(x, y, radius, 0, PI2);
            ctx.strokeStyle = "#1b2026";
            ctx.lineWidth = 3.5;
            ctx.stroke();
            ctx.strokeStyle = mob ? RARITIES[mob.rarity].color : "#ffffff";
            ctx.lineWidth = 1.75;
            ctx.stroke();
        }
        ctx.restore();
    }

    /** Exposed rings, then mob and squad mate labels (clipped out of the top-right HUD). */
    private drawZoneForegroundOverlays(
        ctx: CanvasRenderingContext2D,
        state: WorldState,
        roots: readonly ClientEntity[],
        viewW: number,
        viewH: number,
        dpr: number,
        scale: number,
        now: number,
        skipLooseMates = false
    ): void {
        ctx.save();
        const ex = this.leaderArrowAvoidTopRight;
        if (ex && ex.left > 0 && ex.bottom > 0) {
            const exL = Math.max(0, Math.floor(ex.left - 8));
            const exB = Math.min(viewH, Math.ceil(ex.bottom + 8));
            ctx.beginPath();
            ctx.rect(0, 0, viewW, viewH);
            ctx.rect(exL, 0, viewW - exL, exB);
            ctx.clip("evenodd");
        }
        ctx.lineJoin = "round";
        ctx.lineCap = "round";

        for (const e of roots) {
            const mob = mobTag(e);
            if (mob?.action !== "exposed") continue;
            const alpha = clamp01(e.renderOpacity);
            const x = (e.worldX - this.drawCamX) * scale + viewW * 0.5;
            const y = (e.worldY - this.drawCamY) * scale + viewH * 0.5;
            const radius = bodyRadius(e, mob) * scale + Math.max(8, 16 * scale);
            if (alpha <= 0.02 || x < -radius || x > viewW + radius || y < -radius || y > viewH + radius) continue;

            ctx.globalAlpha = alpha;
            ctx.beginPath();
            ctx.arc(x, y, radius, 0, PI2);
            ctx.lineWidth = Math.max(5.5, 11 * scale);
            ctx.strokeStyle = "#6b5006";
            ctx.stroke();
            ctx.lineWidth = Math.max(3, 6.5 * scale);
            ctx.strokeStyle = "#ffe869";
            ctx.stroke();
        }

        ctx.setTransform(1, 0, 0, 1, 0, 0);
        this.mobLabels.draw(
            ctx,
            state,
            { x: this.drawCamX, y: this.drawCamY, scale: scale * dpr, dpr, width: viewW * dpr, height: viewH * dpr },
            this.config.showNames,
            this.config.showHealthBars,
            now,
            skipLooseMates
        );
        ctx.restore();
    }

    /** f980: rasterize a 50×50 tile, then project it at world scale in backing pixels. */
    private drawGrid(
        ctx: CanvasRenderingContext2D,
        viewW: number,
        viewH: number,
        dpr: number,
        background = this.palette.background,
        gridLineColor = "#000000",
        gridBaseAlpha = this.palette.gridBaseAlpha
    ): boolean {
        const scale = Math.fround(this.scale * dpr);
        const step = GRID_STEP * scale;
        const alpha = Math.round(clamp01(gridBaseAlpha * scale * this.gridBlend) * 1024) / 1024;
        const ep = canvasEpoch();
        if (this.gridEpoch !== ep) {
            if (this.gridTile) {
                releaseCanvasBacking(this.gridTile.canvas);
                this.gridTile = null;
            }
            this.gridPattern = null;
            this.gridTarget = null;
            this.gridEpoch = ep;
        }
        if (
            this.gridTarget !== ctx ||
            this.gridScale !== scale ||
            this.gridAlpha !== alpha ||
            this.gridBackground !== background ||
            this.gridLineColor !== gridLineColor
        ) {
            if (!this.gridTile) {
                const tile = createTrackedCanvas(GRID_STEP, GRID_STEP);
                this.gridTile = tile.getContext("2d");
            }
            const tile = this.gridTile;
            if (!tile) return false;
            tile.globalAlpha = 1;
            if (background) {
                tile.fillStyle = background;
                tile.fillRect(0, 0, GRID_STEP, GRID_STEP);
            } else {
                tile.clearRect(0, 0, GRID_STEP, GRID_STEP);
            }
            tile.globalAlpha = alpha;
            tile.strokeStyle = gridLineColor;
            tile.lineWidth = 1 / scale;
            tile.beginPath();
            tile.moveTo(0.5, 0.5);
            tile.lineTo(0.5, GRID_STEP + 0.5);
            tile.moveTo(0.5, 0.5);
            tile.lineTo(GRID_STEP + 0.5, 0.5);
            tile.stroke();
            this.gridPattern = ctx.createPattern(tile.canvas, "repeat");
            this.gridTarget = ctx;
            this.gridScale = scale;
            this.gridAlpha = alpha;
            this.gridBackground = background;
            this.gridLineColor = gridLineColor;
        }
        if (!this.gridPattern) return false;
        const x = viewW * dpr * 0.5 - this.drawCamX * scale;
        const y = viewH * dpr * 0.5 - this.drawCamY * scale;
        const phaseX = ((x % step) + step) % step - step;
        const phaseY = ((y % step) + step) % step - step;
        ctx.setTransform(scale, 0, 0, scale, phaseX, phaseY);
        ctx.fillStyle = this.gridPattern;
        ctx.fillRect(0, 0, viewW * dpr / scale + GRID_STEP, viewH * dpr / scale + GRID_STEP);
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        return true;
    }

    private isCulled(e: ClientEntity, minX: number, maxX: number, minY: number, maxY: number): boolean {
        const mob = e.sides === 2 ? null : mobTag(e);
        return this.isCulledWithMob(e, mob, minX, maxX, minY, maxY);
    }

    private isCulledWithMob(e: ClientEntity, mob: MobTag | null, minX: number, maxX: number, minY: number, maxY: number): boolean {
        const hw = e.sides === 2
            ? Math.max(e.renderSize, e.renderWidth) * 0.5
            : mob ? Math.max(e.renderSize * 1.65, bodyRadius(e, mob)) : e.renderSize * 1.65;
        return (
            e.worldX + hw < minX ||
            e.worldX - hw > maxX ||
            e.worldY + hw < minY ||
            e.worldY - hw > maxY
        );
    }

    /** Resolves the root's effects once; descendants use the same flash until the next frame. */
    private drawRootEntity(target: EntityDrawTarget, e: ClientEntity, now: number, frenzy = 0, preMob?: MobTag | null, preShot?: ShotLook): number {
        const reduceFx = isReducedMotion();
        const rawDmgFlash = clamp01((e.lastDamageMs - now + DAMAGE_FLASH_MS) / DAMAGE_FLASH_MS);
        const rootMob = preMob !== undefined ? preMob : (e.name ? mobTag(e) : null);
        // Under reduced combat animations, soften hit flash (preventing >0.9 blinding white strobes on rapid fire)
        // and suppress rapid 100ms mob strobing while keeping tank spawn invulnerability calmly readable.
        const rootDmgFlash = f32(reduceFx ? rawDmgFlash * (rootMob ? 0.2 : 0.35) : rawDmgFlash);

        // Exact WASM Func 200 ops 1797..1898: 100ms alternating square-wave fill flash
        const calmMobFlash = reduceFx && Boolean(rootMob);
        const flashPeriodMs = reduceFx ? 360.0 : 100.0;
        const rootInvincFlash =
            !calmMobFlash &&
            (e.styleFlags & StyleFlags.isFlashing) !== 0 &&
            (Math.trunc((now - e.flashStartMs) / flashPeriodMs) & 1) !== 0;

        if (frenzy) return this.drawFrenzied(target, e, now, frenzy, rootDmgFlash, rootInvincFlash);
        return this.drawEntityTree(target, e, 0, rootDmgFlash, rootInvincFlash, rootMob, preShot);
    }

    /** A tank with a red and a blue edge; at times it slips apart in strips. */
    private drawFrenzied(target: EntityDrawTarget, e: ClientEntity, now: number, stacks: number, flash: number, invincible: boolean): number {
        const { ctx, style, scale, originX, originY } = target, unit = e.renderSize * scale / 34;
        const { edge, slip, cuts } = frenzyShift(stacks, now, e.key % 997, isReducedMotion());
        for (const [color, side] of [[EDGE_RED, -1], [EDGE_CYAN, 1]] as const) {
            this.flat = color;
            this.drawEntityTree({ ...target, originX: originX + side * edge * unit, originY: originY - side * edge * unit / 4 }, e, 0, 0, false);
        }
        this.flat = null;
        if (!cuts) return this.drawEntityTree(target, e, 0, flash, invincible);
        const x = e.worldX * scale + originX, y = e.worldY * scale + originY, reach = 160 * unit;
        let drawn = 0;
        for (let i = 0; i < 3; i++) {
            // The outer strips reach past the longest barrel
            const top = i ? cuts[i] * unit : -reach, bottom = i < 2 ? cuts[i + 1] * unit : reach;
            ctx.save();
            ctx.setTransform(1, 0, 0, 1, 0, 0);
            ctx.beginPath();
            ctx.rect(x - reach, y + top, 2 * reach, bottom - top);
            ctx.clip();
            drawn = this.drawEntityTree({ ...target, originX: originX + (i % 2 ? slip : -slip) * unit }, e, 0, flash, invincible);
            ctx.restore();
            invalidateStyle(style);
        }
        return drawn;
    }

    /** A phased tank is nothing but its outlines, in one see-through blue. Parts still hide the lines behind them. */
    private drawPhased(target: EntityDrawTarget, e: ClientEntity): number {
        const layer = this.entitySurfaces.begin(e, 0);
        if (!layer) return this.drawEntityTree(target, e, 0, 0, false);
        this.wire = true;
        const drawn = this.drawEntityTree(layer, e, 1, 0, false);
        this.wire = false;
        this.blit(target, layer, PHASE_ALPHA);
        return drawn;
    }

    private blit({ ctx, scale, originX, originY, style }: EntityDrawTarget, layer: NonNullable<ReturnType<EntitySurfaces["begin"]>>, alpha: number): void {
        const blitScale = scale / layer.scale;
        ctx.setTransform(blitScale, 0, 0, blitScale, layer.left * scale + originX, layer.top * scale + originY);
        style.identity = false;
        if (style.alpha !== alpha) ctx.globalAlpha = style.alpha = alpha;
        ctx.drawImage(layer.ctx.canvas, 0, 0, layer.width, layer.height, 0, 0, layer.width, layer.height);
    }

    private drawEntityTree(
        target: EntityDrawTarget,
        e: ClientEntity,
        depth: number,
        rootDmgFlash: number,
        rootInvincFlash: boolean,
        preMob?: MobTag | null,
        preShot?: ShotLook
    ): number {
        let drawn = 0;
        const faint = e.name === "glow:faint" && (e.nameFlags & NameFlags.hiddenName) && e.ownerKey !== 0 && e.ownerKey === this.frameState?.camera?.playerKey;
        const alpha = faint ? e.renderOpacity * .35 : e.renderOpacity;
        const shot = preShot !== undefined ? preShot : shotOf(e);
        if (alpha > 0) {
            // f200: fade the body and its lower passes together. An upper part draws
            // afterwards onto the original destination and keeps its own alpha.
            // Small summons (factory minions, skimmers) bypass per-entity offscreen layers.
            const layer = alpha < 1 && e.childrenBelow.length && !shot && !isSmallSummon(e)
                ? this.entitySurfaces.begin(e, depth)
                : undefined;
            if (layer) {
                drawn += this.drawEntityBody(layer, e, 1, depth + 1, rootDmgFlash, rootInvincFlash, preMob, shot);
                this.blit(target, layer, alpha);
            } else {
                drawn += this.drawEntityBody(target, e, alpha, depth, rootDmgFlash, rootInvincFlash, preMob, shot);
            }
        }

        // f897: upper siblings use the original traversal order, even if the parent is invisible.
        // Training dummies are rendered client-side, so skip legacy server target-ring children if present.
        const above = e.childrenAbove;
        if (above.length > 0 && !(e.name.length > 0 && dummyTag(e))) {
            for (let i = 0; i < above.length; i++) {
                drawn += this.drawEntityTree(target, above[i], depth, rootDmgFlash, rootInvincFlash);
            }
        }
        return drawn;
    }

    private drawEntityBody(
        target: EntityDrawTarget,
        e: ClientEntity,
        alpha: number,
        depth: number,
        rootDmgFlash: number,
        rootInvincFlash: boolean,
        preMob?: MobTag | null,
        preShot?: ShotLook
    ): number {
        let drawn = 0;
        const { flat, wire } = this;
        // f200/f974: below siblings are sorted by renderFirst, then zIndex.
        const below = e.childrenBelow;
        const shot = preShot !== undefined ? preShot : shotOf(e);
        const visible = (e.styleFlags & StyleFlags.isVisible) !== 0 && e.sides > 0 && !((flat || wire) && e.color === ColorId.PoisonGlow) && !(flat && e.styleFlags & StyleFlags.isShield);
        // Legacy 1-barrel small summons (without weapon look) can be drawn as one cached whole-unit sprite.
        const wholeSummon = !shot && visible && !flat && !wire && typeof document !== "undefined" && isSmallSummon(e)
            ? this.legacyMinionBody(e, this.palette.get(e.color).hex)
            : undefined;
        if (!shot && !wholeSummon) {
            if (below.length > 1) sortByDrawOrder(below);
            for (let i = 0; i < below.length; i++) {
                drawn += this.drawEntityTree(target, below[i], depth, rootDmgFlash, rootInvincFlash);
            }
        }

        if (visible) {
            const mob = preMob !== undefined ? preMob : (e.name ? mobTag(e) : null);
            const dummy = mob || !e.name ? null : dummyTag(e);
            const entry = this.palette.get(e.color);
            const body = wholeSummon ?? (typeof shot === "function" ? shot(entry.hex) : mob ? mobBody(mob.kind, mob.action, mob.rarity) : dummy ? dummyBody(dummy.rarity) : e.name.startsWith("pit:") && (e.nameFlags & NameFlags.hiddenName)
                ? this.pitBody(e.name.slice(4), entry.hex)
                : shot && (shot === "splitcore" && (e.styleFlags & StyleFlags.isFragment) !== 0
                    ? splitShardLook(entry.hex)
                    : (e.styleFlags & StyleFlags.isFragment) !== 0 && isSpiralFragmentShot(shot)
                        ? spiralFragmentLook(shot, entry.hex)
                        : (e.styleFlags & StyleFlags.isFragment) !== 0 && isAnthillFragmentShot(shot)
                            ? anthillFragmentLook(shot, entry.hex)
                        : shot === "scarabgun" && (e.styleFlags & StyleFlags.isFragment) !== 0
                            ? pyramidFragmentLook(entry.hex)
                            : shotLook(shot, entry.hex)));
            const barrel = e.sides === 2 && (e.styleFlags & StyleFlags.isShield) === 0 ? lookOf(e.styleFlags) : undefined;
            const isShield = (e.styleFlags & StyleFlags.isShield) !== 0;
            const { ctx, style, scale, originX, originY } = target;
            const tx = e.worldX * scale + originX;
            const ty = e.worldY * scale + originY;

            // Fast path: plain circular bullets (minion/legacy/skill bullets) and rotation-invariant circular shots
            // share cached disc sprites in identity transform, avoiding per-bullet setTransform/arc/fillStyle churn.
            const plainBullet = !body && !isShield && !barrel && !flat && !wire
                && e.sides === 1 && (e.styleFlags & StyleFlags.hasNoDmgIndicator) !== 0
                && e.parentKey === 0 && below.length === 0 && e.childrenAbove.length === 0
                && e.renderSize > 0 && e.renderBorderWidth > 0 && typeof document !== "undefined"
                && !isDendroCoreEntity(e);
            const alignedShot = Boolean(body && !wholeSummon && !mob && !dummy && shot && isAxisAlignedShot(shot)
                && (e.styleFlags & StyleFlags.repairShield) === 0 && e.renderSize > 0);
            if (plainBullet || alignedShot) {
                if (!style.identity) {
                    ctx.setTransform(1, 0, 0, 1, 0, 0);
                    style.identity = true;
                }
                if (style.alpha !== alpha) ctx.globalAlpha = style.alpha = alpha;
                const paint = rootInvincFlash ? this.paintInvinc : this.paintNormal;
                const baseColors = this.bodyColors(0, rootInvincFlash);
                const disc = plainBullet ? this.plainDiscBody(entry.hex) : body!;
                this.shotSprites.drawAligned(ctx, disc, tx, ty, e.renderSize * scale, e.renderBorderWidth / e.renderSize, paint, baseColors, rootDmgFlash);
                if ((e.styleFlags & StyleFlags.isElectrified) !== 0 && !flat && !wire) {
                    this.blitElectrifiedRing(ctx, style, tx, ty, (e.renderSize + e.renderBorderWidth * 0.9) * scale, Math.max(1.2, e.renderBorderWidth * scale * 0.75));
                }
                return drawn + 1;
            }

            style.identity = false;
            if (body) {
                const upright = mob !== null && (mob.kind === "rodder" || (mob.kind === "relay" && mob.action !== "link") || (mob.kind === "icePillar" && mob.action === "") || mob.kind === "antegg" || mob.kind === "nesthole" || mob.kind === "sandglass");
                const spinLeaf = mob?.kind === "shell" && mob.action === "leafshield";
                const size = scale * (shot === "harpoon" ? HARPOON_RADIUS : e.renderSize), angle = dummy || upright ? 0 : shot === "boomerang" ? this.frameNow * 0.022 : shot === "rimewheel" ? (isReducedMotion() ? e.worldAngle : this.frameNow * 0.028) : spinLeaf ? (isReducedMotion() ? e.worldAngle : this.frameNow * 0.016) : e.worldAngle;
                const cos = Math.cos(angle) * size, sin = Math.sin(angle) * size;
                ctx.setTransform(cos, sin, -sin, cos, tx, ty);
            } else if (e.sides === 1 && !isShield) {
                // f200 takes the circle branch before rotation. Keep the resolved
                // angle for children/aim, but don't rotate the rasterized discs.
                ctx.setTransform(scale, 0, 0, scale, tx, ty);
            } else if (e.sides > 2) {
                // f200's float32 basis and center reduce polygon edge drift without a second transform for stroke.
                const angle = f32(e.worldAngle), s = f32(scale);
                const cos = f32(f32(Math.cos(angle)) * s), sin = f32(f32(Math.sin(angle)) * s);
                const x = f32(f32(f32(e.worldX) * s) + f32(originX));
                const y = f32(f32(f32(e.worldY) * s) + f32(originY));
                ctx.setTransform(cos, sin, -sin, cos, x, y);
            } else {
                const cos = Math.cos(e.worldAngle) * scale;
                const sin = Math.sin(e.worldAngle) * scale;
                ctx.setTransform(cos, sin, -sin, cos, tx, ty);
            }
            if (style.alpha !== alpha) ctx.globalAlpha = style.alpha = alpha;

            if (isShield) {
                if (e.name === "ground:forge:slab" && (e.nameFlags & NameFlags.hiddenName)) {
                    drawForgeSlabGround(ctx, e.renderSize, e.renderWidth, e.maxHealth > 0 ? e.renderHealth / e.maxHealth : 1, entry.hex, this.bodyColors(rootDmgFlash, rootInvincFlash));
                } else if (lookOf(e.styleFlags) === "shieldplate") {
                    const plate = shieldPlateLook(e.renderSize, e.renderWidth, e.maxHealth > 0 ? e.renderHealth / e.maxHealth : 1);
                    drawMobBody(ctx, plate, e.renderBorderWidth, this.bodyColors(rootDmgFlash, rootInvincFlash));
                } else {
                    const softStroke = this.config.strokeSoftColor;
                    let fill = entry.fill;
                    let stroke = softStroke ? entry.stroke : this.palette.solidStrokeColor;
                    if (rootDmgFlash > 0) {
                        fill = this.palette.getDamageFlashFill(entry, rootDmgFlash, rootInvincFlash);
                        stroke = this.palette.getDamageFlashStroke(entry, rootDmgFlash, softStroke);
                    } else if (rootInvincFlash) {
                        fill = entry.invincFill;
                    }
                    if (flat) fill = stroke = flat;
                    this.drawShieldShape(ctx, e, fill, stroke, rootDmgFlash > 0);
                }
                invalidateStyle(style);
            } else if (barrel) {
                const frame = barrelFrame(barrel, e.renderSize, e.renderWidth), border = e.renderBorderWidth / frame.scale;
                const base = barrelLook(barrel, frame, (e.styleFlags & StyleFlags.isUnloaded) === 0, wearCodeOfFlags(e.styleFlags),
                    barrel === "etched" ? e.barrelFlags >>> 1 : 0);
                const look = barrel === "overheater" && !flat && !wire ? heatedBarrel(base, e.barrelFlags >>> 1) : base;
                // Some barrels are turned round, for the plain shape to be wide at the back
                if (e.trapezoidDirection) ctx.rotate(-e.trapezoidDirection);
                ctx.scale(frame.scale, frame.scale);
                if (wire) drawBodyLines(ctx, look, border, PHASE_LINE);
                else drawMobBody(ctx, look, border, flat ? { fill: () => flat, outline: () => flat } : this.bodyColors(rootDmgFlash, rootInvincFlash));
                if (barrel === "capacitorgun" && !flat && !wire) {
                    drawCapacitorCells(ctx, frame.size, frame.width, WEAPON_BY_ID.capacitorgun.capacitor!.cells, e.barrelFlags >>> 1);
                } else if (barrel === "cruciblecannon" && !flat && !wire) {
                    drawCrucibleChargeEffect(ctx, frame.size, frame.width, border, (e.barrelFlags >>> 1) / 100, this.frameNow, isReducedMotion());
                } else if (barrel === "overheater" && !flat && !wire) {
                    drawOverheaterSteam(ctx, frame.size, frame.width, border, e.barrelFlags >>> 1, this.frameNow, isReducedMotion());
                } else if (barrel === "recaster" && !flat && !wire) {
                    drawRecasterBarrelOverlay(ctx, frame.size, frame.width, border, frame.scale, e.barrelFlags >>> 1, this.frameNow, isReducedMotion());
                } else if ((barrel === "tidelance" || barrel === "fulminator" || barrel === "sunflare") && !flat && !wire) {
                    drawSpiralBarrelOverlay(ctx, barrel, frame.size, frame.width, border, e.barrelFlags >>> 1, this.frameNow, isReducedMotion());
                } else if ((barrel === "acidsprayer" || barrel === "pheromone" || barrel === "broodcannon") && !flat && !wire) {
                    drawAnthillBarrelOverlay(ctx, barrel, frame.size, frame.width, e.barrelFlags >>> 1);
                } else if ((barrel === "sundial" || barrel === "hourglass") && !flat && !wire) {
                    drawPyramidBarrelOverlay(ctx, barrel, frame.size, frame.width, e.barrelFlags >>> 1);
                }
                invalidateStyle(style);
            } else if (body && e.renderSize > 0) {
                const paint = rootInvincFlash ? this.paintInvinc : this.paintNormal;
                const baseColors = this.bodyColors(0, rootInvincFlash);
                const liveColors = rootDmgFlash > 0 ? this.bodyColors(rootDmgFlash, rootInvincFlash) : baseColors;
                const unitBorder = mob || dummy ? florrMobUnitBorder(e.renderBorderWidth, e.renderSize) : e.renderBorderWidth / e.renderSize;
                let touchedStyle = false;
                if (shot || wholeSummon) {
                    const rawSize = shot === "harpoon" ? HARPOON_RADIUS : e.renderSize;
                    this.shotSprites.draw(ctx, body, rawSize * scale, typeof shot === "function" ? PROGRAM_BORDER : e.renderBorderWidth / rawSize, paint, baseColors, rootDmgFlash);
                    if (shot === "leafblade" && e.renderWidth > 0 && e.renderWidth < 90) {
                        drawLeafBladeCracks(ctx, e.renderWidth);
                        touchedStyle = true;
                    }
                } else {
                    const calm = isReducedMotion();
                    if (mob && isAnthillLegged(mob.kind)) {
                        drawZoneAnthillUnderlay(ctx, mob.kind, mob.action, e.key, e.worldX, e.worldY, e.renderSize, unitBorder, this.frameNow, liveColors, calm);
                        touchedStyle = true;
                    }
                    this.mobSprites.draw(ctx, body, e.renderSize * scale, unitBorder, paint, baseColors, rootDmgFlash);
                    if (body.overlay) {
                        body.overlay(ctx, unitBorder, this.frameNow, liveColors, calm);
                        touchedStyle = true;
                    }
                    if (mob?.kind === "antegg" && (mob.action === "crack" || mob.action === "hatch")) {
                        drawZoneAntEggCracks(ctx, mob.action, e.renderWidth, unitBorder, liveColors, this.frameNow, calm);
                        touchedStyle = true;
                    }
                }
                if (shot === "minelayer" && e.name === "ground:frozen:mine" && e.renderWidth > 0) {
                    // Armed mine trigger beacon right on the mine body (steady under reduced motion, flashing otherwise)
                    const hot = isReducedMotion() || (Math.floor(this.frameNow / 110) & 1) === 0;
                    ctx.beginPath();
                    ctx.arc(0, 0, hot ? 0.56 : 0.42, 0, PI2);
                    ctx.fillStyle = hot ? "#ff3b3b" : "#ffe266";
                    ctx.fill();
                    ctx.strokeStyle = "#7d1e22";
                    ctx.lineWidth = 0.14;
                    ctx.stroke();
                    ctx.beginPath();
                    ctx.arc(0, 0, 0.22, 0, PI2);
                    ctx.fillStyle = "#ffffff";
                    ctx.fill();
                    touchedStyle = true;
                }
                if (mob) {
                    if ((mob.kind === "capacitor" || mob.kind === "rodder") && e.renderWidth > 0) {
                        drawZoneStormCharge(ctx, mob.kind, e.renderWidth, unitBorder, isReducedMotion(), this.frameNow);
                        touchedStyle = true;
                    }
                    if (isPyramidMob(mob.kind)) {
                        drawZonePyramidMobState(ctx, e.key, mob.kind, mob.action, mob.rarity, unitBorder, this.frameNow, isReducedMotion());
                        touchedStyle = true;
                    }
                    if (mob.kind !== "chariot" && (e.name.endsWith(":down") || mob.action === "rest")) {
                        if (mob.kind === "capacitor" || mob.kind === "herald" || mob.kind === "icediver" || mob.kind === "hullcracker" || mob.kind === "icebreaker" || mob.kind === "forgehammer" || mob.kind === "heatsink" || mob.kind === "forgeheart" || isAnthillKind(mob.kind) || isPyramidMob(mob.kind)) {
                            if (!drawZoneStormDizzy(ctx, unitBorder, this.frameNow, this.bodyColors(0, false), isReducedMotion())) {
                                drawMobBody(ctx, dizzy(this.frameNow), unitBorder, this.bodyColors(0, false));
                            }
                        } else {
                            drawMobBody(ctx, dizzy(this.frameNow), unitBorder, this.bodyColors(0, false));
                        }
                        touchedStyle = true;
                    }
                    if (mob.kind === "repairer" && mob.action === "weld") {
                        drawMobBody(ctx, weldSparks(this.frameNow, mobReach("repairer", e.renderSize, EXPEDITION.mobMoves.sparks.length) / e.renderSize), e.renderBorderWidth / e.renderSize, this.bodyColors(0, false));
                        touchedStyle = true;
                    }
                }
                if ((e.styleFlags & StyleFlags.repairShield) !== 0) {
                    this.drawRepairShield(ctx, body.reach, unitBorder);
                    touchedStyle = true;
                }
                if (touchedStyle) invalidateStyle(style);
            } else if (!flat && !wire && isDendroCoreEntity(e)) {
                drawDendroCore(ctx, e.renderSize, e.renderWidth, e.renderBorderWidth, e.color, this.frameNow, isReducedMotion(), e.worldAngle);
                invalidateStyle(style);
            } else {
                const softStroke = this.config.strokeSoftColor;
                let fill = entry.fill;
                let stroke = softStroke ? entry.stroke : this.palette.solidStrokeColor;
                // f200 resolves root style for both effects. Damage is continuous; flash then tints fill.
                if (rootDmgFlash > 0) {
                    fill = this.palette.getDamageFlashFill(entry, rootDmgFlash, rootInvincFlash);
                    stroke = this.palette.getDamageFlashStroke(entry, rootDmgFlash, softStroke);
                } else if (rootInvincFlash) {
                    fill = entry.invincFill;
                }
                if (flat) fill = stroke = flat;
                if (wire) {
                    fill = HOLLOW;
                    stroke = PHASE_LINE;
                }
                drawEntityShape(
                    ctx,
                    e.sides,
                    e.renderSize,
                    e.renderWidth,
                    (e.physFlags & PhysicsFlags.isTrapezoid) !== 0,
                    (e.styleFlags & StyleFlags.isStar) !== 0,
                    fill,
                    stroke,
                    e.renderBorderWidth,
                    style
                );
            }
            if ((e.styleFlags & StyleFlags.isElectrified) !== 0 && !flat && !wire) {
                ctx.setTransform(1, 0, 0, 1, 0, 0);
                style.identity = true;
                this.blitElectrifiedRing(ctx, style, tx, ty, (e.renderSize + e.renderBorderWidth * 0.9) * scale, Math.max(1.2, e.renderBorderWidth * scale * 0.75));
            }
            drawn++;
        }

        return drawn;
    }

    private drawProgramRings({ ctx, scale, originX, originY }: EntityDrawTarget, now: number, calm: boolean): void {
        ctx.save();
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        const roots = this.visibleNormalRoots;
        const shots = this.visibleNormalShots;
        const indices = this.glowIndices;
        let lastColorId = -1;
        let lastTeamHex = 0;
        let lastShot: ShotLook | undefined = undefined;
        let lastShotTeam = -1;
        let lastShotReach = 1;
        let lastRingName = "";
        let lastRing: ReturnType<typeof programRing> | undefined = undefined;
        let lastAlpha = -1;
        for (let i = 0; i < indices.length; i++) {
            const index = indices[i];
            const e = roots[index], shot = shots[index];
            let team: number;
            if (e.color === lastColorId) {
                team = lastTeamHex;
            } else {
                lastColorId = e.color;
                team = lastTeamHex = this.palette.get(e.color).hex;
            }
            const size = shot === "harpoon" ? HARPOON_RADIUS : e.renderSize;
            let reach: number;
            if (shot !== undefined) {
                if (shot === lastShot && team === lastShotTeam) {
                    reach = lastShotReach;
                } else {
                    lastShot = shot;
                    lastShotTeam = team;
                    reach = lastShotReach = typeof shot === "function" ? shot(team).reach : shotLook(shot, team).reach;
                }
            } else {
                reach = e.sides > 2 ? Math.SQRT2 : 1;
            }
            const border = typeof shot === "function" ? size * PROGRAM_BORDER : e.renderBorderWidth;
            const radius = (size * (reach + .16) + border * .5) * scale;
            const alpha = e.renderOpacity;
            if (alpha !== lastAlpha) {
                lastAlpha = alpha;
                ctx.globalAlpha = alpha;
            }
            let ring = lastRing;
            if (e.name !== lastRingName || !ring) {
                lastRingName = e.name;
                ring = lastRing = programRing(e.name, now, calm);
            }
            this.shotSprites.drawAligned(ctx, ring, e.worldX * scale + originX, e.worldY * scale + originY,
                radius, .1, this.paintNormal, this.normalBodyColors);
        }
        ctx.restore();
    }

    /** Crisp electric halo around physical projectiles electrified by passing through an allied Wire Gun wire. */
    private blitElectrifiedRing(
        ctx: CanvasRenderingContext2D,
        style: EntityDrawTarget["style"],
        x: number,
        y: number,
        radius: number,
        width: number
    ): void {
        if (!(radius > 0)) return;
        const color = this.palette.ofHex(0xffd36e).fill;
        if (typeof document === "undefined" || radius > 192) {
            this.drawElectrifiedRing(ctx, x, y, radius, width, color);
            style.stroke = "";
            style.lineWidth = -1;
            return;
        }
        if (this.ringColor !== color) {
            this.discardRingSprites();
            this.ringColor = color;
        }
        const qR = Math.max(2, Math.round(radius * 2));
        const qW = Math.max(2, Math.min(255, Math.round(width * 2)));
        const key = (qR << 8) | qW;
        let sprite = this.ringSprites.get(key);
        if (sprite) {
            sprite.lastFrame = this.frameStamp;
        } else {
            const rr = qR * 0.5;
            const rw = qW * 0.5;
            const half = Math.ceil(rr + rw * 0.5 + 2);
            const side = half * 2;
            if (this.ringSprites.size >= 96) {
                let oldestKey = -1;
                let oldestFrame = Infinity;
                for (const [k, v] of this.ringSprites) {
                    if (v.lastFrame < oldestFrame) {
                        oldestFrame = v.lastFrame;
                        oldestKey = k;
                    }
                }
                if (oldestKey !== -1) {
                    const old = this.ringSprites.get(oldestKey);
                    if (old) releaseSurface(old.canvas);
                    this.ringSprites.delete(oldestKey);
                }
            }
            const canvas = bakeSurface(side, side, true, (rctx) => {
                rctx.beginPath();
                rctx.arc(half, half, rr, 0, PI2);
                rctx.strokeStyle = color;
                rctx.lineWidth = rw;
                rctx.globalAlpha = 0.9;
                rctx.stroke();
            });
            sprite = { canvas, half, radius: rr, lastFrame: this.frameStamp };
            this.ringSprites.set(key, sprite);
        }
        const drawHalf = sprite.half * (radius / sprite.radius);
        ctx.drawImage(sprite.canvas, x - drawHalf, y - drawHalf, drawHalf * 2, drawHalf * 2);
    }

    private drawElectrifiedRing(
        ctx: CanvasRenderingContext2D,
        x: number,
        y: number,
        radius: number,
        width: number,
        color = this.palette.ofHex(0xffd36e).fill
    ): void {
        const alpha = ctx.globalAlpha;
        ctx.beginPath();
        ctx.arc(x, y, radius, 0, PI2);
        ctx.strokeStyle = color;
        ctx.globalAlpha = alpha * 0.9;
        ctx.lineWidth = width;
        ctx.stroke();
        ctx.globalAlpha = alpha;
    }

    /** What a Repairer gave to another mob; it goes when it is used up. */
    private drawRepairShield(ctx: CanvasRenderingContext2D, reach: number, border: number): void {
        const alpha = ctx.globalAlpha;
        ctx.beginPath();
        ctx.arc(0, 0, Math.min(reach, 1.3) + border, 0, PI2);
        ctx.fillStyle = ctx.strokeStyle = this.palette.ofHex(0x7dffb0).fill;
        ctx.globalAlpha = alpha * 0.2;
        ctx.fill();
        ctx.globalAlpha = alpha * 0.9;
        ctx.lineWidth = border * 0.8;
        ctx.stroke();
        ctx.globalAlpha = alpha;
    }

    /** The colours of a mob's body with the same flashes as other bodies (zero per-call allocation). */
    private bodyColors(damage: number, invincible: boolean): BodyColors {
        if (damage <= 0) return invincible ? this.invincBodyColors : this.normalBodyColors;
        this.scratchDmg = damage;
        this.scratchInvinc = invincible;
        return this.scratchBodyColors;
    }

    /**
     * Diep-styled renderer for StyleFlags.isShield entities:
     * - sides === 2 (Physical Shield Plate, e.g. Shell): beveled armor plate matching exact OBB bounds,
     *   with an outer metallic highlight face and an internal depleted-steel integrity gauge when damaged.
     * - sides === 1 (Arc Shield: Typhon Energy, Ammit Absorber): glowing curved frontal arc
     *   centered on worldAngle with radius = renderSize and half-span = renderWidth (radians).
     */
    private drawShieldShape(
        ctx: CanvasRenderingContext2D,
        e: ClientEntity,
        fill: string,
        stroke: string,
        flashing: boolean
    ): void {
        const hpRatio = e.maxHealth > 0 ? clamp01(e.renderHealth / e.maxHealth) : 1;

        if (e.sides === 2) {
            const hx = e.renderSize * 0.5;
            const hy = e.renderWidth * 0.5;
            if (hx <= 0 || hy <= 0) return;

            const bev = Math.min(hx * 0.22, hy * 0.55);
            const tracePlate = () => {
                ctx.beginPath();
                ctx.moveTo(-hx + bev, -hy);
                ctx.lineTo(hx - bev, -hy);
                ctx.lineTo(hx, -hy + bev);
                ctx.lineTo(hx, hy);
                ctx.lineTo(-hx, hy);
                ctx.lineTo(-hx, -hy + bev);
                ctx.closePath();
            };

            ctx.save();
            tracePlate();
            if (hpRatio < 0.995 && !flashing) {
                // Dark steel backing reveals missing armor from the outer ends inward
                ctx.fillStyle = "#3a424d";
                ctx.fill();
                ctx.clip();
                const remainHalf = hx * hpRatio;
                ctx.fillStyle = fill;
                ctx.fillRect(-remainHalf, -hy, remainHalf * 2, hy * 2);
                // Metallic outer armor bevel highlight along intact portion (local -Y faces outward)
                ctx.fillStyle = "rgba(255,255,255,0.34)";
                ctx.fillRect(-remainHalf, -hy, remainHalf * 2, e.renderWidth * 0.3);
            } else {
                ctx.fillStyle = fill;
                ctx.fill();
                if (!flashing) {
                    ctx.clip();
                    ctx.fillStyle = "rgba(255,255,255,0.34)";
                    ctx.fillRect(-hx, -hy, e.renderSize, e.renderWidth * 0.3);
                }
            }
            ctx.restore();

            if (e.renderBorderWidth > 0) {
                tracePlate();
                ctx.strokeStyle = stroke;
                ctx.lineWidth = e.renderBorderWidth;
                ctx.lineJoin = "round";
                ctx.stroke();
            }
            return;
        }

        // Arc shield (sides === 1): radius = renderSize, halfArcRad = renderWidth
        const radius = e.renderSize;
        const halfArc = Math.max(0.05, Math.min(Math.PI, e.renderWidth));
        if (radius <= 0) return;

        const bandWidth = Math.max(6, 14 * (0.45 + 0.55 * hpRatio));
        drawArcShield(ctx, radius, halfArc, bandWidth, Math.max(4, e.renderBorderWidth * 1.4), fill, stroke, !flashing);
    }

    private drawVisualEvents(
        target: EntityDrawTarget,
        state: WorldState,
        walls: Walls,
        now: number,
        foreground: boolean
    ): void {
        const events = state.visualEvents;
        if (events.length === 0) return;

        const { ctx, scale, originX, originY } = target;
        const canvasW = ctx.canvas ? ctx.canvas.width : this.viewW;
        const canvasH = ctx.canvas ? ctx.canvas.height : this.viewH;
        const sparkCap = this.crowdLevel >= 2 ? 8 : this.crowdLevel >= 1 ? 16 : Infinity;
        let drawnSparks = 0;
        let drewAny = false;

        // Iterate newest-first so per-frame spark caps keep the freshest hits visible.
        for (let i = events.length - 1; i >= 0; i--) {
            const ev = events[i];
            const isHomecoming = ev.kind === VisualEventKind.BlinkFlash && ev.color === BEACON_HOMECOMING_COLOR;
            const isSirenShield = ev.kind === VisualEventKind.BlizzardZone && ev.radius < 160;
            const isFg =
                (ev.kind === VisualEventKind.BlinkFlash && !isHomecoming) ||
                ev.kind === VisualEventKind.Arc ||
                ev.kind === VisualEventKind.LaserBeam ||
                ev.kind === VisualEventKind.Lance ||
                ev.kind === VisualEventKind.Thunderbolt ||
                ev.kind === VisualEventKind.CondorArc ||
                ev.kind === VisualEventKind.ScorpionSting ||
                isSirenShield;
            if (isFg !== foreground) continue;

            const t = clamp01((now - ev.createdAt) / Math.max(1, ev.durationMs));
            if (t >= 1 && ev.kind !== VisualEventKind.LandingMark) continue;
            const easeOut = 1 - (1 - t) * (1 - t);
            const fade = Math.max(0, 1 - t);

            const anchor = ev.anchorKey ? state.entities.get(ev.anchorKey) : undefined;
            const wx = anchor ? anchor.worldX : ev.x;
            const wy = anchor ? anchor.worldY : ev.y;
            const sx = wx * scale + originX;
            const sy = wy * scale + originY;
            const maxR = Math.max(8, ev.radius * scale);

            // Cull localized radial events outside the canvas viewport (never cull telegraphed LandingMarks).
            if (!ev.to && ev.kind !== VisualEventKind.LandingMark) {
                const margin = maxR + 32;
                if (sx < -margin || sx > canvasW + margin || sy < -margin || sy > canvasH + margin) continue;
            }

            // Cap repetitive hit sparks/bursts under high on-screen entity count; never cap warnings/beams/heals.
            const isSpark =
                ev.kind === VisualEventKind.ShellBurst ||
                ev.kind === VisualEventKind.BlastRing ||
                ev.kind === VisualEventKind.Arc ||
                ev.kind === VisualEventKind.Sonic ||
                ev.kind === VisualEventKind.Discharge ||
                ev.kind === VisualEventKind.Thunderbolt ||
                ev.kind === VisualEventKind.FrozenBurst ||
                ev.kind === VisualEventKind.ScorpionSting;
            if (isSpark) {
                if (drawnSparks >= sparkCap) continue;
                drawnSparks++;
            }

            if (!drewAny) {
                ctx.save();
                ctx.setTransform(1, 0, 0, 1, 0, 0);
                drewAny = true;
            }

            if (ev.kind === VisualEventKind.Dash && ev.to) {
                drawDashTrail(
                    ctx,
                    sx,
                    sy,
                    ev.to.x * scale + originX,
                    ev.to.y * scale + originY,
                    Math.max(4, ev.radius * scale),
                    this.palette.ofHex(ev.color).fill,
                    t,
                    isReducedMotion()
                );
                continue;
            }

            const r = (ev.color >>> 16) & 0xff;
            const g = (ev.color >>> 8) & 0xff;
            const b = ev.color & 0xff;
            const rgb = `${r},${g},${b}`;

            if (ev.kind === VisualEventKind.Sonic || ev.kind === VisualEventKind.Discharge || ev.kind === VisualEventKind.Thunderbolt || ev.kind === VisualEventKind.FrozenBurst) {
                const arc = ev.kind === VisualEventKind.Sonic ? WEAPON_BY_ID.sonichorn.sonic!.halfArcDeg * Math.PI / 180 : Math.PI;
                const angle = ev.to ? Math.atan2(ev.to.y - ev.y, ev.to.x - ev.x) : 0;
                const pts = getCachedBurstRays(ev, walls, angle - arc, 2 * arc);
                const clipPoly = makeBurstClipPoly(pts, sx, sy, scale, ev.kind === VisualEventKind.Sonic);
                const colors = this.bodyColors(0, false);
                if (ev.kind === VisualEventKind.Thunderbolt) {
                    drawThunderboltEffect(ctx, sx, sy, ev.radius, scale, t, ev.color, colors, clipPoly, isReducedMotion());
                } else if (ev.kind === VisualEventKind.Sonic) {
                    drawSonicWaveEffect(ctx, sx, sy, angle, arc, ev.radius, scale, t, ev.color, colors, isReducedMotion(), clipPoly);
                } else if (ev.kind === VisualEventKind.FrozenBurst) {
                    drawFrozenBurstEffect(ctx, sx, sy, ev.radius, scale, t, ev.color, colors, isReducedMotion(), clipPoly);
                } else {
                    drawDischargeEffect(ctx, sx, sy, ev.radius, scale, t, ev.color, colors, isReducedMotion(), clipPoly);
                }
            } else if (ev.kind === VisualEventKind.Net) {
                ctx.save();
                const radius = maxR * (.4 + .6 * Math.min(1, 4 * t));
                ctx.setTransform(radius, 0, 0, radius, sx, sy);
                ctx.globalAlpha = Math.min(1, 4 * fade);
                drawMobBody(ctx, this.pitBody("net")!, .03, this.bodyColors(0, false));
                ctx.restore();
            } else if (ev.kind === VisualEventKind.Lance && ev.to) {
                ctx.save();
                const length = ev.radius * Math.min(7 * t / 2, 7 * fade / 5);
                ctx.translate(sx, sy);
                ctx.scale(scale, scale);
                ctx.rotate(Math.atan2(ev.to.y - ev.y, ev.to.x - ev.x));
                ctx.fillStyle = "rgba(255,255,255,.3)";
                const { width } = WEAPON_BY_ID.lance.strip!;
                ctx.fillRect(0, -width / 2, length, width);
                ctx.beginPath();
                ctx.rect(0, -width / 2 - 1, length, width + 2);
                ctx.clip();
                ctx.fillStyle = "#b0793f";
                ctx.fillRect(0, -5, Math.max(0, length - 40), 10);
                ctx.translate(length, 0);
                ctx.scale(100, 100);
                ctx.translate(-1.54, -.74);
                const lance = this.pitBody("lance");
                if (lance) drawMobBody(ctx, lance, .04, this.bodyColors(0, false));
                ctx.restore();
            } else if (ev.kind === VisualEventKind.HealPulse) {
                // Soft translucent heal aura + expanding crisp pulse wave + outer range ring
                const curR = maxR * (0.14 + 0.86 * easeOut);
                ctx.beginPath();
                ctx.arc(sx, sy, curR, 0, PI2);
                ctx.fillStyle = `rgba(${rgb},${(0.16 * fade).toFixed(3)})`;
                ctx.fill();

                ctx.lineWidth = Math.max(3, 14 * scale * (0.65 + 0.35 * fade));
                ctx.strokeStyle = `rgba(${rgb},${(0.82 * fade).toFixed(3)})`;
                ctx.stroke();

                // Secondary crisp white inner highlight ring
                ctx.beginPath();
                ctx.arc(sx, sy, curR * 0.96, 0, PI2);
                ctx.lineWidth = Math.max(1.5, 4 * scale);
                ctx.strokeStyle = `rgba(255,255,255,${(0.55 * fade).toFixed(3)})`;
                ctx.stroke();

                // Subtle outer range boundary ring so teammates see exact heal radius
                ctx.beginPath();
                ctx.arc(sx, sy, maxR, 0, PI2);
                ctx.lineWidth = Math.max(1.5, 4 * scale);
                ctx.strokeStyle = `rgba(${rgb},${(0.32 * fade).toFixed(3)})`;
                ctx.stroke();
            } else if (ev.kind === VisualEventKind.BlastRing) {
                const calm = isReducedMotion();
                const curR = maxR * (calm ? 0.86 + 0.14 * easeOut : 0.18 + 0.82 * easeOut);
                ctx.beginPath();
                ctx.arc(sx, sy, curR, 0, PI2);
                ctx.fillStyle = `rgba(${rgb},${((calm ? 0.1 : 0.24) * fade * fade).toFixed(3)})`;
                ctx.fill();

                ctx.lineWidth = Math.max(2.5, (calm ? 9 : 20) * scale * (0.45 + 0.55 * fade));
                ctx.strokeStyle = `rgba(${rgb},${((calm ? 0.5 : 0.95) * fade).toFixed(3)})`;
                ctx.stroke();

                if (!calm) {
                    // Crisp inner shockwave highlight
                    ctx.beginPath();
                    ctx.arc(sx, sy, curR * 0.92, 0, PI2);
                    ctx.lineWidth = Math.max(1.5, 6 * scale * fade);
                    ctx.strokeStyle = `rgba(255,244,214,${(0.72 * fade).toFixed(3)})`;
                    ctx.stroke();
                }

                // Exact outer blast boundary ring (e.g. 280-unit Atom radius)
                ctx.beginPath();
                ctx.arc(sx, sy, maxR, 0, PI2);
                ctx.lineWidth = Math.max(1.5, 4 * scale);
                ctx.strokeStyle = `rgba(${rgb},${(0.42 * fade).toFixed(3)})`;
                ctx.stroke();
            } else if (ev.kind === VisualEventKind.LandingMark) {
                // The full reach of the explosion, and a ring that closes until the shell is there
                ctx.fillStyle = `rgba(${rgb},0.16)`;
                ctx.strokeStyle = `rgb(${rgb})`;
                ctx.lineWidth = Math.max(2, 9 * scale);
                ctx.beginPath();
                ctx.arc(sx, sy, maxR, 0, PI2);
                ctx.fill();
                ctx.stroke();
                ctx.lineWidth = Math.max(1.5, 7 * scale);
                ctx.beginPath();
                ctx.arc(sx, sy, maxR * (1 - 0.92 * t), 0, PI2);
                ctx.stroke();
            } else if (ev.kind === VisualEventKind.ShellBurst) {
                if (ev.color === 0xff6b2b && ev.durationMs === 280) {
                    const clipPoly = makeBurstClipPoly(getCachedBurstRays(ev, walls, 0, PI2), sx, sy, scale, false);
                    drawEmberExplosion(ctx, sx, sy, ev.radius, scale, t, isReducedMotion(), clipPoly);
                } else if (isSpiralBurstColor(ev.color)) {
                    const clipPoly = makeBurstClipPoly(getCachedBurstRays(ev, walls, 0, PI2), sx, sy, scale, false);
                    drawSpiralBurst(ctx, ev.color, sx, sy, ev.radius, scale, t, isReducedMotion(), clipPoly);
                } else if (isAnthillBurstColor(ev.color) || isPyramidBurstColor(ev.color)) {
                    const clipPoly = makeBurstClipPoly(getCachedBurstRays(ev, walls, 0, PI2), sx, sy, scale, false);
                    if (isAnthillBurstColor(ev.color)) {
                        drawAnthillBurst(ctx, ev.color, sx, sy, ev.radius, scale, t, isReducedMotion(), clipPoly);
                    } else {
                        drawPyramidBurst(ctx, ev.color, sx, sy, ev.radius, scale, t, isReducedMotion(), clipPoly);
                    }
                } else if (isCaseBurstColor(ev.color)) {
                    const clipPoly = makeBurstClipPoly(getCachedBurstRays(ev, walls, 0, PI2), sx, sy, scale, false);
                    drawCaseBurst(ctx, ev.color, sx, sy, ev.radius, scale, t, isReducedMotion(), clipPoly);
                } else if (isReducedMotion()) {
                    const { fill, stroke } = this.palette.ofHex(ev.color);
                    ctx.globalAlpha = Math.min(0.45, 0.7 * fade);
                    ctx.beginPath();
                    ctx.arc(sx, sy, maxR * (0.72 + 0.28 * easeOut), 0, PI2);
                    ctx.fillStyle = fill;
                    ctx.fill();
                    ctx.globalAlpha = Math.min(0.68, fade);
                    ctx.strokeStyle = stroke;
                    ctx.lineWidth = Math.max(1.8, 5 * scale);
                    ctx.stroke();
                    ctx.globalAlpha = 1;
                } else {
                    // At its full reach almost at once, then only the light goes
                    const grown = Math.min(1, 0.45 + 3 * t);
                    ctx.globalAlpha = Math.min(1, 1.7 * fade);
                    ctx.lineJoin = "round";
                    for (const [share, hex] of [[1, ev.color], [0.56, 0xffc14d]]) {
                        const { fill, stroke } = this.palette.ofHex(hex);
                        this.traceBurst(ctx, sx, sy, maxR * share * grown, ev.x + share);
                        ctx.fillStyle = fill;
                        ctx.fill();
                        ctx.strokeStyle = stroke;
                        ctx.lineWidth = Math.max(2, 9 * scale);
                        ctx.stroke();
                    }
                    ctx.globalAlpha = 1;
                }
            } else if (ev.kind === VisualEventKind.Arc && ev.to) {
                ctx.save();
                ctx.globalAlpha = Math.min(1, 2 * fade);
                ctx.translate(sx, sy);
                ctx.rotate(Math.atan2(ev.to.y - ev.y, ev.to.x - ev.x));
                ctx.scale(scale, scale);
                drawArcEffect(ctx, Math.hypot(ev.to.x - ev.x, ev.to.y - ev.y), ev.x + ev.y, now, this.bodyColors(0, false), ev.color, isReducedMotion());
                ctx.restore();
            } else if (ev.to && (ev.kind === VisualEventKind.LaserBeam || ev.kind === VisualEventKind.PrismBeam || ev.kind === VisualEventKind.PrismWarning)) {
                const angle = Math.atan2(ev.to.y - ev.y, ev.to.x - ev.x), glass = EXPEDITION.species.cluster.radius * 0.6;
                ctx.save();
                if (ev.kind === VisualEventKind.LaserBeam) drawLaserBeam(target, ev, ev.to, ev.color, this.bodyColors(0, false), t);
                else if (ev.kind === VisualEventKind.PrismBeam) drawPrismBeam(target, ev, angle, glass, ev.radius, this.palette, Math.min(1, 6 * fade));
                else drawPrismLine(target, ev, angle, glass, ev.radius, now);
                ctx.restore();
            } else if (ev.kind === VisualEventKind.GravityField) {
                ctx.save();
                ctx.translate(sx, sy);
                ctx.scale(scale, scale);
                drawGravityFieldEffect(ctx, ev.radius, t, now - ev.createdAt, this.bodyColors(0, false), ev.color, isReducedMotion());
                ctx.restore();
            } else if (ev.kind === VisualEventKind.DarkLightField) {
                drawDarkLightFieldEffect(ctx, sx, sy, ev.radius, scale, t, now, ev.color, this.bodyColors(0, false), isReducedMotion());
            } else if (ev.kind === VisualEventKind.FurnacePurge) {
                drawFurnacePurgeEffect(ctx, sx, sy, ev.radius, scale, t, ev.color, this.bodyColors(0, false), isReducedMotion());
            } else if (ev.kind === VisualEventKind.CondorArc && ev.to) {
                drawCondorArcEffect(ctx, sx, sy, ev.to.x * scale + originX, ev.to.y * scale + originY, ev.radius, scale, t, ev.color, this.bodyColors(0, false), isReducedMotion());
            } else if (ev.kind === VisualEventKind.BlizzardZone) {
                drawBlizzardZoneEffect(ctx, sx, sy, ev.radius, scale, t, now, ev.color, this.bodyColors(0, false), isReducedMotion());
            } else if (ev.kind === VisualEventKind.ScorpionSting && ev.to) {
                drawScorpionStingEffect(ctx, sx, sy, ev.to.x * scale + originX, ev.to.y * scale + originY, ev.radius, scale, t, ev.color, this.bodyColors(0, false), isReducedMotion());
            } else if (ev.kind === VisualEventKind.SiegeStance) {
                drawSiegeStanceEffect(ctx, sx, sy, ev.radius, scale, t, ev.color, this.bodyColors(0, false), isReducedMotion());
            } else if (ev.kind === VisualEventKind.AsuraWave) {
                drawAsuraWaveEffect(ctx, sx, sy, ev.radius, scale, t, ev.color, this.bodyColors(0, false), isReducedMotion());
            } else if (ev.kind === VisualEventKind.HarmonyChord) {
                drawHarmonyChordEffect(ctx, sx, sy, ev.radius, scale, t, ev.color, this.bodyColors(0, false), isReducedMotion());
            } else if (ev.kind === VisualEventKind.BlinkFlash) {
                if (isHomecoming) {
                    this.beaconField.drawHomecoming(ctx, sx, sy, maxR, scale, t, isReducedMotion());
                } else {
                    const calm = isReducedMotion();
                    const curR = maxR * (calm ? 0.75 + 0.25 * easeOut : 0.35 + 0.65 * easeOut);
                    ctx.beginPath();
                    ctx.arc(sx, sy, curR, 0, PI2);
                    ctx.fillStyle = `rgba(255,255,255,${((calm ? 0.14 : 0.45) * fade * fade).toFixed(3)})`;
                    ctx.fill();

                    ctx.lineWidth = Math.max(2, (calm ? 5 : 10) * scale * fade);
                    ctx.strokeStyle = `rgba(${rgb},${((calm ? 0.55 : 0.9) * fade).toFixed(3)})`;
                    ctx.stroke();
                }
            }
        }

        if (drewAny) {
            ctx.restore();
            invalidateStyle(target.style);
        }
    }

    /** A ragged disc whose longest points reach `radius`. */
    private traceBurst(ctx: CanvasRenderingContext2D, x: number, y: number, radius: number, turn: number): void {
        const points = 11;
        ctx.beginPath();
        for (let i = 0; i < points * 2; i++) {
            const a = turn + i * Math.PI / points, r = radius * (i % 2 ? 0.76 : i % 4 ? 0.92 : 1);
            ctx.lineTo(x + r * Math.cos(a), y + r * Math.sin(a));
        }
        ctx.closePath();
    }

    /** Lightning from one point to another, in device pixels. It takes another way for every `seed`. */
    private traceBolt(ctx: CanvasRenderingContext2D, ax: number, ay: number, bx: number, by: number, scale: number, seed: number): void {
        const length = Math.hypot(bx - ax, by - ay) || 1, steps = Math.max(3, Math.round(length / (62 * scale)));
        const nx = -(by - ay) / length, ny = (bx - ax) / length;
        ctx.beginPath();
        ctx.moveTo(ax, ay);
        for (let i = 1; i < steps; i++) {
            const noise = Math.sin(seed * 78.233 + i * 12.9898) * 43758.5453, off = (i % 2 ? 1 : -1) * (6 + 17 * (noise - Math.floor(noise))) * scale;
            ctx.lineTo(ax + (bx - ax) * i / steps + nx * off, ay + (by - ay) * i / steps + ny * off);
        }
        ctx.lineTo(bx, by);
    }

    private strokeBolt(ctx: CanvasRenderingContext2D, color: number, scale: number): void {
        ctx.lineJoin = ctx.lineCap = "round";
        for (const [style, width] of [[this.palette.ofHex(color).stroke, 20], ["#ffffff", 13], [this.palette.hexString(color), 5]] as const) {
            ctx.strokeStyle = style;
            ctx.lineWidth = Math.max(1, width * scale);
            ctx.stroke();
        }
    }

    /** The arc between two Pylons, or a thin line where it is about to come back. */
    private drawPylonArc({ ctx, style, scale, originX, originY }: EntityDrawTarget, from: ClientEntity, to: ClientEntity, color: number, works: boolean, now: number): void {
        const ax = from.worldX * scale + originX, ay = from.worldY * scale + originY, bx = to.worldX * scale + originX, by = to.worldY * scale + originY;
        ctx.save();
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.globalAlpha = 1;
        if (works) {
            this.traceBolt(ctx, ax, ay, bx, by, scale, from.key + Math.floor(now / 80));
            this.strokeBolt(ctx, color, scale);
        } else {
            ctx.beginPath();
            ctx.moveTo(ax, ay);
            ctx.lineTo(bx, by);
            ctx.setLineDash([Math.max(6, 20 * scale), Math.max(5, 16 * scale)]);
            ctx.strokeStyle = this.palette.ofHex(color).stroke;
            ctx.lineWidth = Math.max(3, 9 * scale);
            ctx.stroke();
            ctx.strokeStyle = "#ffffff";
            ctx.lineWidth = Math.max(1.5, 4 * scale);
            ctx.stroke();
        }
        ctx.restore();
        invalidateStyle(style);
    }

    /** The beam of a Repairer or a Repair Beam, from the muzzle if a barrel holds it to the hull of its target. */
    private drawRepairBeam({ ctx, style, scale, originX, originY }: EntityDrawTarget, from: ClientEntity, to: ClientEntity, team: number, heals: boolean, now: number): void {
        const muzzle = from.sides === 2 ? from.renderSize / 2 : 0;
        const x = from.worldX + muzzle * Math.cos(from.worldAngle), y = from.worldY + muzzle * Math.sin(from.worldAngle);
        const dx = to.worldX - x, dy = to.worldY - y, length = Math.hypot(dx, dy), reach = length - 0.6 * to.renderSize;
        if (reach < 1) return;
        ctx.save();
        const cos = dx / length * scale, sin = dy / length * scale;
        ctx.setTransform(cos, sin, -sin, cos, x * scale + originX, y * scale + originY);
        ctx.globalAlpha = 1;
        drawRepairBeamEffect(ctx, reach, heals, now, this.bodyColors(0, false), team, isReducedMotion());
        ctx.restore();
        invalidateStyle(style);
    }

    /** The vine of a Snarevine: it winds to the tank, with thorns on both sides, and around its hull. */
    private drawVine({ ctx, style, scale, originX, originY }: EntityDrawTarget, from: ClientEntity, to: ClientEntity, now: number): void {
        const dx = to.worldX - from.worldX, dy = to.worldY - from.worldY, length = Math.hypot(dx, dy), grip = to.renderSize + 9;
        if (length < 1) return;
        const reach = Math.max(1, length - grip);
        // Taut in the middle and still swaying a little
        const sway = (d: number): number => Math.sin(d / reach * Math.PI * 2 + now * 0.006) * Math.min(20, reach * 0.06) * Math.sin(d / reach * Math.PI);
        const vine = new Path2D(), thorns = new Path2D();
        vine.moveTo(0, 0);
        for (let d = 24; d < reach; d += 24) vine.lineTo(d, sway(d));
        vine.lineTo(reach, 0);
        vine.arc(length, 0, grip, Math.PI, Math.PI * 2.55);
        for (let d = 90, side = 1; d < reach - 20; d += 58, side = -side) {
            const y = sway(d);
            thorns.moveTo(d - 13, y);
            thorns.lineTo(d + 4, y + side * 25);
            thorns.lineTo(d + 13, y);
            thorns.closePath();
        }
        ctx.save();
        const cos = dx / length * scale, sin = dy / length * scale;
        ctx.setTransform(cos, sin, -sin, cos, from.worldX * scale + originX, from.worldY * scale + originY);
        ctx.globalAlpha = 1;
        ctx.lineCap = ctx.lineJoin = "round";
        ctx.strokeStyle = "#215b34";
        ctx.lineWidth = 7.5;
        ctx.stroke(thorns);
        ctx.fillStyle = this.palette.hexString(LEAF);
        ctx.fill(thorns);
        ctx.lineWidth = 22;
        ctx.stroke(vine);
        ctx.strokeStyle = this.palette.hexString(LEAF);
        ctx.lineWidth = 10;
        ctx.stroke(vine);
        ctx.restore();
        invalidateStyle(style);
    }

    /** A Harpoon's rope, loose behind a flying harpoon and taut once it holds, then with the harpoon at its end. */
    private drawHarpoonLine({ ctx, style, scale, originX, originY }: EntityDrawTarget, from: ClientEntity, to: ClientEntity, team: number, holds: boolean, now: number): void {
        const dx = to.worldX - from.worldX, dy = to.worldY - from.worldY, length = Math.hypot(dx, dy);
        if (length < 1) return;
        const reach = holds ? Math.max(0, length - hullReach(to, Math.atan2(-dy, -dx)) - 14) : length, colors = this.bodyColors(0, false);
        ctx.save();
        const cos = dx / length * scale, sin = dy / length * scale;
        ctx.setTransform(cos, sin, -sin, cos, from.worldX * scale + originX, from.worldY * scale + originY);
        ctx.globalAlpha = 1;
        drawHarpoonLineEffect(ctx, reach, holds, now, colors, team, isReducedMotion());
        if (holds) {
            ctx.translate(reach, 0);
            ctx.scale(HARPOON_RADIUS, HARPOON_RADIUS);
            drawMobBody(ctx, shotLook("harpoon", team), 7.5 / HARPOON_RADIUS, colors);
        }
        ctx.restore();
        invalidateStyle(style);
    }

    /** Where the own Mortars or Slab Casters would hit: crosshair when clamped or on stick, and slab box while aiming. */
    private drawMortarAim({ ctx, style, scale, originX, originY }: EntityDrawTarget, state: WorldState, input: FrameInputContext): void {
        const mortars = ownMortars(state), tank = state.getPlayer();
        if (!mortars || !tank || !state.isAlive() || input.autoSpin) return;
        const cursor = Math.hypot(this.camX + (input.mouseScreenX - this.viewW * 0.5) / this.scale - tank.worldX,
            this.camY + (input.mouseScreenY - this.viewH * 0.5) / this.scale - tank.worldY);
        const stick = input.aimAngle !== undefined;
        const distance = stick ? input.aimDistance ?? mortars.minRange : Math.max(mortars.minRange, Math.min(mortars.range, cursor));
        const showCross = mortars.angles.length > 0 && (stick || Math.abs(distance - cursor) >= 1);
        const slab = mortars.slab;
        if (!showCross && !slab) return;
        ctx.save();
        ctx.setTransform(scale, 0, 0, scale, originX, originY);
        ctx.globalAlpha = 1;
        ctx.lineCap = "round";
        if (showCross) {
            for (const angle of mortars.angles) {
                const x = tank.worldX + distance * Math.cos(tank.worldAngle + angle), y = tank.worldY + distance * Math.sin(tank.worldAngle + angle);
                const cross = new Path2D();
                cross.arc(x, y, 34, 0, PI2);
                for (const [ux, uy] of [[1, 0], [0, 1], [-1, 0], [0, -1]]) {
                    cross.moveTo(x + 22 * ux, y + 22 * uy);
                    cross.lineTo(x + 52 * ux, y + 52 * uy);
                }
                ctx.strokeStyle = "#1d4d5c";
                ctx.lineWidth = 13;
                ctx.stroke(cross);
                ctx.strokeStyle = "#ffffff";
                ctx.lineWidth = 6;
                ctx.stroke(cross);
            }
        }
        if (slab) {
            const slabDist = stick ? Math.min(slab.range, input.aimDistance ?? 0) : Math.min(slab.range, cursor);
            const teamHex = this.palette.get(tank.color).hex;
            const colors = this.bodyColors(0, false);
            for (const angle of slab.angles) {
                const shootAngle = tank.worldAngle + angle;
                const x = tank.worldX + slabDist * Math.cos(shootAngle), y = tank.worldY + slabDist * Math.sin(shootAngle);
                ctx.save();
                ctx.translate(x, y);
                ctx.rotate(shootAngle + Math.PI * 0.5);
                drawForgeSlabAim(ctx, slab.length, slab.width, teamHex, colors);
                ctx.restore();
            }
        }
        ctx.restore();
        invalidateStyle(style);
    }

    /** Draw persistent tether beams (e.g. Leech Repulse) smoothly between interpolated entity hulls. */
    private drawTetherBeams(target: EntityDrawTarget, state: WorldState, walls: Walls, now: number): void {
        const tethers = state.tethers;
        if (tethers.length === 0) return;

        const { ctx, scale, originX, originY } = target;
        let drewAny = false;
        const phase = (now * 0.001) % 1000;
        const pulse = 0.5 + 0.5 * Math.sin(phase * 8.5);

        const selfPlayerKey = state.camera ? state.camera.playerKey : 0;

        for (let i = 0; i < tethers.length; i++) {
            const tether = tethers[i];
            const dst = state.entities.get(tether.targetKey);
            if (!dst || dst.renderOpacity <= 0.01) continue;

            if (tether.kind === TetherKind.PathfinderLock) {
                const src = tether.sourceKey !== 0 ? state.entities.get(tether.sourceKey) : undefined;
                const dx = dst.worldX * scale + originX;
                const dy = dst.worldY * scale + originY;
                const isSelfTarget = selfPlayerKey !== 0 && tether.targetKey === selfPlayerKey;
                const primaryRgb = isSelfTarget ? "255,88,92" : "255,216,77";
                const accentRgb = isSelfTarget ? "255,216,77" : "255,255,255";
                const darkRgb = isSelfTarget ? "92,16,20" : "74,56,8";

                if (!drewAny) {
                    ctx.save();
                    ctx.setTransform(1, 0, 0, 1, 0, 0);
                    ctx.lineCap = "round";
                    ctx.lineJoin = "round";
                    drewAny = true;
                }

                // 1. Optional dashed sniper sightline when Pathfinder source is visible to this viewer
                if (src && src.renderOpacity > 0.01) {
                    const sx = src.worldX * scale + originX;
                    const sy = src.worldY * scale + originY;
                    if (Math.hypot(dx - sx, dy - sy) >= 1) {
                        ctx.save();
                        ctx.setLineDash([Math.max(6, 22 * scale), Math.max(4, 14 * scale)]);
                        ctx.lineDashOffset = -(now * 0.09);
                        ctx.beginPath();
                        ctx.moveTo(sx, sy);
                        ctx.lineTo(dx, dy);
                        ctx.lineWidth = Math.max(2, 5.5 * scale);
                        ctx.strokeStyle = `rgba(${primaryRgb},${(0.45 + 0.25 * pulse).toFixed(3)})`;
                        ctx.stroke();
                        ctx.restore();
                    }
                }

                // 2. Pulsing sniper lock-on reticle around target hull (06-ui.md: 探路者的锁定准星)
                const baseR = dst.renderSize * scale;
                const outerR = Math.max(16, baseR + (24 + 10 * (1 - pulse)) * scale);
                const innerR = Math.max(11, baseR + 10 * scale);
                const tickIn = Math.max(7, baseR + 5 * scale);
                const tickOut = outerR + Math.max(7, 16 * scale);

                // Dark diep outline ring + vivid targeting ring
                ctx.beginPath();
                ctx.arc(dx, dy, outerR, 0, PI2);
                ctx.lineWidth = Math.max(4, 10 * scale);
                ctx.strokeStyle = `rgba(${darkRgb},0.85)`;
                ctx.stroke();

                ctx.beginPath();
                ctx.arc(dx, dy, outerR, 0, PI2);
                ctx.lineWidth = Math.max(2.2, 5.5 * scale);
                ctx.strokeStyle = `rgba(${primaryRgb},${(0.82 + 0.18 * pulse).toFixed(3)})`;
                ctx.stroke();

                // Inner dashed lock ring
                ctx.save();
                ctx.setLineDash([Math.max(4, 12 * scale), Math.max(4, 10 * scale)]);
                ctx.beginPath();
                ctx.arc(dx, dy, innerR, 0, PI2);
                ctx.lineWidth = Math.max(1.5, 3.2 * scale);
                ctx.strokeStyle = `rgba(${accentRgb},0.88)`;
                ctx.stroke();
                ctx.restore();

                // 4 cardinal crosshair ticks (N / E / S / W)
                ctx.beginPath();
                ctx.moveTo(dx - tickOut, dy);
                ctx.lineTo(dx - tickIn, dy);
                ctx.moveTo(dx + tickIn, dy);
                ctx.lineTo(dx + tickOut, dy);
                ctx.moveTo(dx, dy - tickOut);
                ctx.lineTo(dx, dy - tickIn);
                ctx.moveTo(dx, dy + tickIn);
                ctx.lineTo(dx, dy + tickOut);
                ctx.lineWidth = Math.max(3.8, 9 * scale);
                ctx.strokeStyle = `rgba(${darkRgb},0.85)`;
                ctx.stroke();
                ctx.lineWidth = Math.max(2, 4.5 * scale);
                ctx.strokeStyle = `rgba(${primaryRgb},0.96)`;
                ctx.stroke();
                continue;
            }

            if (tether.kind === TetherKind.Duel && tether.color === PHEROMONE_MARK_COLOR) {
                ctx.save();
                ctx.setTransform(scale, 0, 0, scale, originX, originY);
                drawPheromoneMark(ctx, dst.worldX, dst.worldY, dst.renderSize, now, isReducedMotion());
                ctx.restore();
                continue;
            }
            if (tether.kind === TetherKind.Duel && tether.color === CONDOR_RESONANCE_MARK_COLOR) {
                ctx.save();
                ctx.setTransform(scale, 0, 0, scale, originX, originY);
                drawCondorResonanceMark(ctx, dst.worldX, dst.worldY, dst.renderSize, now, isReducedMotion());
                ctx.restore();
                continue;
            }

            const src = state.entities.get(tether.sourceKey);
            if (!src || src.renderOpacity <= 0.01) continue;
            if (tether.kind === TetherKind.Draw || tether.kind === TetherKind.Duel) {
                ctx.save();
                ctx.setTransform(scale, 0, 0, scale, originX, originY);
                ctx.beginPath();
                if (tether.kind === TetherKind.Duel) {
                    ctx.arc(dst.worldX, dst.worldY, dst.renderSize + 14, 0, PI2);
                    ctx.lineWidth = 3;
                    ctx.strokeStyle = "rgba(199,69,90,.8)";
                } else {
                    const a = src.worldAngle, r = src.renderSize / 2;
                    const progress = Math.min(1, tether.color / WEAPON_BY_ID.arbalest.draw!.ticks);
                    ctx.arc(src.worldX + r * Math.cos(a), src.worldY + r * Math.sin(a), src.renderWidth * .75, a, a + PI2 * progress);
                    ctx.lineWidth = 4;
                    ctx.strokeStyle = progress === 1 ? "#f14e54" : "rgba(255,255,255,.6)";
                }
                ctx.stroke();
                ctx.restore();
                continue;
            }
            if (tether.kind === TetherKind.Vine) {
                this.drawVine(target, src, dst, now);
                continue;
            }
            if (tether.kind === TetherKind.Wire) {
                drawWireTetherEffect(
                    ctx,
                    src.worldX * scale + originX,
                    src.worldY * scale + originY,
                    dst.worldX * scale + originX,
                    dst.worldY * scale + originY,
                    scale,
                    src.key,
                    now,
                    this.palette.get(src.color).hex,
                    this.bodyColors(0, false),
                    isReducedMotion()
                );
                invalidateStyle(target.style);
                continue;
            }
            if (tether.kind === TetherKind.PylonArc || tether.kind === TetherKind.PylonWarning) {
                this.drawPylonArc(target, src, dst, tether.color, tether.kind !== TetherKind.PylonWarning, now);
                continue;
            }
            if (tether.kind === TetherKind.LaserCharge || tether.kind === TetherKind.Flame) {
                ctx.save();
                if (tether.kind === TetherKind.Flame) drawFlames(target, src, walls, this.palette, now);
                else drawLaserLine(target, src, walls, tether.color, this.palette.get(dst.color).hex, this.bodyColors(0, false), now, isReducedMotion());
                ctx.restore();
                invalidateStyle(target.style);
                continue;
            }
            if (tether.kind === TetherKind.Repair || tether.kind === TetherKind.WeakBeam) {
                if (tether.kind === TetherKind.Repair && tether.color === NUO_HARMONY_TETHER_COLOR) {
                    ctx.save();
                    ctx.setTransform(1, 0, 0, 1, 0, 0);
                    drawHarmonicTetherEffect(
                        ctx,
                        src.worldX * scale + originX,
                        src.worldY * scale + originY,
                        dst.worldX * scale + originX,
                        dst.worldY * scale + originY,
                        scale,
                        now,
                        isReducedMotion()
                    );
                    ctx.restore();
                    invalidateStyle(target.style);
                    continue;
                }
                if (tether.kind === TetherKind.WeakBeam && tether.color === PYRAMID_BANDAGE_TETHER_COLOR) {
                    drawPyramidBandageTether(
                        ctx,
                        src.worldX * scale + originX,
                        src.worldY * scale + originY,
                        dst.worldX * scale + originX,
                        dst.worldY * scale + originY,
                        src.renderSize * scale,
                        dst.renderSize * scale,
                        scale,
                        now,
                        isReducedMotion()
                    );
                    invalidateStyle(target.style);
                    continue;
                }
                let holder = src;
                while (holder.parentKey) {
                    const parent = state.entities.get(holder.parentKey);
                    if (!parent) break;
                    holder = parent;
                }
                this.drawRepairBeam(target, src, dst, this.palette.get(holder.color).hex, tether.kind === TetherKind.Repair, now);
                continue;
            }
            if (tether.kind >= TetherKind.HarpoonFlight) {
                this.drawHarpoonLine(target, src, dst, this.palette.get(src.color).hex, tether.kind !== TetherKind.HarpoonFlight, now);
                continue;
            }

            const sx = src.worldX * scale + originX;
            const sy = src.worldY * scale + originY;
            const dx = dst.worldX * scale + originX;
            const dy = dst.worldY * scale + originY;
            const distPx = Math.hypot(dx - sx, dy - sy);
            if (distPx < 1) continue;

            const r = (tether.color >>> 16) & 0xff;
            const g = (tether.color >>> 8) & 0xff;
            const b = tether.color & 0xff;
            const rgb = `${r},${g},${b}`;
            // Diep-style darkened outline tint (75% factor)
            const dr = Math.round(r * 0.48);
            const dg = Math.round(g * 0.48);
            const db = Math.round(b * 0.48);
            const darkRgb = `${dr},${dg},${db}`;

            if (!drewAny) {
                ctx.save();
                ctx.setTransform(1, 0, 0, 1, 0, 0);
                ctx.lineCap = "round";
                ctx.lineJoin = "round";
                drewAny = true;
            }

            // 1. Soft translucent energy halo along beam
            ctx.beginPath();
            ctx.moveTo(sx, sy);
            ctx.lineTo(dx, dy);
            ctx.lineWidth = Math.max(8, (28 + 6 * pulse) * scale);
            ctx.strokeStyle = `rgba(${rgb},${(0.22 + 0.08 * pulse).toFixed(3)})`;
            ctx.stroke();

            // 2. Crisp dark diep outline border
            ctx.beginPath();
            ctx.moveTo(sx, sy);
            ctx.lineTo(dx, dy);
            ctx.lineWidth = Math.max(4.5, 16 * scale);
            ctx.strokeStyle = `rgba(${darkRgb},0.88)`;
            ctx.stroke();

            // 3. Bright violet inner energy beam
            ctx.beginPath();
            ctx.moveTo(sx, sy);
            ctx.lineTo(dx, dy);
            ctx.lineWidth = Math.max(2.5, (9.5 + 1.5 * pulse) * scale);
            ctx.strokeStyle = `rgba(${rgb},0.95)`;
            ctx.stroke();

            // 4. Animated directional energy pulses streaming from source (Leech) -> target (victim)
            const ux = (dx - sx) / distPx;
            const uy = (dy - sy) / distPx;
            const px = -uy;
            const py = ux;
            const spacingPx = Math.max(28, 120 * scale);
            const flowSpeedPx = spacingPx * 2.2;
            const offsetPx = (phase * flowSpeedPx) % spacingPx;
            const chevronLen = Math.max(4, 13 * scale);
            const chevronHalfW = Math.max(3, 8.5 * scale);

            ctx.beginPath();
            for (let d = offsetPx; d < distPx - chevronLen; d += spacingPx) {
                if (d < chevronLen) continue;
                const cx = sx + ux * d;
                const cy = sy + uy * d;
                ctx.moveTo(cx - ux * chevronLen + px * chevronHalfW, cy - uy * chevronLen + py * chevronHalfW);
                ctx.lineTo(cx + ux * chevronLen * 0.45, cy + uy * chevronLen * 0.45);
                ctx.lineTo(cx - ux * chevronLen - px * chevronHalfW, cy - uy * chevronLen - py * chevronHalfW);
            }
            ctx.lineWidth = Math.max(1.8, 4.2 * scale);
            ctx.strokeStyle = "rgba(255,255,255,0.88)";
            ctx.stroke();

            // 5. Anchor halo rings around both source (Leech) and target hulls
            const srcR = Math.max(10, (src.renderSize + 12 + 3 * pulse) * scale);
            const dstR = Math.max(10, (dst.renderSize + 12 + 3 * pulse) * scale);
            ctx.lineWidth = Math.max(2.5, 7 * scale);
            ctx.strokeStyle = `rgba(${rgb},${(0.75 + 0.15 * pulse).toFixed(3)})`;
            ctx.beginPath();
            ctx.arc(sx, sy, srcR, 0, PI2);
            ctx.stroke();
            ctx.beginPath();
            ctx.arc(dx, dy, dstR, 0, PI2);
            ctx.stroke();
        }

        if (drewAny) {
            ctx.restore();
            invalidateStyle(target.style);
        }
    }

    private drawHoldDeployPreview(
        target: EntityDrawTarget,
        state: WorldState,
        walls: Walls,
        now: number,
        inputCtx?: FrameInputContext
    ): void {
        const ab = state.ability;
        const selfEnt = state.getPlayer();
        if (!ab || !selfEnt || ab.activePhase !== AbilityActivePhase.Holding) {
            this.deployPreview.active = false;
            return;
        }
        const core = ab.coreId && CORE_BY_ID[ab.coreId];
        const talents = ownTalents(state);
        const ownTemper = core ? (account?.cores.find((u) => u.core === core.id)?.temper ?? 0) : 0;
        const spec = core
            ? getHoldDeploySpec(core.id, boostSkill(core.activeSkill, talentEffects(talents).active), ownTemper)
            : null;
        if (!spec) {
            this.deployPreview.active = false;
            return;
        }

        // 0x0C is change-only (sent once on Holding entry with initial holdProgressPermille);
        // extrapolate continuously from receivedAtMs just like AbilityHud's charge ring so the
        // ground preview expands smoothly at 60 FPS with zero extra network traffic.
        const baseHoldSec = (ab.holdProgressPermille / 1000) * (ab.holdMaxMs / 1000);
        const elapsedSec = Math.max(0, (now - ab.receivedAtMs) / 1000);
        const holdSec = Math.min(spec.maxHoldSec, baseHoldSec + elapsedSec);
        const distance = computeHoldDeployDistance(spec, holdSec);

        // Resolve exact aim world position matching input packets
        let aimX = selfEnt.worldX + Math.cos(selfEnt.worldAngle) * distance;
        let aimY = selfEnt.worldY + Math.sin(selfEnt.worldAngle) * distance;
        if (inputCtx) {
            if (inputCtx.autoSpin || inputCtx.aimAngle !== undefined) {
                const a = inputCtx.autoSpin ? inputCtx.autoSpinAngle : inputCtx.aimAngle!;
                aimX = selfEnt.worldX + Math.cos(a) * distance;
                aimY = selfEnt.worldY + Math.sin(a) * distance;
            } else {
                aimX = this.camX + (inputCtx.mouseScreenX - this.viewW * 0.5) / this.scale;
                aimY = this.camY + (inputCtx.mouseScreenY - this.viewH * 0.5) / this.scale;
            }
        }

        const pad = (spec.formation.kind === "triangle" ? spec.formation.podRadius : spec.formation.radius) + 4;
        const arena = state.arena;
        const bounds =
            arena && arena.rightX > arena.leftX + pad * 2 && arena.bottomY > arena.topY + pad * 2
                ? {
                      leftX: arena.leftX + pad,
                      rightX: arena.rightX - pad,
                      topY: arena.topY + pad,
                      bottomY: arena.bottomY - pad,
                  }
                : null;

        const landing = computeHoldDeployTarget(
            selfEnt.worldX,
            selfEnt.worldY,
            aimX,
            aimY,
            distance,
            selfEnt.worldAngle,
            bounds
        );

        const deployWalls: DeployWallContext | null =
            walls.outline || walls.boxes.length > 0
                ? {
                      outline: walls.outline,
                      solidBoxes: walls.boxes.map((w) => ({
                          x: w.worldX,
                          y: w.worldY,
                          width: w.renderSize,
                          height: w.renderWidth,
                      })),
                  }
                : null;
        const resolvedFormation =
            spec.formation.kind === "triangle"
                ? resolvePodFormationTargets(
                      selfEnt.worldX,
                      selfEnt.worldY,
                      landing.x,
                      landing.y,
                      landing.angleRad,
                      spec.formation.spacing,
                      spec.formation.count,
                      spec.formation.podRadius,
                      bounds,
                      deployWalls
                  )
                : null;
        const centerX = resolvedFormation ? resolvedFormation.center.x : landing.x;
        const centerY = resolvedFormation ? resolvedFormation.center.y : landing.y;

        this.deployPreview.active = true;
        this.deployPreview.x = centerX;
        this.deployPreview.y = centerY;
        this.deployPreview.distance = Math.hypot(centerX - selfEnt.worldX, centerY - selfEnt.worldY);
        this.deployPreview.angleRad = landing.angleRad;
        this.deployPreview.holdSec = holdSec;

        const { ctx, scale, originX, originY } = target;
        const sx0 = selfEnt.worldX * scale + originX;
        const sy0 = selfEnt.worldY * scale + originY;
        const lx = centerX * scale + originX;
        const ly = centerY * scale + originY;

        ctx.save();
        ctx.setTransform(1, 0, 0, 1, 0, 0);

        // 1. Deployable min/max range rings around owner
        ctx.beginPath();
        ctx.setLineDash([Math.max(5, 14 * scale), Math.max(4, 10 * scale)]);
        ctx.arc(sx0, sy0, spec.maxRange * scale, 0, PI2);
        ctx.lineWidth = Math.max(1.5, 3.5 * scale);
        ctx.strokeStyle = "rgba(0, 178, 225, 0.30)";
        ctx.stroke();

        ctx.beginPath();
        ctx.setLineDash([Math.max(3, 8 * scale), Math.max(3, 8 * scale)]);
        ctx.arc(sx0, sy0, spec.minRange * scale, 0, PI2);
        ctx.lineWidth = Math.max(1, 2.5 * scale);
        ctx.strokeStyle = "rgba(0, 178, 225, 0.18)";
        ctx.stroke();

        // 2. Action range preview around landing center (e.g. 600-unit laser range)
        if (spec.formation.actionRange && spec.formation.actionRange > 0) {
            ctx.beginPath();
            ctx.setLineDash([Math.max(4, 10 * scale), Math.max(4, 9 * scale)]);
            ctx.arc(lx, ly, spec.formation.actionRange * scale, 0, PI2);
            ctx.fillStyle = "rgba(0, 178, 225, 0.05)";
            ctx.fill();
            ctx.lineWidth = Math.max(1.5, 3 * scale);
            ctx.strokeStyle = "rgba(0, 178, 225, 0.36)";
            ctx.stroke();
        }

        // 3. Dashed trajectory line from tank to landing center
        ctx.beginPath();
        ctx.setLineDash([Math.max(5, 12 * scale), Math.max(4, 8 * scale)]);
        ctx.moveTo(sx0, sy0);
        ctx.lineTo(lx, ly);
        ctx.lineWidth = Math.max(2, 4.5 * scale);
        ctx.strokeStyle = "rgba(0, 178, 225, 0.78)";
        ctx.stroke();
        ctx.setLineDash([]);

        // Center landing reticle
        const retR = Math.max(4, 11 * scale);
        ctx.beginPath();
        ctx.arc(lx, ly, retR, 0, PI2);
        ctx.lineWidth = Math.max(1.5, 3 * scale);
        ctx.strokeStyle = "rgba(0, 178, 225, 0.85)";
        ctx.stroke();

        // 4. Formation ghost outlines
        if (spec.formation.kind === "triangle" && resolvedFormation) {
            const verts = resolvedFormation.points;
            if (verts.length >= 2) {
                ctx.beginPath();
                for (let i = 0; i < verts.length; i++) {
                    const vx = verts[i].x * scale + originX;
                    const vy = verts[i].y * scale + originY;
                    if (i === 0) ctx.moveTo(vx, vy);
                    else ctx.lineTo(vx, vy);
                }
                ctx.closePath();
                ctx.lineWidth = Math.max(1.5, 3 * scale);
                ctx.strokeStyle = "rgba(0, 178, 225, 0.48)";
                ctx.stroke();
            }

            const podR = Math.max(4, spec.formation.podRadius * scale);
            for (let i = 0; i < verts.length; i++) {
                const vx = verts[i].x * scale + originX;
                const vy = verts[i].y * scale + originY;
                const outward = Math.atan2(verts[i].y - centerY, verts[i].x - centerX);
                ctx.beginPath();
                for (let s = 0; s < 6; s++) {
                    const a = outward + (s * PI2) / 6;
                    const px = vx + Math.cos(a) * podR;
                    const py = vy + Math.sin(a) * podR;
                    if (s === 0) ctx.moveTo(px, py);
                    else ctx.lineTo(px, py);
                }
                ctx.closePath();
                ctx.fillStyle = "rgba(0, 178, 225, 0.30)";
                ctx.fill();
                ctx.lineWidth = Math.max(2, 4.5 * scale);
                ctx.strokeStyle = "rgba(0, 146, 188, 0.92)";
                ctx.stroke();

                // Center sensor eye dot
                ctx.beginPath();
                ctx.arc(vx, vy, Math.max(2, podR * 0.36), 0, PI2);
                ctx.fillStyle = "rgba(255, 255, 255, 0.88)";
                ctx.fill();
            }
        } else if (spec.formation.kind === "single") {
            const baseR = spec.coreId === "mars" ? spec.formation.radius * Math.SQRT2 : spec.formation.radius;
            const r = Math.max(5, baseR * scale);
            if (spec.coreId === "mars") {
                // Ghost turret barrel protruding ahead of the pentagon silhouette
                ctx.save();
                ctx.translate(lx, ly);
                ctx.rotate(landing.angleRad);
                const bLen = r * 1.52;
                const bWid = r * 0.44;
                ctx.beginPath();
                ctx.rect(0, -bWid * 0.5, bLen, bWid);
                ctx.fillStyle = "rgba(153, 153, 153, 0.45)";
                ctx.fill();
                ctx.lineWidth = Math.max(1.5, 3.5 * scale);
                ctx.strokeStyle = "rgba(0, 146, 188, 0.85)";
                ctx.stroke();
                ctx.restore();
            }
            ctx.beginPath();
            if (spec.coreId === "mars") {
                for (let s = 0; s < 5; s++) {
                    const a = landing.angleRad + (s * PI2) / 5;
                    const px = lx + Math.cos(a) * r;
                    const py = ly + Math.sin(a) * r;
                    if (s === 0) ctx.moveTo(px, py);
                    else ctx.lineTo(px, py);
                }
                ctx.closePath();
            } else {
                ctx.arc(lx, ly, r, 0, PI2);
            }
            ctx.fillStyle = "rgba(0, 178, 225, 0.28)";
            ctx.fill();
            ctx.lineWidth = Math.max(2, 4.5 * scale);
            ctx.strokeStyle = "rgba(0, 146, 188, 0.92)";
            ctx.stroke();

            if (spec.coreId === "mars") {
                // Miniature amber turret cap preview at landing center
                ctx.beginPath();
                ctx.arc(lx, ly, Math.max(2.5, spec.formation.radius * 0.44 * scale), 0, PI2);
                ctx.fillStyle = "rgba(255, 159, 56, 0.85)";
                ctx.fill();
            } else if (spec.coreId === "bagliore") {
                // Golden 4-point beacon flare + white inner diamond matching landed BaglioreBeacon
                const outerR = Math.max(3.5, spec.formation.radius * 0.72 * scale);
                const innerR = outerR * 0.38;
                ctx.beginPath();
                for (let k = 0; k < 8; k++) {
                    const a = (k * Math.PI) / 4;
                    const rad = k % 2 === 0 ? outerR : innerR;
                    const px = lx + Math.cos(a) * rad;
                    const py = ly + Math.sin(a) * rad;
                    if (k === 0) ctx.moveTo(px, py);
                    else ctx.lineTo(px, py);
                }
                ctx.closePath();
                ctx.fillStyle = "rgba(255, 216, 77, 0.88)";
                ctx.fill();
                ctx.lineWidth = Math.max(1.2, 2.5 * scale);
                ctx.strokeStyle = "rgba(184, 134, 11, 0.90)";
                ctx.stroke();

                const dR = Math.max(2, spec.formation.radius * 0.28 * scale);
                ctx.beginPath();
                ctx.moveTo(lx, ly - dR);
                ctx.lineTo(lx + dR, ly);
                ctx.lineTo(lx, ly + dR);
                ctx.lineTo(lx - dR, ly);
                ctx.closePath();
                ctx.fillStyle = "rgba(255, 255, 255, 0.92)";
                ctx.fill();
            }
        }

        ctx.restore();
        invalidateStyle(target.style);
    }

    private drawOwnDeployableOutline(target: EntityDrawTarget, e: ClientEntity): void {
        const { ctx, scale, originX, originY } = target;
        const sx = e.worldX * scale + originX;
        const sy = e.worldY * scale + originY;
        const baseR = e.sides >= 3 ? e.renderSize * Math.SQRT2 : e.renderSize;
        const outlineR = Math.max(6, (baseR + 7.5) * scale);
        const alpha = clamp01(e.renderOpacity);

        ctx.save();
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.lineJoin = "round";
        ctx.beginPath();
        if (e.sides >= 3) {
            const step = PI2 / e.sides;
            const offset = e.sides === 4 ? Math.PI * 0.25 : 0;
            for (let i = 0; i < e.sides; i++) {
                const a = e.worldAngle + offset + i * step;
                const px = sx + Math.cos(a) * outlineR;
                const py = sy + Math.sin(a) * outlineR;
                if (i === 0) ctx.moveTo(px, py);
                else ctx.lineTo(px, py);
            }
            ctx.closePath();
        } else {
            ctx.arc(sx, sy, outlineR, 0, PI2);
        }

        // Crisp white outer halo + bright cyan tactical rim around player's own deployables
        ctx.lineWidth = Math.max(3.5, 9 * scale);
        ctx.strokeStyle = `rgba(255, 255, 255, ${(0.82 * alpha).toFixed(3)})`;
        ctx.stroke();

        ctx.lineWidth = Math.max(2, 4.5 * scale);
        ctx.strokeStyle = `rgba(0, 214, 255, ${(0.95 * alpha).toFixed(3)})`;
        ctx.stroke();
        ctx.restore();
        invalidateStyle(target.style);
    }

    private drawPoisonAura(target: EntityDrawTarget, e: ClientEntity, now: number): void {
        const { ctx, style, scale, originX, originY } = target;
        const sx = e.worldX * scale + originX;
        const sy = e.worldY * scale + originY;
        const baseR = (e.sides >= 3 ? e.renderSize * Math.SQRT2 : e.renderSize) * scale;
        const alpha = clamp01(e.renderOpacity);
        if (baseR <= 1 || alpha <= 0.01) return;

        const ringR = baseR + Math.max(4, 11 * scale);
        const sprite = getPoisonAuraSprite();
        if (sprite) {
            const halfDraw = ringR / POISON_SPRITE_RING_RATIO;
            const angle = now * 0.0018 + (e.key & 31);
            const cos = Math.cos(angle), sin = Math.sin(angle);
            ctx.setTransform(cos, sin, -sin, cos, sx, sy);
            style.identity = false;
            if (style.alpha !== alpha) ctx.globalAlpha = style.alpha = alpha;
            ctx.drawImage(sprite, -halfDraw, -halfDraw, halfDraw * 2, halfDraw * 2);
            return;
        }

        const pulse = 0.5 + 0.5 * Math.sin(now * 0.007 + (e.key & 31));
        ctx.save();
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.globalAlpha = alpha;
        ctx.beginPath();
        ctx.arc(sx, sy, ringR * 1.28, 0, PI2);
        ctx.fillStyle = "rgba(130, 238, 44, 0.24)";
        ctx.fill();
        ctx.translate(sx, sy);
        ctx.rotate(now * 0.0014);
        ctx.beginPath();
        ctx.setLineDash([Math.max(4, 10 * scale), Math.max(3, 8 * scale)]);
        ctx.arc(0, 0, ringR, 0, PI2);
        ctx.lineWidth = Math.max(1.8, 3.8 * scale);
        ctx.strokeStyle = `rgba(149, 255, 46, ${(0.68 + 0.22 * pulse).toFixed(3)})`;
        ctx.stroke();
        ctx.restore();
        invalidateStyle(style);
    }

    private drawBeaconRanges(
        target: EntityDrawTarget,
        state: WorldState,
        roots: readonly ClientEntity[],
        canvasW: number,
        canvasH: number,
        now: number,
        dark: boolean
    ): void {
        const selfKey = state.camera ? state.camera.playerKey : 0;
        const selfHasBeaconTalent = state.zone ? state.zone.unit.talents.includes("beacon") : true;
        if (
            this.beaconField.draw(
                target.ctx,
                state.squad,
                state.getPlayer(),
                state.isAlive(),
                selfHasBeaconTalent,
                selfKey,
                roots,
                target.scale,
                target.originX,
                target.originY,
                canvasW,
                canvasH,
                now,
                isReducedMotion(),
                this.config.noRetina,
                dark,
                state.serverGamemode
            )
        ) {
            invalidateStyle(target.style);
        }
    }

    private drawSelfStealthHalo(target: EntityDrawTarget, selfEnt: ClientEntity, optical: boolean): void {
        const { ctx, scale, originX, originY } = target;
        const sx = selfEnt.worldX * scale + originX;
        const sy = selfEnt.worldY * scale + originY;
        const r = Math.max(12, (selfEnt.renderSize + 20) * scale);
        ctx.save();
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.beginPath();
        ctx.setLineDash([Math.max(4, 10 * scale), Math.max(3, 7 * scale)]);
        ctx.arc(sx, sy, r, 0, PI2);
        ctx.lineWidth = Math.max(2, 4 * scale);
        ctx.strokeStyle = optical ? "rgba(182, 130, 255, 0.72)" : "rgba(120, 232, 255, 0.72)";
        ctx.stroke();
        ctx.restore();
        invalidateStyle(target.style);
    }

    private drawOffscreenArrow(
        ctx: CanvasRenderingContext2D,
        targetX: number,
        targetY: number,
        color: string,
        label: string
    ): { x: number; y: number } | null {
        const dx = targetX - this.camX;
        const dy = targetY - this.camY;
        const halfW = (this.viewW * 0.5) / this.scale;
        const halfH = (this.viewH * 0.5) / this.scale;
        if (Math.abs(dx) < halfW * 0.92 && Math.abs(dy) < halfH * 0.92) return null;

        const angle = Math.atan2(dy, dx);
        const pad = 42;
        const cos = Math.cos(angle);
        const sin = Math.sin(angle);
        const { x: ax, y: ay } = computeOffscreenArrowPos(
            this.viewW,
            this.viewH,
            angle,
            pad,
            this.leaderArrowAvoidTopRight
        );

        ctx.save();
        ctx.translate(ax, ay);
        ctx.rotate(angle);
        ctx.fillStyle = color;
        ctx.beginPath();
        ctx.moveTo(14, 0);
        ctx.lineTo(-10, -9);
        ctx.lineTo(-6, 0);
        ctx.lineTo(-10, 9);
        ctx.closePath();
        ctx.fill();
        ctx.restore();

        if (label) {
            this.textCache.drawOutlined(ctx, label, ax - cos * 22, ay - sin * 22, 12, "rgba(255,255,255,0.85)", "rgba(0,0,0,0.45)", 0.2, "center");
        }
        return { x: ax, y: ay };
    }

    /** Minimap interior for a separate canvas (non-three-tier modes: Colosseum, Spiral, Sandbox, classic PvP, death). */
    public drawMinimapView(
        ctx: CanvasRenderingContext2D,
        state: WorldState,
        width: number,
        dpr: number,
        background = this.palette.background,
        height = width
    ): void {
        const arena = state.arena;
        const backingW = Math.max(1, Math.round(width * dpr));
        const backingH = Math.max(1, Math.round(height * dpr));
        if (ctx.canvas.width !== backingW) ctx.canvas.width = backingW;
        if (ctx.canvas.height !== backingH) ctx.canvas.height = backingH;
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.globalAlpha = 1;
        // Blinded players have their minimap completely cleared (02-combat.md)
        if ((state.selfEffectMask & EFFECT_BIT_BY_ID.blind) !== 0) {
            ctx.fillStyle = "rgba(14, 17, 22, 0.92)";
            ctx.fillRect(0, 0, width, height);
            ctx.setTransform(1, 0, 0, 1, 0, 0);
            return;
        }
        if (isSpiralRoom(state)) {
            drawSpiralArenaMinimap(ctx, state, width, height);
            ctx.setTransform(1, 0, 0, 1, 0, 0);
            return;
        }
        const zoneTheme = getZoneTheme(state.serverGamemode);
        if (!arena) {
            if (zoneTheme) {
                const bgCanvas = getZoneMapCanvas(zoneTheme.id, backingW, backingH, { view: "minimap" });
                ctx.drawImage(bgCanvas, 0, 0, width, height);
                if (zoneTheme.id === "fields") {
                    drawSpiralMinimapFeature(ctx, width, height, isSpiralUnlocked(state.story?.steps));
                }
            } else {
                ctx.fillStyle = background;
                ctx.fillRect(0, 0, width, height);
            }
            return;
        }
        const aw = Math.max(1, arena.rightX - arena.leftX);
        const ah = Math.max(1, arena.bottomY - arena.topY);
        if (!zoneTheme) {
            ctx.fillStyle = background;
            ctx.fillRect(0, 0, width, height);
            const atlas = this.minimapMarkers.getAtlas(arena, this.minimapEntities, backingW, this.palette);
            if (atlas) ctx.drawImage(atlas, 0, 0, width, height);
        } else {
            const bgCanvas = getZoneMapCanvas(zoneTheme.id, backingW, backingH, { view: "minimap" });
            const map = zoneMap(zoneTheme.id);
            const solo = isSoloZone(zoneTheme.id);
            const dotR = Math.max(2.6, Math.min(width, height) * 0.036);
            const spiralUnlocked = zoneTheme.id === "fields" && isSpiralUnlocked(state.story?.steps);
            let cpKey = "";
            if (!solo) {
                for (let i = 0; i < map.checkpoints.length; i++) {
                    const st = checkpointVisualState(i, state.zone, false);
                    cpKey += st === "current" ? "2" : st === "open" ? "1" : "0";
                }
            }
            const staticKey = `${canvasEpoch()}:${zoneTheme.id}:${backingW}x${backingH}:${width}x${height}:${dpr}:${arena.leftX},${arena.topY},${aw},${ah}:${getLocale()}:${isZhLocaleReady() ? 1 : 0}:${spiralUnlocked ? 1 : 0}:${cpKey}`;

            const paintStaticMinimap = (mctx: CanvasRenderingContext2D): void => {
                mctx.drawImage(bgCanvas, 0, 0, width, height);
                if (zoneTheme.id === "fields") {
                    drawSpiralMinimapFeature(mctx, width, height, spiralUnlocked);
                }
                map.checkpoints.forEach(({ x, y }, i) => {
                    const cx = ((x - arena.leftX) / aw) * width;
                    const cy = ((y - arena.topY) / ah) * height;
                    if (solo) {
                        mctx.beginPath();
                        mctx.arc(cx, cy, dotR + 1.4, 0, PI2);
                        mctx.fillStyle = "#ffffff";
                        mctx.fill();
                        mctx.beginPath();
                        mctx.arc(cx, cy, dotR, 0, PI2);
                        mctx.fillStyle = CHECKPOINT_COLOR_OPEN;
                        mctx.fill();
                        return;
                    }
                    const st = checkpointVisualState(i, state.zone, false);
                    if (st === "current") {
                        mctx.beginPath();
                        mctx.arc(cx, cy, dotR + 2.8, 0, PI2);
                        mctx.fillStyle = "#181d24";
                        mctx.fill();
                        mctx.beginPath();
                        mctx.arc(cx, cy, dotR + 1.8, 0, PI2);
                        mctx.fillStyle = "#ffffff";
                        mctx.fill();
                        mctx.beginPath();
                        mctx.arc(cx, cy, dotR + 0.7, 0, PI2);
                        mctx.fillStyle = "#181d24";
                        mctx.fill();
                    } else {
                        mctx.beginPath();
                        mctx.arc(cx, cy, dotR + 1.2, 0, PI2);
                        mctx.fillStyle = "#181d24";
                        mctx.fill();
                    }
                    mctx.beginPath();
                    mctx.arc(cx, cy, dotR, 0, PI2);
                    mctx.fillStyle = st === "locked" ? CHECKPOINT_COLOR_LOCKED : CHECKPOINT_COLOR_OPEN;
                    mctx.fill();
                });
                for (const dome of map.domes) {
                    if (dome.kind !== "stage") continue;
                    const sx = ((dome.x - arena.leftX) / aw) * width;
                    const sy = ((dome.y - arena.topY) / ah) * height;
                    const sr = (dome.radius / aw) * width;
                    mctx.beginPath();
                    mctx.arc(sx, sy, sr, 0, PI2);
                    mctx.strokeStyle = "#ffffff";
                    mctx.lineWidth = 2;
                    mctx.stroke();
                }
                for (const { x, y } of map.portals) {
                    const cx = ((x - arena.leftX) / aw) * width, cy = ((y - arena.topY) / ah) * height;
                    for (const [r, color] of [[dotR + 1.4, "#ffffff"], [dotR, PORTAL_COLOR]] as const) {
                        mctx.beginPath();
                        mctx.arc(cx, cy, r, 0, PI2);
                        mctx.fillStyle = color;
                        mctx.fill();
                    }
                }
                // Small neighbour region names at the edges where border roads lead out (no weather on minimap).
                const seamSides = cachedSeamsOf(zoneTheme.id, map.width);
                if (seamSides.length > 0) {
                    const fontPx = Math.max(11, Math.min(12, Math.min(width, height) * 0.082));
                    mctx.save();
                    mctx.font = `700 ${fontPx}px ${CANVAS_FONT}`;
                    mctx.textAlign = "center";
                    mctx.textBaseline = "middle";
                    mctx.lineJoin = "round";
                    mctx.lineWidth = Math.max(2.4, fontPx * 0.28);
                    mctx.strokeStyle = "#14181e";
                    mctx.fillStyle = "#ffffff";
                    for (let i = 0; i < seamSides.length; i++) {
                        const side = seamSides[i];
                        const mid = (side.from + side.until) * 0.5;
                        const wx = side.seam.axis === "h" ? mid : side.line;
                        const wy = side.seam.axis === "h" ? side.line : mid;
                        const label = `${seamArrow(side.seam, side.beyond)} ${t(`mode.${side.to}` as MessageKey)}`;
                        const halfW = mctx.measureText(label).width * 0.5 + 4;
                        const halfH = fontPx * 0.65 + 3;
                        let lx = ((wx - arena.leftX) / aw) * width;
                        let ly = ((wy - arena.topY) / ah) * height;
                        if (side.seam.axis === "h") ly -= side.beyond * (halfH + 1);
                        else lx -= side.beyond * (halfW + 1);
                        lx = Math.max(halfW, Math.min(width - halfW, lx));
                        ly = Math.max(halfH, Math.min(height - halfH, ly));
                        mctx.strokeText(label, lx, ly);
                        mctx.fillText(label, lx, ly);
                    }
                    mctx.restore();
                }
            };

            if (typeof document !== "undefined") {
                if (
                    !this.minimapStaticSurface ||
                    this.minimapStaticKey !== staticKey ||
                    this.minimapStaticBg !== bgCanvas
                ) {
                    releaseSurface(this.minimapStaticSurface);
                    this.minimapStaticSurface = bakeSurface(backingW, backingH, false, (sctx) => {
                        sctx.setTransform(dpr, 0, 0, dpr, 0, 0);
                        sctx.globalAlpha = 1;
                        paintStaticMinimap(sctx);
                    });
                    this.minimapStaticKey = staticKey;
                    this.minimapStaticBg = bgCanvas;
                }
                if (this.minimapStaticSurface) {
                    ctx.setTransform(1, 0, 0, 1, 0, 0);
                    ctx.drawImage(this.minimapStaticSurface, 0, 0);
                    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
                } else {
                    paintStaticMinimap(ctx);
                }
            } else {
                paintStaticMinimap(ctx);
            }
            const tracked = state.story && originOf(zoneTheme.id) ? getTrackedText() : null;
            const trackedId = tracked ? tracked.place.id : null;
            const flagSize = Math.max(6.5, dotR * 1.9);
            const self = state.getPlayer();
            const selfPos = self ? { x: self.worldX, y: self.worldY } : null;
            for (const storyTarget of storyTargetPlaces(zoneTheme.id, state.story, state.zone?.open, selfPos)) {
                if (storyTarget.zone !== zoneTheme.id) continue;
                if (
                    tracked &&
                    tracked.zone === storyTarget.zone &&
                    (storyTarget.id ? storyTarget.id === trackedId : storyTarget.x === tracked.place.x && storyTarget.y === tracked.place.y)
                ) {
                    continue;
                }
                drawStoryTargetMarker(
                    ctx,
                    ((storyTarget.x - arena.leftX) / aw) * width,
                    ((storyTarget.y - arena.topY) / ah) * height,
                    flagSize
                );
            }
            if (tracked) {
                if (tracked.zone === zoneTheme.id) {
                    drawStoryTargetMarker(
                        ctx,
                        ((tracked.place.x - arena.leftX) / aw) * width,
                        ((tracked.place.y - arena.topY) / ah) * height,
                        flagSize,
                        TRACKED_TEXT_COLOR
                    );
                } else if (originOf(tracked.zone)) {
                    const from = localToWorld(zoneTheme.id, self ? self.worldX : 0, self ? self.worldY : 0);
                    const to = localToWorld(tracked.zone, tracked.place.x, tracked.place.y);
                    const dx = to.wx - from.wx;
                    const dy = to.wy - from.wy;
                    if (dx !== 0 || dy !== 0) {
                        drawMinimapEdgeArrow(ctx, width, height, Math.atan2(dy, dx), TRACKED_TEXT_COLOR);
                    }
                }
            }
            for (const {x,y} of state.superMarkers.values()) {
                drawSuperMarker(ctx,(x-arena.leftX)/aw*width,(y-arena.topY)/ah*height,Math.max(7,dotR*1.7));
            }
            // Vivid squadmate diamond markers on minimap
            const mateR = Math.max(3.6, Math.min(width, height) * 0.056);
            for (const mate of state.squad?.markers ?? []) {
                const mx = ((mate.x - arena.leftX) / aw) * width;
                const my = ((mate.y - arena.topY) / ah) * height;
                ctx.beginPath();
                ctx.moveTo(mx, my - mateR);
                ctx.lineTo(mx + mateR, my);
                ctx.lineTo(mx, my + mateR);
                ctx.lineTo(mx - mateR, my);
                ctx.closePath();
                ctx.fillStyle = "#ffe869";
                ctx.fill();
                ctx.lineWidth = 1.6;
                ctx.strokeStyle = "#161b22";
                ctx.stroke();
                if (mate.beacon?.ready !== undefined) {
                    drawMapBeaconMark(ctx, mx + mateR * 1.65, my - mateR * 0.05, Math.max(9.5, mateR * 1.6), mate.beacon.ready === 0);
                }
            }
        }
        for (const { x, y } of state.eyeMarkers) {
            drawEyeMarker(ctx, (x - arena.leftX) / aw * width, (y - arena.topY) / ah * height);
        }
        if (this.config.minimapViewport) {
            const vw = (this.viewW / this.scale / aw) * width;
            const vh = (this.viewH / this.scale / ah) * height;
            ctx.globalAlpha = 0.12;
            ctx.fillStyle = "#000000";
            ctx.fillRect(
                ((this.camX - arena.leftX) / aw) * width - vw * 0.5,
                ((this.camY - arena.topY) / ah) * height - vh * 0.5,
                vw,
                vh
            );
            ctx.globalAlpha = 1;
        }
        const player = state.getPlayer();
        if (!player) return;
        const unit = zoneTheme ? Math.max(5.2, Math.min(width, height) * 0.052) : Math.min(width, height) * 0.02;
        const halfBase = unit * Math.sqrt(3) * 0.5;
        ctx.translate(((player.worldX - arena.leftX) / aw) * width, ((player.worldY - arena.topY) / ah) * height);
        ctx.rotate(player.worldAngle);
        ctx.beginPath();
        ctx.moveTo(-0.75 * unit, halfBase);
        ctx.lineTo(-0.75 * unit, -halfBase);
        ctx.lineTo(1.5 * unit, 0);
        ctx.closePath();
        if (zoneTheme) {
            ctx.lineWidth = 2.6;
            ctx.strokeStyle = "#11151a";
            ctx.lineJoin = "round";
            ctx.stroke();
            ctx.fillStyle = "#ffffff";
            ctx.fill();
        } else {
            ctx.fillStyle = "#11151a";
            ctx.fill();
        }
        ctx.setTransform(1, 0, 0, 1, 0, 0);
    }
}

function drawMinimapEdgeArrow(
    ctx: CanvasRenderingContext2D,
    width: number,
    height: number,
    angle: number,
    color: string
): void {
    const size = Math.max(5.5, Math.min(7.5, Math.min(width, height) * 0.068));
    const pad = size + 2.5;
    const rx = Math.max(1, width * 0.5 - pad);
    const ry = Math.max(1, height * 0.5 - pad);
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    const tx = Math.abs(cos) > 1e-6 ? rx / Math.abs(cos) : Infinity;
    const ty = Math.abs(sin) > 1e-6 ? ry / Math.abs(sin) : Infinity;
    const dist = Math.min(tx, ty);
    const ax = width * 0.5 + cos * dist;
    const ay = height * 0.5 + sin * dist;

    ctx.save();
    ctx.translate(ax, ay);
    ctx.rotate(angle);
    ctx.beginPath();
    ctx.moveTo(size * 0.95, 0);
    ctx.lineTo(-size * 0.72, -size * 0.74);
    ctx.lineTo(-size * 0.36, 0);
    ctx.lineTo(-size * 0.72, size * 0.74);
    ctx.closePath();
    ctx.lineJoin = "round";
    ctx.lineWidth = 2.6;
    ctx.strokeStyle = "#161b22";
    ctx.stroke();
    ctx.fillStyle = color;
    ctx.fill();
    ctx.restore();
}

function isAttachedTankShield(e: ClientEntity): boolean {
    return (
        e.parentKey === 0 &&
        e.ownerKey !== 0 &&
        (e.styleFlags & StyleFlags.isShield) !== 0 &&
        e.name !== "ground:forge:slab"
    );
}

function drawLayer(e: ClientEntity): number {
    if ((e.styleFlags & StyleFlags.renderFirst) !== 0) return -1;
    if (isAttachedTankShield(e)) return 1;
    return 0;
}

function sortByDrawOrder(arr: ClientEntity[]): void {
    for (let i = 1; i < arr.length; i++) {
        const cur = arr[i];
        const layer = drawLayer(cur);
        let j = i - 1;
        while (j >= 0) {
            const prev = arr[j];
            const prevLayer = drawLayer(prev);
            if (prevLayer < layer || (prevLayer === layer && prev.zIndex <= cur.zIndex)) break;
            arr[j + 1] = prev;
            j--;
        }
        arr[j + 1] = cur;
    }
}
