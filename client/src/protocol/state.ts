import type {
    AbilityActivePhaseValue,
    AbilityPassiveStatusValue,
    BuildInfoRecord,
    ChatChannelValue,
    ChatMessage,
    ChatPeersPayload,
    CircuitDef,
    CoreId,
    DamageMeterSnapshot,
    EffectId,
    EtchQuality,
    TetherKindValue,
    VisualEventKindValue,
} from "../../../shared/src";
import { ChatChannel, RELEASED, VisualEventKind, retune, type TuningState } from "../../../shared/src";
import type { SquadUpdate } from "../../../shared/src/expedition";
import type { SpiralState } from "../../../shared/src/spiral";
import { ElementWorldState } from "../elements/state";
import { GroundDrops } from "./groundDrops";
import {
    ArenaFlags,
    CameraFlags,
    ColorId,
    ComponentBit,
    HealthFlags,
    StyleFlags,
} from "./constants";

export interface NotificationItem {
    text: string;
    color: number;
    id: string;
    createdAt: number;
    expiresAt: number; // Infinity when duration <= 0
}

export interface SelfEffectState {
    readonly effectId: EffectId;
    readonly remainingMs: number;
    readonly receivedAtMs: number;
    readonly stacks: number;
    readonly frozen: boolean;
    readonly permanent: boolean;
}

export interface ImmunePopupItem {
    readonly entityKey: number;
    readonly effectId: EffectId;
    readonly createdAt: number;
    readonly expiresAt: number;
}

export interface ProgramBarrelState {
    readonly weaponIndex: number;
    readonly quality: EtchQuality;
    readonly mana: number;
    readonly manaMax: number;
    readonly manaRegen: number;
    readonly framesPerSecond: number;
    readonly delay: number;
    readonly recharge: number;
    readonly waitTotal: number;
    readonly uses: readonly { circuit: CircuitDef; remaining: number }[];
}

export interface ProgramHudState {
    readonly receivedAtMs: number;
    readonly merit: number;
    readonly usesMerit: boolean;
    readonly barrels: readonly ProgramBarrelState[];
}

export interface AbilityClientState {
    readonly coreId: CoreId | null;
    readonly activePhase: AbilityActivePhaseValue;
    readonly activeFlags: number;
    readonly cooldownRemainingMs: number;
    readonly cooldownTotalMs: number;
    readonly charges: number;
    readonly maxCharges: number;
    readonly activeRemainingMs: number;
    readonly activeTotalMs: number;
    readonly holdProgressPermille: number;
    readonly holdMaxMs: number;
    readonly passiveStatus: AbilityPassiveStatusValue;
    readonly passiveFlags: number;
    readonly passiveCooldownRemainingMs: number;
    readonly passiveCooldownTotalMs: number;
    readonly passiveCharges: number;
    readonly passiveMaxCharges: number;
    readonly passiveTriggerCount: number;
    readonly receivedAtMs: number;
}

export interface VisualEventItem {
    readonly kind: VisualEventKindValue;
    readonly x: number;
    readonly y: number;
    readonly radius: number;
    readonly color: number;
    readonly durationMs: number;
    readonly createdAt: number;
    readonly expiresAt: number;
    /** The far end, for what goes from one point to another. */
    readonly to?: { readonly x: number; readonly y: number };
    /** Optional entity key whose resolved world position this aura follows (0ms prediction). */
    readonly anchorKey?: number;
}

export interface TetherBeamState {
    readonly kind: TetherKindValue;
    readonly sourceKey: number;
    readonly targetKey: number;
    readonly color: number;
}

export interface DamagePopupItem {
    readonly seq: number;
    readonly entityKey: number;
    readonly amount: number;
    readonly crit: boolean;
    readonly x: number;
    readonly y: number;
    readonly createdAt: number;
    readonly expiresAt: number;
}

export interface DamageMeterClientState extends DamageMeterSnapshot {
    readonly targetRarity: number;
    readonly frozen: boolean;
    readonly showHitRate: boolean;
    readonly receivedAtMs: number;
}

export const IMMUNE_POPUP_DURATION_MS = 1100;
export const IMMUNE_BANNER_DURATION_MS = 1600;
export const DAMAGE_POPUP_DURATION_MS = 900;
const MAX_DAMAGE_POPUPS = 64;
const MAX_VISUAL_EVENTS = 64;
const LANDING_GRACE_MS = 400;

export const NOTIFICATION_FADE_MS = 300;
const MAX_NOTIFICATIONS = 64;
const INTERP_MS = 100.0; // Official diep.io WASM interpolation window (Func 403 / Func 55 / Func 200)
export const DAMAGE_FLASH_MS = 150;
const PI = Math.PI;
const PI2 = Math.PI * 2;

function clamp01(v: number): number {
    return v <= 0 ? 0 : v >= 1 ? 1 : v;
}

function smoothstep(t: number): number {
    return t * t * (3.0 - 2.0 * t);
}

function sampleFloat(prev: number, value: number, start: number, now: number): number {
    if (start < 0 || prev === value || now >= start + INTERP_MS) return value;
    const t = clamp01((now - start) / INTERP_MS);
    return Math.fround(prev + Math.fround(value - prev) * smoothstep(t));
}

export function shortestAngleDiff(from: number, to: number): number {
    let diff = (to - from) % PI2;
    if (diff >= PI) diff -= PI2;
    else if (diff < -PI) diff += PI2;
    return diff;
}

export interface SampledPose {
    x: number;
    y: number;
    angle: number;
    size: number;
    width: number;
    opacity: number;
    health: number;
    borderWidth: number;
}

/** Sample from the last health change so two draws of the same bar never advance it twice. */
export class HealthRemainder {
    private edge = 0;
    private holdUntil = 0;

    public reset(): void {
        this.edge = this.holdUntil = 0;
    }

    public update(before: number, after: number, now: number): void {
        if (before === after) return;
        const edge = this.at(before, now);
        if (after >= edge) return this.reset();
        this.edge = edge;
        this.holdUntil = after < before ? now + 250 : Math.max(now, this.holdUntil);
    }

    public at(health: number, now: number): number {
        if (health >= this.edge) return health;
        if (now <= this.holdUntil) return this.edge;
        const gap = (this.edge - health) * Math.pow(0.1, (now - this.holdUntil) / 300);
        return gap < 0.0001 ? health : health + gap;
    }
}

export type ChatLogLine = ChatMessage & {
    receivedAtMs: number;
    anchor: number;
    system?: true;
    outgoing?: true;
    local?: "info" | "ok" | "error";
};

export type SquadMarker = SquadUpdate["markers"][number] & { remainder?: HealthRemainder };

/**
 * Pooled flat entity record replicating diep.io WASM's exact per-field 100ms
 * continuous interpolation (Func 403 / Func 55 / Func 200):
 * - X / Y: linear over 100.0 ms from evaluated current value to new server target
 * - Angle / Size / Width / Opacity / Health / BorderWidth: cubic smoothstep over 100.0 ms
 * Zero heap allocations per packet and per frame.
 */
export class ClientEntity {
    public key = 0;
    public id = 0;
    public hash = 0;
    public mask = 0;

    // Relations
    public parentKey = 0;
    public ownerKey = 0;
    public teamKey = 0;

    // Authoritative latest-tick state (also the interpolation targets)
    public x = 0;
    public y = 0;
    public angle = 0;
    /** Exact quantized wire angle (rad * 64) and 2nd-order motion deltas for coretank/21 decoding. */
    public a = 0;
    public vx = 0;
    public vy = 0;
    public va = 0;
    public posFlags = 0;

    public physFlags = 0;
    public sides = 0;
    public size = 0;
    public width = 0;
    public absorbtionFactor = 1;
    public pushFactor = 8;

    public styleFlags = StyleFlags.isVisible;
    public color = ColorId.Border;
    public borderWidth = 7.5;
    public opacity = 1;
    public zIndex = 0;

    public barrelFlags = 0;
    public reloadTime = 15;
    public trapezoidDirection = 0;

    public healthFlags = 0;
    public health = 1;
    public maxHealth = 1;

    public nameFlags = 0;
    public name = "";
    public score = 0;

    public teamColor = ColorId.Border;
    public mothershipX = 0;
    public mothershipY = 0;
    public teamFlags = 0;

    // Arena (only populated on arena entity)
    public arenaFlags = ArenaFlags.showsLeaderArrow;
    public leftX = -11150;
    public topY = -11150;
    public rightX = 11150;
    public bottomY = 11150;
    public scoreboardAmount = 0;
    public scoreboardNames: string[] = Array(10).fill("");
    public scoreboardScores: Float64Array = new Float64Array(10);
    public scoreboardColors: Uint32Array = new Uint32Array(10);
    public scoreboardSuffixes: string[] = Array(10).fill("");
    public scoreboardTanks: Int32Array = new Int32Array(10);
    public leaderX = 0;
    public leaderY = 0;
    public playersNeeded = 1;
    public ticksUntilStart = 250;

    // Camera (only populated on camera entity)
    public unusedClientId = 0;
    public cameraFlags = CameraFlags.usesCameraCoords;
    public playerKey = 0;
    public fov = 0.35;
    public level = 1;
    public tank = 53;
    public levelbarProgress = 0;
    public levelbarMax = 0;
    public statsAvailable = 0;
    public statNames: string[] = Array(8).fill("");
    public statLevels: Int32Array = new Int32Array(8);
    public statLimits: Int32Array = new Int32Array(8);
    public cameraX = 0;
    public cameraY = 0;
    public cameraScore = 0;
    public respawnLevel = 0;
    public killedBy = "";
    public spawnTick = 0;
    public deathTick = -1;
    public tankOverride = "";
    public movementSpeed = 0;

    // Flat per-field WASM InterpFloat state (prev value + last update timestamp in ms, -1 = uninitialized)
    public ixPrev = 0;
    public ixMs = -1;
    public iyPrev = 0;
    public iyMs = -1;
    public iaPrev = 0;
    public iaMs = -1;
    public isPrev = 0;
    public isMs = -1;
    public iwPrev = 0;
    public iwMs = -1;
    public ioPrev = 1;
    public ioMs = -1;
    public ihPrev = 1;
    public ihMs = -1;
    private maxHealthPrev = 1;
    private maxHealthMs = -1;
    private scorePrev = 0;
    private scoreMs = -1;
    public ibPrev = 7.5;
    public ibMs = -1;

    // Client-only animation timestamps & resolved frame state
    public createdAtMs = 0;
    public nameChangedMs = 0;
    public lastDamageMs = -1e9; // Start of the current flash; rapid hits do not restart it.
    private lastImpactMs = -1;
    private shakeFrom = 0;
    public flashStartMs = 0;    // Func 200: 100ms alternating 30%-white spawn invincibility
    public lastShotMs = -1e9;   // Func 1026: half-sine recoil over trunc(clamp(reloadTime, 1, 7)) ticks
    public healthBarAlpha = 0;  // Func 807: +dt/50ms fade-in, -dt/300ms fade-out
    public readonly healthRemainder = new HealthRemainder();
    public nameplateAlpha = 0;  // Func 804: per-frame viewport fade, independent of spawn pop-in.
    public createdTick = 0;
    public lastUpdatedTick = 0;
    public readonly childrenBelow: ClientEntity[] = [];
    public readonly childrenAbove: ClientEntity[] = [];
    public worldX = 0;
    public worldY = 0;
    public worldAngle = 0;
    public overlayOpacity = 1; // Sampled style alpha without the body-only spawn fade.
    public renderOpacity = 1; // Sampled alpha including spawn fade, before compositing.
    public renderSize = 0;
    public renderWidth = 0;
    public renderHealth = 1;
    public renderBorderWidth = 7.5;
    public renderScaleMul = 1;
    public shieldAnchored = false;
    public shieldAngleOff = 0;
    public shieldDistRatio = 0;
    public transformStamp = -1;
    public listIndex = -1;

    public reset(key: number, mask: number, tick: number, now: number): void {
        this.key = key;
        this.id = key & 0xffff;
        this.hash = (key - this.id) / 0x10000;
        this.mask = mask;

        this.parentKey = 0;
        this.ownerKey = 0;
        this.teamKey = 0;

        this.x = 0;
        this.y = 0;
        this.angle = 0;
        this.a = 0;
        this.vx = 0;
        this.vy = 0;
        this.va = 0;
        this.posFlags = 0;

        this.physFlags = 0;
        this.sides = 0;
        this.size = 0;
        this.width = 0;
        this.absorbtionFactor = 1;
        this.pushFactor = 8;

        this.styleFlags = StyleFlags.isVisible;
        this.color = ColorId.Border;
        this.borderWidth = 7.5;
        this.opacity = 1;
        this.zIndex = 0;

        this.barrelFlags = 0;
        this.reloadTime = 15;
        this.trapezoidDirection = 0;

        this.healthFlags = 0;
        this.health = 1;
        this.maxHealth = 1;

        this.nameFlags = 0;
        this.name = "";
        this.score = 0;

        this.teamColor = ColorId.Border;
        this.mothershipX = 0;
        this.mothershipY = 0;
        this.teamFlags = 0;

        if (mask & ComponentBit.Arena) {
            this.arenaFlags = ArenaFlags.showsLeaderArrow;
            this.leftX = -11150;
            this.topY = -11150;
            this.rightX = 11150;
            this.bottomY = 11150;
            this.scoreboardAmount = 0;
            this.scoreboardNames.fill("");
            this.scoreboardScores.fill(0);
            this.scoreboardColors.fill(ColorId.ScoreboardBar);
            this.scoreboardSuffixes.fill("");
            this.scoreboardTanks.fill(0);
            this.leaderX = 0;
            this.leaderY = 0;
            this.playersNeeded = 1;
            this.ticksUntilStart = 250;
        }

        if (mask & ComponentBit.Camera) {
            this.unusedClientId = 0;
            this.cameraFlags = CameraFlags.usesCameraCoords;
            this.playerKey = 0;
            this.fov = 0.35;
            this.level = 1;
            this.tank = 53;
            this.levelbarProgress = 0;
            this.levelbarMax = 0;
            this.statsAvailable = 0;
            this.statNames.fill("");
            this.statLevels.fill(0);
            this.statLimits.fill(0);
            this.cameraX = 0;
            this.cameraY = 0;
            this.cameraScore = 0;
            this.respawnLevel = 0;
            this.killedBy = "";
            this.spawnTick = 0;
            this.deathTick = -1;
            this.tankOverride = "";
            this.movementSpeed = 0;
        }

        this.ixPrev = 0;
        this.ixMs = -1;
        this.iyPrev = 0;
        this.iyMs = -1;
        this.iaPrev = 0;
        this.iaMs = -1;
        this.isPrev = 0;
        this.isMs = -1;
        this.iwPrev = 0;
        this.iwMs = -1;
        this.ioPrev = 1;
        this.ioMs = -1;
        this.ihPrev = 1;
        this.ihMs = -1;
        this.maxHealthPrev = 1;
        this.maxHealthMs = -1;
        this.scorePrev = 0;
        this.scoreMs = -1;
        this.ibPrev = 7.5;
        this.ibMs = -1;

        this.createdAtMs = now;
        this.nameChangedMs = now;
        this.lastDamageMs = -1e9;
        this.lastImpactMs = -1;
        this.shakeFrom = 0;
        this.flashStartMs = 0;
        this.lastShotMs = -1e9;
        this.healthBarAlpha = 0;
        this.healthRemainder.reset();
        this.nameplateAlpha = 0;
        this.createdTick = tick;
        this.lastUpdatedTick = tick;
        this.childrenBelow.length = 0;
        this.childrenAbove.length = 0;
        this.renderScaleMul = 1;
        this.shieldAnchored = false;
        this.shieldAngleOff = 0;
        this.shieldDistRatio = 0;
        this.transformStamp = -1;
    }

    /** Initialize all InterpFloat slots cleanly on entity creation (Func 403 creation branch). */
    public initInterp(now: number): void {
        this.ixPrev = this.x;
        this.ixMs = now;
        this.iyPrev = this.y;
        this.iyMs = now;
        this.iaPrev = this.angle;
        this.iaMs = now;
        this.isPrev = this.size;
        this.isMs = now;
        this.iwPrev = this.width;
        this.iwMs = now;
        this.ioPrev = this.opacity;
        this.ioMs = now;
        this.ihPrev = this.health;
        this.ihMs = now;
        this.maxHealthPrev = this.maxHealth;
        this.maxHealthMs = now;
        this.scorePrev = this.score;
        this.scoreMs = now;
        this.ibPrev = this.borderWidth;
        this.ibMs = now;
        this.createdAtMs = now;
        this.nameChangedMs = now;
        if ((this.styleFlags & StyleFlags.isFlashing) !== 0) {
            this.flashStartMs = now;
        }
    }

    // --- Exact WASM Func 403 per-field update setters ---
    public updateX(val: number, now: number): void {
        if (this.ixMs >= 0) {
            const t = clamp01((now - this.ixMs) / INTERP_MS);
            this.ixPrev = this.ixPrev + (this.x - this.ixPrev) * t;
        } else {
            this.ixPrev = val;
        }
        this.x = val;
        this.ixMs = now;
    }

    public updateY(val: number, now: number): void {
        if (this.iyMs >= 0) {
            const t = clamp01((now - this.iyMs) / INTERP_MS);
            this.iyPrev = this.iyPrev + (this.y - this.iyPrev) * t;
        } else {
            this.iyPrev = val;
        }
        this.y = val;
        this.iyMs = now;
    }

    public updateAngle(val: number, now: number): void {
        if (this.iaMs >= 0) {
            const t = clamp01((now - this.iaMs) / INTERP_MS);
            this.iaPrev = this.iaPrev + shortestAngleDiff(this.iaPrev, this.angle) * smoothstep(t);
        } else {
            this.iaPrev = val;
        }
        this.angle = val;
        this.iaMs = now;
    }

    public updateSize(val: number, now: number): void {
        if (this.isMs >= 0) {
            const t = clamp01((now - this.isMs) / INTERP_MS);
            this.isPrev = this.isPrev + (this.size - this.isPrev) * smoothstep(t);
        } else {
            this.isPrev = val;
        }
        this.size = val;
        this.isMs = now;
    }

    public updateWidth(val: number, now: number): void {
        if (this.iwMs >= 0) {
            const t = clamp01((now - this.iwMs) / INTERP_MS);
            this.iwPrev = this.iwPrev + (this.width - this.iwPrev) * smoothstep(t);
        } else {
            this.iwPrev = val;
        }
        this.width = val;
        this.iwMs = now;
    }

    public updateOpacity(val: number, now: number): void {
        if (this.ioMs >= 0) {
            const t = clamp01((now - this.ioMs) / INTERP_MS);
            this.ioPrev = this.ioPrev + (this.opacity - this.ioPrev) * smoothstep(t);
        } else {
            this.ioPrev = val;
        }
        this.opacity = val;
        this.ioMs = now;
    }

    public updateHealth(val: number, now: number, hit = false): void {
        // A redundant wire value must not restart only one half of a full-health tween.
        if (val === this.health) return;
        // The maximum precedes health in the same packet on a level or loadout change.
        if (this.maxHealth > 0 && this.maxHealthMs !== now) {
            this.healthRemainder.update(clamp01(this.health / this.maxHealth), clamp01(val / this.maxHealth), now);
            if (hit && this.health - val >= this.maxHealth * 0.02) {
                this.shakeFrom = this.shakeRadius(now);
                this.lastImpactMs = now;
            }
        }
        this.ihPrev = this.ihMs < 0 ? val : sampleFloat(this.ihPrev, this.health, this.ihMs, now);
        this.health = val;
        this.ihMs = now;
    }

    public updateMaxHealth(val: number, now: number): void {
        if (val === this.maxHealth) return;
        this.healthRemainder.reset();
        this.maxHealthPrev = this.maxHealthMs < 0 ? val : this.evalMaxHealth(now);
        this.maxHealth = val;
        this.maxHealthMs = now;
    }

    public evalMaxHealth(now: number): number {
        return sampleFloat(this.maxHealthPrev, this.maxHealth, this.maxHealthMs, now);
    }

    /** A new impact picks up the current radius, even between frames. Release twice as fast as attack. */
    public shakeRadius(now: number): number {
        if (this.lastImpactMs < 0) return 0;
        const elapsed = Math.max(0, now - this.lastImpactMs);
        const rise = Math.min(elapsed, 150);
        const radius = 5 - (5 - this.shakeFrom) * Math.exp(-rise / 50);
        return radius * Math.exp(-2 * (elapsed - rise) / 50);
    }

    public updateScore(val: number, now: number): void {
        this.scorePrev = this.scoreMs < 0 ? val : this.evalScore(now);
        this.score = val;
        this.scoreMs = now;
    }

    public evalScore(now: number): number {
        return sampleFloat(this.scorePrev, this.score, this.scoreMs, now);
    }

    public updateBorderWidth(val: number, now: number): void {
        if (this.ibMs >= 0) {
            const t = clamp01((now - this.ibMs) / INTERP_MS);
            this.ibPrev = this.ibPrev + (this.borderWidth - this.ibPrev) * smoothstep(t);
        } else {
            this.ibPrev = val;
        }
        this.borderWidth = val;
        this.ibMs = now;
    }

    /** Exact WASM Func 55 linear X evaluation at `now`. */
    public evalX(now: number): number {
        if (this.ixMs < 0) return this.x;
        const t = clamp01((now - this.ixMs) / INTERP_MS);
        return this.ixPrev + (this.x - this.ixPrev) * t;
    }

    /** Exact WASM Func 55 linear Y evaluation at `now`. */
    public evalY(now: number): number {
        if (this.iyMs < 0) return this.y;
        const t = clamp01((now - this.iyMs) / INTERP_MS);
        return this.iyPrev + (this.y - this.iyPrev) * t;
    }

    /** Ends a running position interpolation at the server's latest position. */
    public snapPosition(): void {
        this.ixPrev = this.x;
        this.iyPrev = this.y;
    }

    /** Exact WASM Func 55 / Func 200 continuous evaluation at timestamp `now` (zero allocations). */
    public sampleAtTime(now: number, out: SampledPose): void {
        if (this.ixMs >= 0) {
            const t = clamp01((now - this.ixMs) / INTERP_MS);
            out.x = this.ixPrev + (this.x - this.ixPrev) * t;
        } else {
            out.x = this.x;
        }

        if (this.iyMs >= 0) {
            const t = clamp01((now - this.iyMs) / INTERP_MS);
            out.y = this.iyPrev + (this.y - this.iyPrev) * t;
        } else {
            out.y = this.y;
        }

        if (this.iaMs >= 0) {
            const t = clamp01((now - this.iaMs) / INTERP_MS);
            out.angle = this.iaPrev + shortestAngleDiff(this.iaPrev, this.angle) * smoothstep(t);
        } else {
            out.angle = this.angle;
        }

        if (this.isMs >= 0) {
            const t = clamp01((now - this.isMs) / INTERP_MS);
            out.size = this.isPrev + (this.size - this.isPrev) * smoothstep(t);
        } else {
            out.size = this.size;
        }

        if (this.iwMs >= 0) {
            const t = clamp01((now - this.iwMs) / INTERP_MS);
            out.width = this.iwPrev + (this.width - this.iwPrev) * smoothstep(t);
        } else {
            out.width = this.width;
        }

        if (this.ioMs >= 0) {
            const t = clamp01((now - this.ioMs) / INTERP_MS);
            out.opacity = this.ioPrev + (this.opacity - this.ioPrev) * smoothstep(t);
        } else {
            out.opacity = this.opacity;
        }

        out.health = sampleFloat(this.ihPrev, this.health, this.ihMs, now);

        if (this.ibMs >= 0) {
            const t = clamp01((now - this.ibMs) / INTERP_MS);
            out.borderWidth = this.ibPrev + (this.borderWidth - this.ibPrev) * smoothstep(t);
        } else {
            out.borderWidth = this.borderWidth;
        }
    }
}

export interface SandboxToolbarState {
    god: boolean;
    nocd: boolean;
    meter: boolean;
    hasDeathPos: boolean;
}

export class WorldState {
    public entities = new Map<number, ClientEntity>();
    public entityList: ClientEntity[] = [];
    private pool: ClientEntity[] = [];

    public arena: ClientEntity | null = null;
    public camera: ClientEntity | null = null;
    public teams: ClientEntity[] = [];

    public tick = 0;
    public lastUpdateTime = 0;
    public prevUpdateTime = 0;
    public tickIntervalMs = 40;
    public arrivalJitterMs = 4;

    public serverGamemode = "";
    public serverHost = "";
    public serverLayout = "";
    public globalPlayerCount = 0;
    public permissionLevel = -1;
    public accepted = false;
    public outdatedHash = "";
    public lastLoadoutError = "";

    public notifications: NotificationItem[] = [];
    public readonly chatMessages: ChatLogLine[] = [];
    public chatPeers?: ChatPeersPayload;
    public chatPeersRevision = 0;
    public builds = new Map<number, BuildInfoRecord>();
    public entityEffects = new Map<number, number>();
    public entityCracks = new Map<number, { stacks: number; until: number }>();
    public entityPendingPoison = new Map<number, number>();
    public readonly elements = new ElementWorldState();
    public selfEffects: SelfEffectState[] = [];
    /** Fraction of the own tank's unpenalized maximum health locked by Overload. */
    public lockedHealth = 0;
    public selfEffectMask = 0;
    public selfEffectsRevision = 0;
    public immunePopups: ImmunePopupItem[] = [];
    public lastImmuneBanner: { readonly effectId: EffectId; readonly createdAt: number; readonly expiresAt: number } | null = null;
    public ability: AbilityClientState | null = null;
    public programHud: ProgramHudState | null = null;
    public abilityRevision = 0;
    public visualEvents: VisualEventItem[] = [];
    /** Persistent segments must neither evict warnings nor be evicted by the burst queue. */
    public readonly programEvents: VisualEventItem[] = [];
    private programPruneTick = -1;
    public tethers: TetherBeamState[] = [];
    public tetherRevision = 0;
    public sandboxState: SandboxToolbarState = {
        god: false,
        nocd: false,
        meter: false,
        hasDeathPos: false,
    };
    public sandboxStateRevision = 0;
    public damagePopups: DamagePopupItem[] = [];
    public dummyDps = new Map<number, number>();
    public damageMeter: DamageMeterClientState | null = null;
    public damageMeterRevision = 0;
    /** In the Sandbox: what has been tuned, a new object with every message. The catalogue in this page follows it. */
    public tuning: TuningState | null = null;
    private nextDamagePopupSeq = 1;

    // Performance telemetry
    public lastDecodeUs = 0;
    public lastPacketBytes = 0;
    public packetsReceived = 0;

    public pvpRewards: import("../../../shared/src/account").PvpReward[] = [];
    public zone?: import("../../../shared/src/expedition").ZoneState;
    public readonly crossing: { side?: import("../../../shared/src/world").SeamSide; distance: number; active: boolean } = {
        distance: Infinity, active: false,
    };
    /** What the last death in the Colosseum has cost, and the barrels the opponent got. It may arrive before the death screen. */
    public lostBounty?: { score: number; tier: number; count: number; receivedAtMs: number };
    public squad?: Omit<SquadUpdate, "markers"> & { markers: SquadMarker[] };
    /** The invitation to show; its time left counts from `receivedAtMs`. The server takes it away when it ends. */
    public squadInvite?: import("../../../shared/src/squad").SquadInvite & { receivedAtMs: number };
    /** The latest result, a new object each time. */
    public squadInviteResult?: import("../../../shared/src/squad").SquadInviteResult & { receivedAtMs: number };
    /** The bars at the top, a new array and new objects with every message: the Boss, who has a phase, then the Super. */
    public zoneStakes: readonly import("../../../shared/src/expedition").ZoneStake[] = [];
    public zoneBars: readonly (import("../../../shared/src/expedition").ZoneBar & { remainder?: HealthRemainder })[] = [];
    public readonly groundDrops = new GroundDrops();
    /** A new object with every message. The events wait until the HUD has shown them. */
    public story?: import("../../../shared/src/story").StoryUpdate;
    public readonly storyEvents: NonNullable<import("../../../shared/src/story").StoryUpdate["events"]> = [];
    public readonly superEvents: import("../../../shared/src/expedition").SuperEvent[] = [];
    public readonly openedCheckpoints: number[] = [];
    /** Null without the Dash talent. `nextMs` counted at `received`. */
    public dash: { charges: number; max: number; nextMs: number; distance: number; ticks: number; pursuit: boolean; received: number } | null = null;
    /** One input edge may arrive and be released between render frames. */
    public dashPress?: { aim: number; move?: number; before: NonNullable<WorldState["dash"]> };
    /** Rising ability press edge for instant client-side Mauler lunge prediction. */
    public kitDashPress?: { aim: number; move?: number };
    public readonly superMarkers = new Map<string,{x:number;y:number}>();
    public eyeMarkers: { x: number; y: number }[] = [];
    public eyeVersion = 0;
    public zoneReceived = 0;
    public spiral?: SpiralState;
    public spiralReceived = 0;
    public spiralRevision = 0;
    public clear(crossing = false): void {
        if (this.tuning) retune(RELEASED);
        this.tuning = null;
        this.pvpRewards.length = 0;
        this.zone = undefined;
        this.spiral = undefined;
        this.spiralReceived = 0;
        this.spiralRevision++;
        this.lostBounty = undefined;
        this.zoneBars = [];
        this.zoneStakes = [];
        this.story = undefined;
        // What was earned just before a border is still shown behind it
        if (!crossing) this.storyEvents.length = 0;
        this.superEvents.length = 0;
        this.openedCheckpoints.length = 0;
        this.dash = null;
        this.dashPress = undefined;
        this.kitDashPress = undefined;
        this.superMarkers.clear();
        this.eyeMarkers = [];
        this.eyeVersion++;
        this.squad = undefined;
        this.squadInvite = undefined;
        this.squadInviteResult = undefined;
        this.chatPeers = undefined;
        this.chatPeersRevision++;
        this.groundDrops.clear();
        if (crossing) {
            // Entity ids belong to the old zone. Keep the lines but detach their bubbles.
            for (const message of this.chatMessages) message.anchor = 0;
        } else {
            this.chatMessages.length = 0;
            this.crossing.active = false;
            this.crossing.distance = Infinity;
            this.crossing.side = undefined;
        }
        for (let i = 0; i < this.entityList.length; i++) {
            const ent = this.entityList[i];
            ent.listIndex = -1;
            this.pool.push(ent);
        }
        this.entities.clear();
        this.entityList.length = 0;
        this.arena = null;
        this.camera = null;
        this.teams.length = 0;
        this.tick = 0;
        this.lastUpdateTime = 0;
        this.prevUpdateTime = 0;
        this.tickIntervalMs = 40;
        this.arrivalJitterMs = 4;
        this.accepted = false;
        this.outdatedHash = "";
        this.lastLoadoutError = "";
        this.builds.clear();
        this.entityEffects.clear();
        this.entityCracks.clear();
        this.entityPendingPoison.clear();
        this.elements.clear();
        this.selfEffects = [];
        this.lockedHealth = 0;
        this.selfEffectMask = 0;
        this.selfEffectsRevision++;
        this.immunePopups.length = 0;
        this.lastImmuneBanner = null;
        this.ability = null;
        this.programHud = null;
        this.abilityRevision++;
        this.visualEvents.length = 0;
        this.programEvents.length = 0;
        this.programPruneTick = -1;
        this.tethers = [];
        this.tetherRevision++;
        this.sandboxState = {
            god: false,
            nocd: false,
            meter: false,
            hasDeathPos: false,
        };
        this.sandboxStateRevision++;
        this.damagePopups.length = 0;
        this.dummyDps.clear();
        this.damageMeter = null;
        this.damageMeterRevision++;
        this.serverHost = "";
        this.serverLayout = "";
    }

    public acquireEntity(key: number, mask: number, tick: number, now: number): ClientEntity {
        const existing = this.entities.get(key);
        this.elements.resetEntity(key, Boolean(existing), now);
        if (existing) {
            existing.reset(key, mask, tick, now);
            this.registerSpecial(existing);
            return existing;
        }
        const ent = this.pool.length > 0 ? this.pool.pop()! : new ClientEntity();
        ent.reset(key, mask, tick, now);
        this.entities.set(key, ent);
        ent.listIndex = this.entityList.length;
        this.entityList.push(ent);
        this.registerSpecial(ent);
        return ent;
    }

    private registerSpecial(ent: ClientEntity): void {
        if (ent.mask & ComponentBit.Arena) this.arena = ent;
        if (ent.mask & ComponentBit.Camera) this.camera = ent;
        if (ent.mask & ComponentBit.Team) {
            if (!this.teams.includes(ent)) this.teams.push(ent);
        }
    }

    public deleteEntity(key: number): void {
        const ent = this.entities.get(key);
        if (!ent) return;
        this.entities.delete(key);
        this.entityEffects.delete(key);
        this.entityCracks.delete(key);
        this.entityPendingPoison.delete(key);
        // Avoid allocating element death-position cache entries for bullets, traps, drones, barrels, shields, or ground marks.
        const canCarryElement =
            this.elements.hasEntity(key) ||
            (ent.parentKey === 0 &&
                ent.sides > 0 &&
                ent.sides !== 2 &&
                (ent.mask & ComponentBit.Health) !== 0 &&
                (ent.healthFlags & HealthFlags.hiddenHealthbar) === 0 &&
                (ent.styleFlags & StyleFlags.isShield) === 0);
        if (canCarryElement) {
            const baseSize = ent.renderSize > 0 ? ent.renderSize : ent.size > 0 ? ent.size : 50;
            this.elements.deleteEntityAt(
                key,
                ent.transformStamp >= 0 ? ent.worldX : ent.x,
                ent.transformStamp >= 0 ? ent.worldY : ent.y,
                ent.sides >= 3 ? baseSize * Math.SQRT2 : baseSize,
                this.lastUpdateTime
            );
        }
        this.dummyDps.delete(key);
        let idx = ent.listIndex;
        if (idx < 0 || idx >= this.entityList.length || this.entityList[idx] !== ent) {
            idx = this.entityList.indexOf(ent);
        }
        if (idx !== -1) {
            const last = this.entityList.pop()!;
            if (idx < this.entityList.length) {
                this.entityList[idx] = last;
                last.listIndex = idx;
            }
        }
        ent.listIndex = -1;
        if (this.arena === ent) this.arena = null;
        if (this.camera === ent) this.camera = null;
        if (ent.mask & ComponentBit.Team) {
            const tidx = this.teams.indexOf(ent);
            if (tidx !== -1) this.teams.splice(tidx, 1);
        }
        this.pool.push(ent);
    }

    /** A line of the game itself in the chat log. */
    public pushSystemLine(name: string, text: string, channel: ChatChannelValue, now: number): void {
        this.chatMessages.push({ name, text, channel, kind: 0, anchor: 0, receivedAtMs: now, system: true });
        if (this.chatMessages.length > 50) this.chatMessages.shift();
    }

    /** A private command feedback line visible only to this client, fading out with normal chat lines. */
    public pushLocalLine(text: string, tone: "info" | "ok" | "error", now: number): void {
        this.chatMessages.push({
            name: "",
            text,
            channel: ChatChannel.Room,
            kind: 0,
            anchor: 0,
            receivedAtMs: now,
            system: true,
            local: tone,
        });
        if (this.chatMessages.length > 50) this.chatMessages.shift();
    }

    public pushNotification(text: string, color: number, durationMs: number, id: string, now: number): void {
        const expiresAt = durationMs > 0 ? now + durationMs : Infinity;
        if (id) {
            // Reusing an ID fades out the previous item in place while appending the new one.
            for (const item of this.notifications) {
                if (item.id === id) item.expiresAt = Math.min(item.expiresAt, now + NOTIFICATION_FADE_MS);
            }
        }
        this.notifications.push({ text, color, id, createdAt: now, expiresAt });
        if (this.notifications.length > MAX_NOTIFICATIONS) this.notifications.shift();
    }

    public pruneNotifications(now: number): void {
        const items = this.notifications;
        let n = 0;
        for (let i = 0; i < items.length; i++) {
            if (now < items[i].expiresAt) items[n++] = items[i];
        }
        items.length = n;
    }

    public pushImmunePopup(entityKey: number, effectId: EffectId, now: number): void {
        this.immunePopups.push({
            entityKey,
            effectId,
            createdAt: now,
            expiresAt: now + IMMUNE_POPUP_DURATION_MS,
        });
        if (this.immunePopups.length > 32) this.immunePopups.shift();
        this.lastImmuneBanner = {
            effectId,
            createdAt: now,
            expiresAt: now + IMMUNE_BANNER_DURATION_MS,
        };
    }

    public pruneImmunePopups(now: number): void {
        const items = this.immunePopups;
        let n = 0;
        for (let i = 0; i < items.length; i++) {
            if (now < items[i].expiresAt) items[n++] = items[i];
        }
        items.length = n;
        if (this.lastImmuneBanner && now >= this.lastImmuneBanner.expiresAt) {
            this.lastImmuneBanner = null;
        }
    }

    public pushVisualEvent(
        kind: VisualEventKindValue,
        x: number,
        y: number,
        radius: number,
        color: number,
        durationMs: number,
        now: number,
        to?: VisualEventItem["to"]
    ): VisualEventItem {
        const dur = Math.max(1, durationMs);
        // A shell that arrives late keeps its mark until it explodes there
        const grace = kind === VisualEventKind.LandingMark ? LANDING_GRACE_MS : 0;
        if (kind === VisualEventKind.ShellBurst) {
            this.visualEvents = this.visualEvents.filter(e => e.kind !== VisualEventKind.LandingMark || Math.hypot(e.x - x, e.y - y) > 1);
        }
        let anchorKey: number | undefined;
        if (
            kind === VisualEventKind.DarkLightField ||
            kind === VisualEventKind.SiegeStance ||
            (kind === VisualEventKind.BlizzardZone && radius < 160)
        ) {
            const self = this.getPlayer();
            if (self && Math.hypot(self.x - x, self.y - y) <= Math.max(85, self.size * 1.6)) {
                anchorKey = self.key;
            } else {
                let bestD = 90;
                for (let i = 0; i < this.entityList.length; i++) {
                    const e = this.entityList[i];
                    if (e.parentKey !== 0 || e.sides <= 0 || e.sides === 2 || (e.styleFlags & StyleFlags.isShield) !== 0) continue;
                    const d = Math.hypot(e.x - x, e.y - y);
                    if (d < bestD && d <= Math.max(70, e.size * 1.4)) {
                        bestD = d;
                        anchorKey = e.key;
                    }
                }
            }
        }
        const item: VisualEventItem = {
            kind,
            x,
            y,
            radius,
            color: color >>> 0,
            durationMs: dur,
            createdAt: now,
            expiresAt: now + dur + grace,
            to,
            anchorKey,
        };
        if (kind === VisualEventKind.ProgramTrail || kind === VisualEventKind.ProgramArc) {
            // Packets may keep arriving while the tab isn't painting. Sweep once per update, not per segment.
            const first = this.programEvents[0];
            if (first && first.expiresAt <= now && this.programPruneTick !== this.tick) {
                this.pruneExpired(this.programEvents, now);
                this.programPruneTick = this.tick;
            }
            this.programEvents.push(item);
            return item;
        }
        this.visualEvents.push(item);
        if (this.visualEvents.length > MAX_VISUAL_EVENTS) this.visualEvents.shift();
        return item;
    }

    public pruneVisualEvents(now: number): void {
        this.programPruneTick = this.tick;
        this.pruneExpired(this.visualEvents, now);
        this.pruneExpired(this.programEvents, now);
    }

    private pruneExpired(items: VisualEventItem[], now: number): void {
        let n = 0;
        for (let i = 0; i < items.length; i++) {
            if (now < items[i].expiresAt) items[n++] = items[i];
        }
        items.length = n;
    }

    public setTethers(next: TetherBeamState[]): void {
        this.tethers = next;
        this.tetherRevision++;
    }

    public pushDamagePopup(entityKey: number, amount: number, x: number, y: number, now: number, crit = false): DamagePopupItem {
        const item: DamagePopupItem = {
            seq: this.nextDamagePopupSeq++,
            entityKey,
            amount,
            crit,
            x,
            y,
            createdAt: now,
            expiresAt: now + DAMAGE_POPUP_DURATION_MS,
        };
        this.damagePopups.push(item);
        if (this.damagePopups.length > MAX_DAMAGE_POPUPS) this.damagePopups.shift();
        return item;
    }

    public pruneDamagePopups(now: number): void {
        const items = this.damagePopups;
        let n = 0;
        for (let i = 0; i < items.length; i++) {
            if (now < items[i].expiresAt) items[n++] = items[i];
        }
        items.length = n;
    }

    public getPlayer(): ClientEntity | null {
        const cam = this.camera;
        if (!cam || cam.playerKey === 0) return null;
        return this.entities.get(cam.playerKey) ?? null;
    }

    public isAlive(): boolean {
        return this.getPlayer() !== null;
    }

    public isShowingDeathScreen(): boolean {
        const cam = this.camera;
        if (!cam) return false;
        return (
            !this.isAlive() &&
            (cam.cameraFlags & CameraFlags.showingDeathStats) !== 0 &&
            cam.deathTick >= cam.spawnTick &&
            cam.deathTick >= 0
        );
    }

    public isWaitingStart(): boolean {
        const cam = this.camera;
        return cam !== null && (cam.cameraFlags & CameraFlags.gameWaitingStart) !== 0;
    }
}

export function isSpiralIslandPhase(phase: SpiralState["phase"] | undefined): boolean {
    return phase === "waiting" || phase === "wave" || phase === "pick" || phase === "over";
}

/** True while connected inside an isolated 6000x6000 Deep Spiral island room. */
export function isSpiralRoom(state: Pick<WorldState, "spiral" | "serverGamemode" | "arena">): boolean {
    if (isSpiralIslandPhase(state.spiral?.phase)) return true;
    if (state.serverGamemode === "spiral" || state.serverGamemode === "expedition/spiral") return true;
    if (state.serverGamemode === "expedition/fields" && state.arena) {
        const w = state.arena.rightX - state.arena.leftX;
        const h = state.arena.bottomY - state.arena.topY;
        if (w > 0 && w <= 7000 && h > 0 && h <= 7000) return true;
    }
    return false;
}
