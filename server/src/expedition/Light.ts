import { pyramidLamps } from "../../../shared/src/catalog/pyramidMap";
import { PROGRAM_LIGHTS } from "../../../shared/src/program/looks";
import type Client from "../Client";
import { EntityTags } from "../Const/Enums";
import type LivingEntity from "../Entity/Live";
import type ObjectEntity from "../Entity/Object";
import type TankBody from "../Entity/Tank/TankBody";
import type { Fields, LightMask } from "./Fields";
import type { Mob } from "./Mob";
import { activeBlackout, Obelisk, Pharaoh, type SafeLightZone } from "./PyramidMobs";

/** Canonical Pyramid light source radii (world units), shared with client darkness rendering. */
export const LIGHT_RADIUS = {
    /** Self and same-map squad members without the Beacon talent. */
    player: 900,
    /** Self and same-map squad members holding the Beacon talent. */
    beacon: 1200,
    /** Permanent wall-mounted maze lamps (`pyramidLamps(seed)`). */
    lamp: 650,
    /** Fallback Obelisk radius when `mob.lightRadius` is absent. */
    obelisk: 500,
} as const;

/** Extra radial margin granted to entities already in a viewer's sight so boundary jitter never flickers. */
export const LIGHT_EXIT_HYSTERESIS = 60;

/** Tighter exit hysteresis used on Pharaoh's 170-unit Blackout safe circles. */
export const LIGHT_BLACKOUT_HYSTERESIS = 35;

/** Grid radius (cells) of the precomputed cell-to-cell visibility mask: 3 cells = 1500u > 1200 + 60. */
const VIS_REACH_CELLS = 3;
const VIS_DIAMETER = VIS_REACH_CELLS * 2 + 1; // 7 -> 49 bits (32 low + 17 high)

/** Ticks an existing mob->target aggro record stays alive without re-querying before timing out cleanly. */
const AGGRO_KEEP_TICKS = 30;
/** Recent hit window (ticks) in which blind-fire damage counts as active provocation/aggro. */
const RECENT_HIT_AGGRO_TICKS = 25;

interface LightCircle {
    readonly x: number;
    readonly y: number;
    readonly radius: number;
    readonly rSq: number;
    readonly exitRSq: number;
    readonly cell: number;
}

const CELL_SAMPLES: readonly (readonly [number, number])[] = [
    [0.5, 0.5],
    [0.2, 0.2],
    [0.8, 0.2],
    [0.2, 0.8],
    [0.8, 0.8],
];

/**
 * Exact Amanatides-Woo grid DDA segment test on the static map tile grid.
 * Returns true iff every cell touched between `(ax, ay)` and `(bx, by)` is walkable (never crosses `#`,
 * and never squeezes diagonally between two corner-touching walls).
 */
function gridSegmentClear(
    walkable: Uint8Array,
    cols: number,
    rows: number,
    ax: number,
    ay: number,
    bx: number,
    by: number
): boolean {
    let cx = Math.floor(ax);
    let cy = Math.floor(ay);
    const ex = Math.floor(bx);
    const ey = Math.floor(by);
    if (cx < 0 || cx >= cols || cy < 0 || cy >= rows || walkable[cy * cols + cx] === 0) return false;
    if (ex < 0 || ex >= cols || ey < 0 || ey >= rows || walkable[ey * cols + ex] === 0) return false;
    if (cx === ex && cy === ey) return true;

    const dx = bx - ax;
    const dy = by - ay;
    const stepX = dx > 0 ? 1 : dx < 0 ? -1 : 0;
    const stepY = dy > 0 ? 1 : dy < 0 ? -1 : 0;
    const tDeltaX = stepX !== 0 ? Math.abs(1 / dx) : Infinity;
    const tDeltaY = stepY !== 0 ? Math.abs(1 / dy) : Infinity;
    let tMaxX =
        stepX > 0 ? (cx + 1 - ax) * tDeltaX : stepX < 0 ? (ax - cx) * tDeltaX : Infinity;
    let tMaxY =
        stepY > 0 ? (cy + 1 - ay) * tDeltaY : stepY < 0 ? (ay - cy) * tDeltaY : Infinity;

    const maxSteps = Math.abs(ex - cx) + Math.abs(ey - cy) + 2;
    for (let step = 0; step < maxSteps && (cx !== ex || cy !== ey); step++) {
        const diff = tMaxX - tMaxY;
        if (Math.abs(diff) <= 1e-9) {
            // Exact grid-vertex crossing: require BOTH orthogonal flanking cells to be walkable.
            const nx = cx + stepX;
            const ny = cy + stepY;
            if (
                nx < 0 || nx >= cols || ny < 0 || ny >= rows ||
                walkable[cy * cols + nx] === 0 ||
                walkable[ny * cols + cx] === 0 ||
                walkable[ny * cols + nx] === 0
            ) {
                return false;
            }
            cx = nx;
            cy = ny;
            tMaxX += tDeltaX;
            tMaxY += tDeltaY;
        } else if (diff < 0) {
            cx += stepX;
            tMaxX += tDeltaX;
            if (cx < 0 || cx >= cols || walkable[cy * cols + cx] === 0) return false;
        } else {
            cy += stepY;
            tMaxY += tDeltaY;
            if (cy < 0 || cy >= rows || walkable[cy * cols + cx] === 0) return false;
        }
    }
    return cx === ex && cy === ey;
}

/** Squared distance from point `(px, py)` to axis-aligned cell `[x0, x1] x [y0, y1]`. */
function pointToBoxDistSq(px: number, py: number, x0: number, y0: number, x1: number, y1: number): number {
    const dx = px < x0 ? x0 - px : px > x1 ? px - x1 : 0;
    const dy = py < y0 ? y0 - py : py > y1 ? py - y1 : 0;
    return dx * dx + dy * dy;
}

/** Maximum squared distance from point `(px, py)` to the four corners of `[x0, x1] x [y0, y1]`. */
function pointToBoxMaxDistSq(px: number, py: number, x0: number, y0: number, x1: number, y1: number): number {
    const dx = Math.max(Math.abs(px - x0), Math.abs(px - x1));
    const dy = Math.max(Math.abs(py - y0), Math.abs(py - y1));
    return dx * dx + dy * dy;
}

/**
 * Per-zone Pyramid lighting & visibility controller (`Fields.light`).
 *
 * Performance & design summary (docs/plan/44-light.md):
 * - Non-pyramid zones hold `light = null`, skipping all work with a single null check.
 * - Static maze geometry (55x55 cell-to-cell room/doorway visibility bitmasks) and permanent
 *   `pyramidLamps(seed)` cell buckets are precomputed ONCE when the process boots for that seed.
 * - Dynamic sources (live players with 900/1200 Beacon radius, Obelisks reading `lightRadius`,
 *   active Pharaoh Blackout) are refreshed ONCE per tick via `update(tick)` without per-frame raycasts.
 * - Each light source only illuminates its own chamber and directly connected visible cells, so light
 *   never reveals monsters on the far side of a solid wall.
 * - Boundary hysteresis (`LIGHT_EXIT_HYSTERESIS` / `LIGHT_BLACKOUT_HYSTERESIS`) prevents edge flicker.
 */
export class Light implements LightMask {
    public readonly cols: number;
    public readonly rows: number;
    public readonly cellSize: number;
    public readonly halfW: number;
    public readonly halfH: number;

    // --- Static precomputed tables (built once per process / maze seed) ---
    private readonly walkable: Uint8Array;
    private readonly isBossCell: Uint8Array;
    private readonly visLo: Uint32Array;
    private readonly visHi: Uint32Array;
    private readonly staticAlwaysLit: Uint8Array;
    private readonly staticLampCells: (readonly LightCircle[] | null)[];

    // --- Per-tick dynamic tables (refreshed once per tick in update()) ---
    private updatedTick = -1;
    private bossRef: Pharaoh | null = null;
    private readonly playerLightByClient = new Map<Client, LightCircle>();
    private readonly playerLights: LightCircle[] = [];
    private readonly programLights = new Map<LivingEntity, { count: number; radius: number; flag: number }>();
    private readonly obeliskCells: (LightCircle[] | undefined)[];
    private readonly activeObeliskCells: number[] = [];
    private readonly anyPlayerCells: (LightCircle[] | undefined)[];
    private readonly activePlayerCells: number[] = [];
    private readonly mobsByCell: (Mob[] | undefined)[];
    private readonly activeMobCells: number[] = [];

    // --- Existing aggro memory (mob -> target -> last tick seen while chasing) ---
    private readonly aggroMemory = new WeakMap<Mob, WeakMap<LivingEntity, number>>();

    public constructor(private readonly zone: Fields, seedOverride?: number) {
        const map = zone.map;
        const tiles = map.tiles;
        this.rows = tiles.length;
        this.cols = tiles[0]?.length ?? 0;
        this.cellSize = map.size;
        this.halfW = map.width * 0.5;
        this.halfH = map.height * 0.5;

        const cellCount = this.cols * this.rows;
        this.walkable = new Uint8Array(cellCount);
        this.isBossCell = new Uint8Array(cellCount);
        this.visLo = new Uint32Array(cellCount);
        this.visHi = new Uint32Array(cellCount);
        this.staticAlwaysLit = new Uint8Array(cellCount);
        this.staticLampCells = new Array(cellCount).fill(null);
        this.obeliskCells = new Array(cellCount);
        this.anyPlayerCells = new Array(cellCount);
        this.mobsByCell = new Array(cellCount);

        for (let r = 0; r < this.rows; r++) {
            const line = tiles[r];
            for (let c = 0; c < this.cols; c++) {
                const ch = line[c];
                const idx = r * this.cols + c;
                if (ch !== "#") this.walkable[idx] = 1;
                if (ch === "B") this.isBossCell[idx] = 1;
            }
        }

        this.precomputeCellVisibility();

        const seed = seedOverride ?? (Number(zone.layout) || 0);
        if (zone.game.gamemode === "expedition/pyramid" || seedOverride !== undefined) {
            this.precomputeStaticLamps(pyramidLamps(seed));
        }
    }

    /** Precomputes the symmetric 7x7 cell-to-cell visibility bitmask once at startup. */
    private precomputeCellVisibility(): void {
        const { cols, rows, walkable, visLo, visHi } = this;
        const cellCount = cols * rows;
        const isDoor = new Uint8Array(cellCount);
        const chamber = new Int32Array(cellCount).fill(-1);
        const doorA = new Int32Array(cellCount).fill(-1);
        const doorB = new Int32Array(cellCount).fill(-1);

        // Identify 1-cell doorways pinched between opposite walls.
        for (let r = 1; r < rows - 1; r++) {
            for (let c = 1; c < cols - 1; c++) {
                const idx = r * cols + c;
                if (walkable[idx] === 0) continue;
                const hPinch =
                    walkable[idx - cols] === 0 &&
                    walkable[idx + cols] === 0 &&
                    walkable[idx - 1] === 1 &&
                    walkable[idx + 1] === 1;
                const vPinch =
                    walkable[idx - 1] === 0 &&
                    walkable[idx + 1] === 0 &&
                    walkable[idx - cols] === 1 &&
                    walkable[idx + cols] === 1;
                if (hPinch || vPinch) isDoor[idx] = 1;
            }
        }

        // Flood-fill non-doorway walkable cells into chambers (3x3 rooms, 11x3 vestibule, 11x11 Boss Hall).
        let nextChamber = 0;
        const queue: number[] = [];
        for (let idx = 0; idx < cellCount; idx++) {
            if (walkable[idx] === 0 || isDoor[idx] === 1 || chamber[idx] !== -1) continue;
            const id = nextChamber++;
            chamber[idx] = id;
            queue.length = 0;
            queue.push(idx);
            for (let head = 0; head < queue.length; head++) {
                const cur = queue[head];
                const c = cur % cols;
                const r = (cur / cols) | 0;
                const neighbors = [
                    c > 0 ? cur - 1 : -1,
                    c + 1 < cols ? cur + 1 : -1,
                    r > 0 ? cur - cols : -1,
                    r + 1 < rows ? cur + cols : -1,
                ];
                for (let n = 0; n < 4; n++) {
                    const nb = neighbors[n];
                    if (nb < 0 || walkable[nb] === 0 || isDoor[nb] === 1 || chamber[nb] !== -1) continue;
                    chamber[nb] = id;
                    queue.push(nb);
                }
            }
        }

        // Link each doorway cell to the two chambers it connects.
        for (let idx = 0; idx < cellCount; idx++) {
            if (isDoor[idx] === 0) continue;
            const c = idx % cols;
            const r = (idx / cols) | 0;
            if (c > 0 && c + 1 < cols && walkable[idx - 1] && walkable[idx + 1]) {
                doorA[idx] = chamber[idx - 1];
                doorB[idx] = chamber[idx + 1];
            } else if (r > 0 && r + 1 < rows && walkable[idx - cols] && walkable[idx + cols]) {
                doorA[idx] = chamber[idx - cols];
                doorB[idx] = chamber[idx + cols];
            }
        }

        const setVisible = (a: number, dcol: number, drow: number): void => {
            const bit = (drow + VIS_REACH_CELLS) * VIS_DIAMETER + (dcol + VIS_REACH_CELLS);
            if (bit < 32) visLo[a] |= 1 << bit;
            else visHi[a] |= 1 << (bit - 32);
        };

        for (let ar = 0; ar < rows; ar++) {
            for (let ac = 0; ac < cols; ac++) {
                const a = ar * cols + ac;
                if (walkable[a] === 0) continue;
                const aIsDoor = isDoor[a] === 1;
                const aCh = chamber[a];
                const aDA = doorA[a];
                const aDB = doorB[a];

                const rMin = Math.max(0, ar - VIS_REACH_CELLS);
                const rMax = Math.min(rows - 1, ar + VIS_REACH_CELLS);
                const cMin = Math.max(0, ac - VIS_REACH_CELLS);
                const cMax = Math.min(cols - 1, ac + VIS_REACH_CELLS);

                for (let br = rMin; br <= rMax; br++) {
                    for (let bc = cMin; bc <= cMax; bc++) {
                        const b = br * cols + bc;
                        if (walkable[b] === 0) continue;
                        const dcol = bc - ac;
                        const drow = br - ar;
                        if (a === b) {
                            setVisible(a, dcol, drow);
                            continue;
                        }
                        const bIsDoor = isDoor[b] === 1;
                        const bCh = chamber[b];

                        // Same chamber, or doorway <-> either chamber it directly connects.
                        if (
                            (!aIsDoor && !bIsDoor && aCh >= 0 && aCh === bCh) ||
                            (aIsDoor && !bIsDoor && bCh >= 0 && (bCh === aDA || bCh === aDB)) ||
                            (bIsDoor && !aIsDoor && aCh >= 0 && (aCh === doorA[b] || aCh === doorB[b]))
                        ) {
                            setVisible(a, dcol, drow);
                            continue;
                        }

                        // Different chambers (or two doorways): require an unobstructed grid sightline.
                        let open = false;
                        for (let i = 0; i < CELL_SAMPLES.length && !open; i++) {
                            const [sax, say] = CELL_SAMPLES[i];
                            for (let j = 0; j < CELL_SAMPLES.length; j++) {
                                const [sbx, sby] = CELL_SAMPLES[j];
                                if (gridSegmentClear(walkable, cols, rows, ac + sax, ar + say, bc + sbx, br + sby)) {
                                    open = true;
                                    break;
                                }
                            }
                        }
                        if (open) setVisible(a, dcol, drow);
                    }
                }
            }
        }
    }

    /** Precomputes static permanent lamp coverage per walkable cell once at startup. */
    private precomputeStaticLamps(lamps: readonly { readonly x: number; readonly y: number }[]): void {
        const radius = LIGHT_RADIUS.lamp;
        const rSq = radius * radius;
        const exitR = radius + LIGHT_EXIT_HYSTERESIS;
        const exitRSq = exitR * exitR;
        const lists: (LightCircle[] | null)[] = new Array(this.cols * this.rows).fill(null);

        for (let i = 0; i < lamps.length; i++) {
            const { x, y } = lamps[i];
            const srcCell = this.cellAt(x, y);
            if (srcCell < 0 || this.walkable[srcCell] === 0) continue;
            // Boss Hall lamps are redundant during full hall light and must turn off during Pharaoh Blackout.
            if (this.isBossCell[srcCell]) continue;

            const circle: LightCircle = { x, y, radius, rSq, exitRSq, cell: srcCell };
            const span = Math.ceil(exitR / this.cellSize);
            const sc = srcCell % this.cols;
            const sr = (srcCell / this.cols) | 0;
            const c0 = Math.max(0, sc - span);
            const c1 = Math.min(this.cols - 1, sc + span);
            const r0 = Math.max(0, sr - span);
            const r1 = Math.min(this.rows - 1, sr + span);

            for (let r = r0; r <= r1; r++) {
                const y0 = r * this.cellSize - this.halfH;
                const y1 = y0 + this.cellSize;
                for (let c = c0; c <= c1; c++) {
                    const dstCell = r * this.cols + c;
                    if (this.walkable[dstCell] === 0 || this.isBossCell[dstCell]) continue;
                    if (!this.canCellsSee(srcCell, dstCell)) continue;
                    const x0 = c * this.cellSize - this.halfW;
                    const x1 = x0 + this.cellSize;
                    if (pointToBoxDistSq(x, y, x0, y0, x1, y1) > exitRSq) continue;
                    if (pointToBoxMaxDistSq(x, y, x0, y0, x1, y1) <= rSq) {
                        this.staticAlwaysLit[dstCell] = 1;
                    }
                    let bucket = lists[dstCell];
                    if (bucket === null) lists[dstCell] = bucket = [];
                    bucket.push(circle);
                }
            }
        }

        for (let i = 0; i < lists.length; i++) {
            this.staticLampCells[i] = lists[i];
        }
    }

    /** Returns flat grid cell index `[0, cols*rows)` for world `(x, y)`, or `-1` if out of bounds. */
    public cellAt(x: number, y: number): number {
        const c = Math.floor((x + this.halfW) / this.cellSize);
        const r = Math.floor((y + this.halfH) / this.cellSize);
        if (c < 0 || c >= this.cols || r < 0 || r >= this.rows) return -1;
        return r * this.cols + c;
    }

    /** O(1) lookup in the precomputed 7x7 cell-to-cell room/doorway visibility mask. */
    public canCellsSee(srcCell: number, dstCell: number): boolean {
        if (srcCell < 0 || dstCell < 0) return false;
        if (srcCell === dstCell) return this.walkable[srcCell] === 1;
        const sc = srcCell % this.cols;
        const sr = (srcCell / this.cols) | 0;
        const dc = (dstCell % this.cols) - sc;
        const dr = ((dstCell / this.cols) | 0) - sr;
        if (dc < -VIS_REACH_CELLS || dc > VIS_REACH_CELLS || dr < -VIS_REACH_CELLS || dr > VIS_REACH_CELLS) {
            return false;
        }
        const bit = (dr + VIS_REACH_CELLS) * VIS_DIAMETER + (dc + VIS_REACH_CELLS);
        return bit < 32
            ? ((this.visLo[srcCell] >>> bit) & 1) !== 0
            : ((this.visHi[srcCell] >>> (bit - 32)) & 1) !== 0;
    }

    /**
     * Checks cell visibility from `srcCell` to `(x, y)` in `dstCell`.
     * When `allowHysteresis` is true, tolerates up to `LIGHT_EXIT_HYSTERESIS` (60u) across an open
     * corner cell boundary (never across a 500u solid `#` wall) so doorway corners never flicker.
     */
    private canLightCell(srcCell: number, dstCell: number, x: number, y: number, allowHysteresis: boolean): boolean {
        if (this.canCellsSee(srcCell, dstCell)) return true;
        if (!allowHysteresis || this.walkable[dstCell] === 0) return false;

        const c = dstCell % this.cols;
        const r = (dstCell / this.cols) | 0;
        const localX = x + this.halfW - c * this.cellSize;
        const localY = y + this.halfH - r * this.cellSize;
        if (localX < LIGHT_EXIT_HYSTERESIS && c > 0 && this.canCellsSee(srcCell, dstCell - 1)) return true;
        if (this.cellSize - localX < LIGHT_EXIT_HYSTERESIS && c + 1 < this.cols && this.canCellsSee(srcCell, dstCell + 1)) return true;
        if (localY < LIGHT_EXIT_HYSTERESIS && r > 0 && this.canCellsSee(srcCell, dstCell - this.cols)) return true;
        if (this.cellSize - localY < LIGHT_EXIT_HYSTERESIS && r + 1 < this.rows && this.canCellsSee(srcCell, dstCell + this.cols)) return true;
        return false;
    }

    /** Inserts a dynamic light circle into every walkable visible cell its exit radius touches. */
    private bucketDynamicCircle(
        circle: LightCircle,
        grid: (LightCircle[] | undefined)[],
        touched: number[],
        skipBossCells: boolean
    ): void {
        const srcCell = circle.cell;
        if (srcCell < 0 || this.walkable[srcCell] === 0) return;
        const exitR = circle.radius + LIGHT_EXIT_HYSTERESIS;
        const span = Math.ceil(exitR / this.cellSize);
        const sc = srcCell % this.cols;
        const sr = (srcCell / this.cols) | 0;
        const c0 = Math.max(0, sc - span);
        const c1 = Math.min(this.cols - 1, sc + span);
        const r0 = Math.max(0, sr - span);
        const r1 = Math.min(this.rows - 1, sr + span);

        for (let r = r0; r <= r1; r++) {
            const y0 = r * this.cellSize - this.halfH;
            const y1 = y0 + this.cellSize;
            for (let c = c0; c <= c1; c++) {
                const dstCell = r * this.cols + c;
                if (this.walkable[dstCell] === 0) continue;
                if (skipBossCells && this.isBossCell[dstCell]) continue;
                if (!this.canCellsSee(srcCell, dstCell)) continue;
                const x0 = c * this.cellSize - this.halfW;
                const x1 = x0 + this.cellSize;
                if (pointToBoxDistSq(circle.x, circle.y, x0, y0, x1, y1) > circle.exitRSq) continue;
                let bucket = grid[dstCell];
                if (bucket === undefined) {
                    grid[dstCell] = bucket = [circle];
                    touched.push(dstCell);
                } else {
                    if (bucket.length === 0) touched.push(dstCell);
                    bucket.push(circle);
                }
            }
        }
    }

    /** Several mounted torches can share one moving light without removing each other's marker. */
    public addProgramLight(source: LivingEntity, kind: keyof typeof PROGRAM_LIGHTS): () => void {
        const light = this.programLights.get(source) ?? { ...PROGRAM_LIGHTS[kind], count: 0 };
        light.count++;
        this.programLights.set(source, light);
        if (source.nameData) source.nameData.flags |= light.flag;
        return () => {
            if (--light.count === 0) {
                this.programLights.delete(source);
                if (source.nameData) source.nameData.flags &= ~light.flag;
            }
        };
    }

    private addDynamicCircle(x: number, y: number, cell: number, radius: number): void {
        const exitR = radius + LIGHT_EXIT_HYSTERESIS;
        this.bucketDynamicCircle({ x, y, radius, rSq: radius * radius, exitRSq: exitR * exitR, cell },
            this.obeliskCells, this.activeObeliskCells, true);
    }

    /** Rebuild the dynamic light and mob grids once per tick, keeping the static visibility masks. */
    public update(tick: number): void {
        this.updatedTick = tick;

        // Clear sparse dynamic grids in O(touched cells) with zero array allocations.
        for (let i = 0; i < this.activeObeliskCells.length; i++) {
            this.obeliskCells[this.activeObeliskCells[i]]!.length = 0;
        }
        this.activeObeliskCells.length = 0;

        for (let i = 0; i < this.activePlayerCells.length; i++) {
            this.anyPlayerCells[this.activePlayerCells[i]]!.length = 0;
        }
        this.activePlayerCells.length = 0;

        for (let i = 0; i < this.activeMobCells.length; i++) {
            this.mobsByCell[this.activeMobCells[i]]!.length = 0;
        }
        this.activeMobCells.length = 0;

        this.playerLightByClient.clear();
        this.playerLights.length = 0;
        this.bossRef = null;

        // 1. Live players (900 normal, 1200 Beacon talent holder).
        for (const [client] of this.zone.players) {
            const tank = this.zone.activeTank(client);
            if (!tank) continue;
            const { x, y } = tank.positionData.values;
            const cell = this.cellAt(x, y);
            if (cell < 0) continue;
            const radius = tank.talents?.beacon ? LIGHT_RADIUS.beacon : LIGHT_RADIUS.player;
            const exitR = radius + LIGHT_EXIT_HYSTERESIS;
            const circle: LightCircle = {
                x,
                y,
                radius,
                rSq: radius * radius,
                exitRSq: exitR * exitR,
                cell,
            };
            this.playerLightByClient.set(client, circle);
            this.playerLights.push(circle);
            this.bucketDynamicCircle(circle, this.anyPlayerCells, this.activePlayerCells, true);
        }

        // 2. Live mobs: Obelisk light sources (reading `lightRadius`), Pharaoh blackout ref, and mob cell index.
        for (const mob of this.zone.mobs) {
            if (!mob.hash || mob.deletionAnimation || mob.healthData.values.health <= 0.0001) continue;
            const { x, y } = mob.positionData.values;
            const cell = this.cellAt(x, y);
            if (cell >= 0) {
                let bucket = this.mobsByCell[cell];
                if (bucket === undefined) {
                    this.mobsByCell[cell] = bucket = [mob];
                    this.activeMobCells.push(cell);
                } else {
                    if (bucket.length === 0) this.activeMobCells.push(cell);
                    bucket.push(mob);
                }
            }

            if (mob instanceof Pharaoh) {
                this.bossRef = mob;
            } else if (mob instanceof Obelisk && cell >= 0 && !this.isBossCell[cell]) {
                this.addDynamicCircle(x, y, cell, mob.lightRadius > 0 ? mob.lightRadius : LIGHT_RADIUS.obelisk);
            }
        }
        for (const [source, light] of this.programLights) {
            if (!source.hash || source.deletionAnimation) {
                this.programLights.delete(source);
                continue;
            }
            // Landing can replace a projectile's name flags.
            if (source.nameData) source.nameData.flags |= light.flag;
            const { x, y } = source.positionData.values, cell = this.cellAt(x, y);
            if (cell >= 0 && !this.isBossCell[cell]) this.addDynamicCircle(x, y, cell, light.radius);
        }
    }

    /** Ensures dynamic tables match the current game tick (handles tests that tick without Fields.tick). */
    private ensureUpdated(): void {
        const tick = this.zone.game.tick;
        if (this.updatedTick !== tick) this.update(tick);
    }

    /**
     * Reads active Pharaoh Blackout state directly from the live `Pharaoh` reference (O(1)),
     * so both Blackout activation and restoration (end, EMP, death, `resetBoss`) take effect immediately
     * on the exact tick without 1-tick lag.
     */
    public getBlackout(): { readonly boss: Pharaoh; readonly zones: readonly SafeLightZone[] } | null {
        const ref = this.bossRef;
        if (ref && ref.hash !== 0 && !ref.deletionAnimation && ref.healthData.values.health > 0.0001) {
            return ref.lightsOut ? { boss: ref, zones: ref.safeLights } : null;
        }
        const live = activeBlackout(this.zone);
        if (live) this.bossRef = live.boss;
        return live;
    }

    /**
     * True iff world coordinate `(x, y)` is illuminated.
     * - With `viewer`: uses static lamps, Obelisks, Boss Hall (or Blackout safeLights), plus `viewer` and
     *   `viewer`'s same-map squad members (excluding strangers from other squads).
     * - Without `viewer`: uses any active player light on the map (e.g. dormant Scarab wake check).
     * - `allowHysteresis`: expands exit radius by `LIGHT_EXIT_HYSTERESIS` (35u for Blackout safeLights)
     *   and tolerates corner-cell jitter (never across walls) for entities already in view.
     */
    public lit(x: number, y: number, viewer?: Client, allowHysteresis = false): boolean {
        this.ensureUpdated();
        const cell = this.cellAt(x, y);
        if (cell < 0 || this.walkable[cell] === 0) return false;

        // 1. Boss Hall (Pharaoh's Hall): full light normally, ONLY `safeLights` during Blackout.
        if (this.isBossCell[cell]) {
            const blackout = this.getBlackout();
            if (!blackout) return true;
            const zones = blackout.zones;
            const pad = allowHysteresis ? LIGHT_BLACKOUT_HYSTERESIS : 0;
            for (let i = 0; i < zones.length; i++) {
                const z = zones[i];
                const r = z.radius + pad;
                const dx = x - z.x;
                const dy = y - z.y;
                if (dx * dx + dy * dy <= r * r) return true;
            }
            return false;
        }

        // 2. Precomputed static permanent lamps (computed once at startup).
        if (this.staticAlwaysLit[cell]) return true;
        const lamps = this.staticLampCells[cell];
        if (lamps !== null) {
            for (let i = 0; i < lamps.length; i++) {
                const s = lamps[i];
                const dx = x - s.x;
                const dy = y - s.y;
                if (dx * dx + dy * dy <= (allowHysteresis ? s.exitRSq : s.rSq)) return true;
            }
        }

        // 3. Dynamic lights (pre-bucketed into visible cells once per tick).
        const obelisks = this.obeliskCells[cell];
        if (obelisks !== undefined && obelisks.length > 0) {
            for (let i = 0; i < obelisks.length; i++) {
                const s = obelisks[i];
                const dx = x - s.x;
                const dy = y - s.y;
                if (dx * dx + dy * dy <= (allowHysteresis ? s.exitRSq : s.rSq)) return true;
            }
        }

        // 4. Viewer + same-map squad member lights (1..4 checks, zero allocations).
        if (viewer !== undefined) {
            const group = this.zone.group(viewer);
            for (let i = 0; i < group.length; i++) {
                const s = this.playerLightByClient.get(group[i]);
                if (!s) continue;
                if (this.isBossCell[s.cell] && this.getBlackout() !== null) continue;
                const dx = x - s.x;
                const dy = y - s.y;
                if (
                    dx * dx + dy * dy <= (allowHysteresis ? s.exitRSq : s.rSq) &&
                    this.canLightCell(s.cell, cell, x, y, allowHysteresis)
                ) {
                    return true;
                }
            }
            return false;
        }

        // 5. Viewer-agnostic query (`viewer === undefined`): any active player light on the map.
        const players = this.anyPlayerCells[cell];
        if (players !== undefined && players.length > 0) {
            for (let i = 0; i < players.length; i++) {
                const s = players[i];
                if (this.isBossCell[s.cell] && this.getBlackout() !== null) continue;
                const dx = x - s.x;
                const dy = y - s.y;
                if (dx * dx + dy * dy <= (allowHysteresis ? s.exitRSq : s.rSq)) return true;
            }
        }
        return false;
    }

    /**
     * Visibility test for any mob or mob projectile against `viewer`.
     * Bosses (`isExpeditionBoss()`) are ALWAYS visible, even during Blackout or outside light.
     */
    public seesMob(entity: ObjectEntity, viewer?: Client, allowHysteresis = false): boolean {
        const root = entity.rootParent;
        if (root.isExpeditionBoss()) return true;
        const { x, y } = root.positionData.values;
        return this.lit(x, y, viewer, allowHysteresis);
    }

    /** Resolves an active player `Client` standing at exact `(x, y)` (for auto-aim callers without a seeker arg). */
    public clientAtOrigin(x: number, y: number): Client | undefined {
        this.ensureUpdated();
        for (const [client, s] of this.playerLightByClient) {
            if (s.x === x && s.y === y) return client;
        }
        for (const [client, tank] of this.zone.players) {
            const p = tank.positionData.values;
            if (p.x === x && p.y === y) return client;
        }
        return undefined;
    }

    /** Locates the live Mob at exact `(x, y)` via the per-tick cell bucket (falling back to `zone.mobs` if freshly moved/spawned). */
    private findMobAt(x: number, y: number): Mob | null {
        this.ensureUpdated();
        const cell = this.cellAt(x, y);
        if (cell >= 0) {
            const c = cell % this.cols;
            const r = (cell / this.cols) | 0;
            const c0 = Math.max(0, c - 1);
            const c1 = Math.min(this.cols - 1, c + 1);
            const r0 = Math.max(0, r - 1);
            const r1 = Math.min(this.rows - 1, r + 1);
            for (let rr = r0; rr <= r1; rr++) {
                for (let cc = c0; cc <= c1; cc++) {
                    const bucket = this.mobsByCell[rr * this.cols + cc];
                    if (!bucket) continue;
                    for (let i = 0; i < bucket.length; i++) {
                        const m = bucket[i];
                        const p = m.positionData.values;
                        if (p.x === x && p.y === y && m.hash !== 0 && !m.deletionAnimation) return m;
                    }
                }
            }
        }
        for (const m of this.zone.mobs) {
            const p = m.positionData.values;
            if (p.x === x && p.y === y && m.hash !== 0 && !m.deletionAnimation) return m;
        }
        return null;
    }

    private canMobSee(srcCell: number, dstCell: number, ox: number, oy: number, tx: number, ty: number): boolean {
        const dc = (dstCell % this.cols) - (srcCell % this.cols);
        const dr = ((dstCell / this.cols) | 0) - ((srcCell / this.cols) | 0);
        if (dc >= -VIS_REACH_CELLS && dc <= VIS_REACH_CELLS && dr >= -VIS_REACH_CELLS && dr <= VIS_REACH_CELLS) {
            return this.canCellsSee(srcCell, dstCell);
        }
        return gridSegmentClear(
            this.walkable,
            this.cols,
            this.rows,
            (ox + this.halfW) / this.cellSize,
            (oy + this.halfH) / this.cellSize,
            (tx + this.halfW) / this.cellSize,
            (ty + this.halfH) / this.cellSize
        );
    }

    /**
     * Mob aggro gate in Pyramid:
     * - Bosses always keep normal arena targeting.
     * - Mobs that ALREADY hold aggro on `target` (ongoing chase or recent hit/blind-fire provocation)
     *   keep aggro unchanged even if light later vanishes (e.g. target steps outside light or Blackout begins).
     * - Mobs WITHOUT existing aggro will NOT initiate new aggro when either `target` is unlit, `mob` is
     *   unlit to `target`, or a solid wall separates their cells.
     */
    public canMobTarget(originX: number, originY: number, target: LivingEntity): boolean {
        this.ensureUpdated();
        const mob = this.findMobAt(originX, originY);
        if (mob && mob.isBoss) return true;

        const tick = this.zone.game.tick;
        const targetClient =
            (target.entityTags & EntityTags.isTank) !== 0
                ? (target as unknown as TankBody).cameraEntity.getClient() ?? undefined
                : undefined;

        if (mob) {
            // Returning home clears chase aggro memory cleanly.
            if (mob.returning) {
                this.aggroMemory.delete(mob);
            } else {
                // 1. Existing aggro from ongoing chase memory.
                const mem = this.aggroMemory.get(mob);
                const lastSeen = mem?.get(target);
                if (lastSeen !== undefined) {
                    if (tick - lastSeen <= AGGRO_KEEP_TICKS) {
                        mem!.set(target, tick);
                        return true;
                    }
                    mem!.delete(target);
                }

                // 2. Existing aggro from recent damage provocation (e.g. blind fire into darkness).
                const hit = mob.hits.get(target);
                if (hit && tick - hit.tick <= RECENT_HIT_AGGRO_TICKS) {
                    let nextMem = mem;
                    if (!nextMem) this.aggroMemory.set(mob, nextMem = new WeakMap());
                    nextMem.set(target, tick);
                    return true;
                }
            }
        }

        // 3. New aggro: target must be lit, mob must be lit (for target's viewer if tank), and no solid wall between them.
        const tp = target.positionData.values;
        if (!this.lit(tp.x, tp.y)) return false;
        if (!this.lit(originX, originY, targetClient)) return false;

        const srcCell = this.cellAt(originX, originY);
        const dstCell = this.cellAt(tp.x, tp.y);
        if (srcCell < 0 || dstCell < 0) return false;
        // Inside Boss Hall (convex 11x11), any two hall cells have clear sight; otherwise check precomputed cell LOS
        // (falling back to exact grid DDA beyond VIS_REACH_CELLS so high-rarity aggro reaches across connected rooms).
        if (!(this.isBossCell[srcCell] && this.isBossCell[dstCell]) && !this.canMobSee(srcCell, dstCell, originX, originY, tp.x, tp.y)) {
            return false;
        }

        if (mob && !mob.returning) {
            let mem = this.aggroMemory.get(mob);
            if (!mem) this.aggroMemory.set(mob, mem = new WeakMap());
            mem.set(target, tick);
        }
        return true;
    }
}
