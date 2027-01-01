import type { Area, Biome, LayeredMap, WallMaterial } from "../layeredMap";

export const ROOMS = 17;
const CENTER = (ROOMS - 1) / 2;
export const SIZE = ROOMS * 4 + 3;
const CELL = 500;
const HALF = (SIZE * CELL) / 2;
export const HALL_MIN = CENTER - 1;
export const HALL_MAX = CENTER + 1;
export const ENTRY_ROW = ROOMS - 1;
const ENTRY_COL = 3 + CENTER * 4;
const ENTRY_TILE_ROW = 3 + ENTRY_ROW * 4;
const PORTAL_COL = ENTRY_COL - 3;
const REGULAR_COUNT = ROOMS * ROOMS - 9 - 3; // maze rooms outside Pharaoh's Hall and Entry Vestibule
const LOOP_COUNT = Math.round(REGULAR_COUNT * 0.08); // ~8% extra loops over the spanning tree
const ULTRA_TARGET = Math.round(REGULAR_COUNT * 0.12); // ~12% furthest dead-end rooms
const LAMP_ROOMS = Math.round(REGULAR_COUNT * 0.4); // ~40% of maze rooms

const BIOMES: readonly Biome[] = ["tombway", "sanctum"];
const WALLS: readonly WallMaterial[] = ["tombstonewall", "sanctumwall"];
const MOBS: LayeredMap["mobs"] = {
    tombway: { scarab: 8, mummy: 7, sarcophagus: 5, sandglass: 4, obelisk: 3 },
    sanctum: { obelisk: 6, mummy: 6, jackal: 5, sandglass: 5, scarab: 4 },
};

// Area indices: 0 entry, 1..4 tombway (Epic/Legendary/Mythic/Ultra), 5..7 sanctum (Legendary/Mythic/Ultra), 8 Boss Hall.
const AREAS: readonly Area[] = [
    { name: { en: "Tomb Gate", zh: "塔门入口" }, biome: "tombway", difficulty: 3, density: 0.5 },
    { biome: "tombway", difficulty: 3, density: 0.9 },
    { biome: "tombway", difficulty: 4, density: 0.9 },
    { biome: "tombway", difficulty: 5, ultra: true, density: 0.9 },
    { biome: "tombway", difficulty: 6, density: 0.4, common: { sarcophagus: 4, mummy: 4, obelisk: 4, sandglass: 3, scarab: 2 } },
    { biome: "sanctum", difficulty: 4, density: 0.9 },
    { biome: "sanctum", difficulty: 5, ultra: true, density: 0.9 },
    { biome: "sanctum", difficulty: 6, density: 0.4, common: { jackal: 4, obelisk: 4, mummy: 4, sandglass: 3, scarab: 2 } },
    { name: { en: "Pharaoh's Hall", zh: "法老大厅" }, biome: "sanctum", difficulty: 5, density: 0 },
];
const BOSS_AREA = AREAS.length - 1;

/** Deterministic 32-bit integer PRNG (Mulberry32 with hashed seed). No Math.random, clock, or Node APIs. */
function makeRng(seed: number): () => number {
    let s = (Math.imul((seed | 0) ^ 0x5f356495, 0x9e3779b1) ^ 0x85ebca6b) >>> 0;
    return () => {
        s = (s + 0x6d2b79f5) >>> 0;
        let t = Math.imul(s ^ (s >>> 15), 1 | s);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 0x100000000;
    };
}

const roomId = (rx: number, ry: number): number => ry * ROOMS + rx;
const isHall = (rx: number, ry: number): boolean => rx >= HALL_MIN && rx <= HALL_MAX && ry >= HALL_MIN && ry <= HALL_MAX;
const isEntry = (rx: number, ry: number): boolean => ry === ENTRY_ROW && rx >= HALL_MIN && rx <= HALL_MAX;
const clampRoom = (v: number): number => Math.max(0, Math.min(ROOMS - 1, v));

function encodeRuns(chars: readonly string[]): string {
    let out = "";
    for (let i = 0; i < chars.length;) {
        const ch = chars[i];
        let j = i + 1;
        while (j < chars.length && chars[j] === ch) j++;
        out += j - i > 1 ? ch + (j - i) : ch;
        i = j;
    }
    return out;
}

interface Edge {
    readonly a: number;
    readonly b: number;
    readonly horizontal: boolean;
    readonly index: number;
}

/**
 * Generates the hourly 71x71 Pyramid maze from an integer seed:
 * 17x17 rooms of 3x3 cells separated by 1-cell walls inside a 2-cell border, with the central 3x3 rooms merged
 * into Pharaoh's Hall (2-3 doors) and the bottom-center vestibule holding the fixed entrance and Wastes return portal.
 */
export function buildPyramid(seed: number): LayeredMap {
    const rng = makeRng(seed);
    const totalRooms = ROOMS * ROOMS;
    const hOpen = new Uint8Array(ROOMS * (ROOMS - 1));
    const vOpen = new Uint8Array((ROOMS - 1) * ROOMS);

    const openEdge = (a: number, b: number): void => {
        const ax = a % ROOMS, ay = (a / ROOMS) | 0;
        const bx = b % ROOMS, by = (b / ROOMS) | 0;
        if (ay === by) hOpen[ay * (ROOMS - 1) + Math.min(ax, bx)] = 1;
        else vOpen[Math.min(ay, by) * ROOMS + ax] = 1;
    };

    // Merge Pharaoh's Hall (central 3x3 rooms) and Entry Vestibule (bottom-center 3 rooms).
    for (let ry = HALL_MIN; ry <= HALL_MAX; ry++) {
        for (let rx = HALL_MIN; rx < HALL_MAX; rx++) hOpen[ry * (ROOMS - 1) + rx] = 1;
    }
    for (let ry = HALL_MIN; ry < HALL_MAX; ry++) {
        for (let rx = HALL_MIN; rx <= HALL_MAX; rx++) vOpen[ry * ROOMS + rx] = 1;
    }
    for (let rx = HALL_MIN; rx < HALL_MAX; rx++) hOpen[ENTRY_ROW * (ROOMS - 1) + rx] = 1;

    // 1. Growing-tree spanning tree (55% newest, 45% random) across all regular rooms plus the Entry Vestibule.
    const visited = new Uint8Array(totalRooms);
    const active: number[] = [];
    for (let rx = HALL_MIN; rx <= HALL_MAX; rx++) {
        const id = roomId(rx, ENTRY_ROW);
        visited[id] = 1;
        active.push(id);
    }
    for (let i = active.length - 1; i > 0; i--) {
        const j = Math.floor(rng() * (i + 1));
        [active[i], active[j]] = [active[j], active[i]];
    }

    const neighborsOf = (id: number): number[] => {
        const rx = id % ROOMS, ry = (id / ROOMS) | 0, out: number[] = [];
        if (rx > 0) out.push(id - 1);
        if (rx < ROOMS - 1) out.push(id + 1);
        if (ry > 0) out.push(id - ROOMS);
        if (ry < ROOMS - 1) out.push(id + ROOMS);
        return out;
    };

    while (active.length > 0) {
        const pick = rng() < 0.55 ? active.length - 1 : Math.floor(rng() * active.length);
        const cur = active[pick];
        const choices = neighborsOf(cur).filter((n) => !visited[n] && !isHall(n % ROOMS, (n / ROOMS) | 0));
        if (choices.length === 0) {
            active[pick] = active[active.length - 1];
            active.pop();
            continue;
        }
        const next = choices[Math.floor(rng() * choices.length)];
        openEdge(cur, next);
        visited[next] = 1;
        active.push(next);
    }

    const openNeighbors = (id: number, includeHall: boolean): number[] => {
        const rx = id % ROOMS, ry = (id / ROOMS) | 0, out: number[] = [];
        const add = (nx: number, ny: number): void => {
            if (!includeHall && isHall(nx, ny)) return;
            out.push(roomId(nx, ny));
        };
        if (rx > 0 && hOpen[ry * (ROOMS - 1) + rx - 1]) add(rx - 1, ry);
        if (rx < ROOMS - 1 && hOpen[ry * (ROOMS - 1) + rx]) add(rx + 1, ry);
        if (ry > 0 && vOpen[(ry - 1) * ROOMS + rx]) add(rx, ry - 1);
        if (ry < ROOMS - 1 && vOpen[ry * ROOMS + rx]) add(rx, ry + 1);
        return out;
    };

    const bfsFromEntry = (): Int16Array => {
        const dist = new Int16Array(totalRooms).fill(-1);
        const queue: number[] = [];
        for (let rx = HALL_MIN; rx <= HALL_MAX; rx++) {
            const id = roomId(rx, ENTRY_ROW);
            dist[id] = 0;
            queue.push(id);
        }
        for (let head = 0; head < queue.length; head++) {
            const cur = queue[head];
            for (const next of openNeighbors(cur, false)) {
                if (dist[next] !== -1) continue;
                dist[next] = dist[cur] + 1;
                queue.push(next);
            }
        }
        return dist;
    };

    // 2. Add ~8% extra loop edges while keeping deep dead ends intact and avoiding huge cross-maze shortcuts.
    const treeDist = bfsFromEntry();
    const regularIds: number[] = [];
    for (let id = 0; id < totalRooms; id++) {
        const rx = id % ROOMS, ry = (id / ROOMS) | 0;
        if (!isHall(rx, ry) && !isEntry(rx, ry)) regularIds.push(id);
    }
    const sortedTree = regularIds.map((id) => treeDist[id]).sort((a, b) => a - b);
    const deepCut = sortedTree[Math.floor(sortedTree.length * 0.62)];

    const closed: Edge[] = [];
    for (let ry = 0; ry < ROOMS; ry++) {
        for (let rx = 0; rx < ROOMS - 1; rx++) {
            const idx = ry * (ROOMS - 1) + rx;
            if (hOpen[idx] || isHall(rx, ry) || isHall(rx + 1, ry)) continue;
            closed.push({ a: roomId(rx, ry), b: roomId(rx + 1, ry), horizontal: true, index: idx });
        }
    }
    for (let ry = 0; ry < ROOMS - 1; ry++) {
        for (let rx = 0; rx < ROOMS; rx++) {
            const idx = ry * ROOMS + rx;
            if (vOpen[idx] || isHall(rx, ry) || isHall(rx, ry + 1)) continue;
            closed.push({ a: roomId(rx, ry), b: roomId(rx, ry + 1), horizontal: false, index: idx });
        }
    }
    for (let i = closed.length - 1; i > 0; i--) {
        const j = Math.floor(rng() * (i + 1));
        [closed[i], closed[j]] = [closed[j], closed[i]];
    }

    const degree = new Uint8Array(totalRooms);
    for (let id = 0; id < totalRooms; id++) degree[id] = openNeighbors(id, false).length;

    const isDeepLeaf = (id: number): boolean => {
        const rx = id % ROOMS, ry = (id / ROOMS) | 0;
        return !isEntry(rx, ry) && degree[id] === 1 && treeDist[id] >= deepCut;
    };

    let loopsAdded = 0;
    const tryAddLoop = (edge: Edge): void => {
        if (edge.horizontal) hOpen[edge.index] = 1;
        else vOpen[edge.index] = 1;
        degree[edge.a]++;
        degree[edge.b]++;
        loopsAdded++;
    };

    // Ensure the Entry Vestibule always has at least two exits into the maze.
    let entryExits = 0;
    for (let rx = HALL_MIN; rx <= HALL_MAX; rx++) {
        for (const n of openNeighbors(roomId(rx, ENTRY_ROW), false)) {
            if (!isEntry(n % ROOMS, (n / ROOMS) | 0)) entryExits++;
        }
    }
    for (const edge of closed) {
        if (entryExits >= 2 || loopsAdded >= LOOP_COUNT) break;
        const aEntry = isEntry(edge.a % ROOMS, (edge.a / ROOMS) | 0);
        const bEntry = isEntry(edge.b % ROOMS, (edge.b / ROOMS) | 0);
        if (aEntry !== bEntry) {
            tryAddLoop(edge);
            entryExits++;
        }
    }
    for (const maxGap of [10, 20, 999]) {
        for (const edge of closed) {
            if (loopsAdded >= LOOP_COUNT) break;
            if ((edge.horizontal ? hOpen[edge.index] : vOpen[edge.index]) === 1) continue;
            if (maxGap < 999 && (isDeepLeaf(edge.a) || isDeepLeaf(edge.b))) continue;
            if (Math.abs(treeDist[edge.a] - treeDist[edge.b]) > maxGap) continue;
            tryAddLoop(edge);
        }
    }

    // 3. Recompute exact shortest-path distances after loops and assign monotonic difficulty bands.
    const dist = bfsFromEntry();
    const sortedDist = regularIds.map((id) => dist[id]).sort((a, b) => a - b);
    const epicMax = Math.max(1, sortedDist[Math.floor(sortedDist.length * 0.34)]);
    const legMax = Math.max(epicMax + 1, sortedDist[Math.floor(sortedDist.length * 0.68)]);

    const diff = new Uint8Array(totalRooms);
    for (let id = 0; id < totalRooms; id++) {
        const rx = id % ROOMS, ry = (id / ROOMS) | 0;
        if (isHall(rx, ry)) diff[id] = 5;
        else if (isEntry(rx, ry)) diff[id] = 3;
        else if (dist[id] <= epicMax) diff[id] = 3;
        else if (dist[id] <= legMax) diff[id] = 4;
        else diff[id] = 5;
    }

    // 4. Open 2-3 doors into Pharaoh's Hall from distinct deep sides (>= Legendary so no rarity jump touches the Hall).
    const doorCount = rng() < 0.5 ? 2 : 3;
    const hallSpan = [HALL_MIN, CENTER, HALL_MAX];
    const hallSides: { outside: number; inside: number }[][] = [
        hallSpan.map((rx) => ({ outside: roomId(rx, HALL_MIN - 1), inside: roomId(rx, HALL_MIN) })),
        hallSpan.map((rx) => ({ outside: roomId(rx, HALL_MAX + 1), inside: roomId(rx, HALL_MAX) })),
        hallSpan.map((ry) => ({ outside: roomId(HALL_MIN - 1, ry), inside: roomId(HALL_MIN, ry) })),
        hallSpan.map((ry) => ({ outside: roomId(HALL_MAX + 1, ry), inside: roomId(HALL_MAX, ry) })),
    ];
    const sideBest = hallSides
        .map((candidates) => {
            const valid = candidates.filter((c) => diff[c.outside] >= 4);
            const pool = valid.length ? valid : candidates;
            pool.sort((p, q) => dist[q.outside] - dist[p.outside]);
            const top = pool.filter((c) => dist[c.outside] >= dist[pool[0].outside] - 2);
            const pick = top[Math.floor(rng() * top.length)];
            return { pick, valid: valid.length > 0, score: dist[pick.outside] + rng() * 0.5 };
        })
        .sort((a, b) => Number(b.valid) - Number(a.valid) || b.score - a.score);

    const hallDoorRooms = new Set<number>();
    for (let i = 0; i < doorCount; i++) {
        const { outside, inside } = sideBest[i].pick;
        openEdge(outside, inside);
        degree[outside]++;
        hallDoorRooms.add(outside);
        if (diff[outside] < 4) diff[outside] = 4;
    }

    // Ensure at least two edge-disjoint routes exist from Entry Vestibule to Pharaoh's Hall.
    for (let attempt = 0; attempt < 4; attempt++) {
        const prev = new Int32Array(totalRooms).fill(-1);
        const q: number[] = [];
        for (let rx = HALL_MIN; rx <= HALL_MAX; rx++) {
            const id = roomId(rx, ENTRY_ROW);
            prev[id] = id;
            q.push(id);
        }
        let hitHall = -1;
        for (let h = 0; h < q.length && hitHall === -1; h++) {
            const u = q[h];
            for (const v of openNeighbors(u, true)) {
                if (prev[v] !== -1) continue;
                prev[v] = u;
                if (isHall(v % ROOMS, (v / ROOMS) | 0)) { hitHall = v; break; }
                q.push(v);
            }
        }
        if (hitHall === -1) break;
        const usedForward = new Set<number>();
        for (let v = hitHall; prev[v] !== v; v = prev[v]) usedForward.add(prev[v] * totalRooms + v);

        const reach = new Uint8Array(totalRooms);
        const rq: number[] = [];
        for (let rx = HALL_MIN; rx <= HALL_MAX; rx++) {
            const id = roomId(rx, ENTRY_ROW);
            reach[id] = 1;
            rq.push(id);
        }
        let secondRoute = false;
        for (let h = 0; h < rq.length && !secondRoute; h++) {
            const u = rq[h];
            for (const v of openNeighbors(u, true)) {
                if (reach[v] || usedForward.has(u * totalRooms + v)) continue;
                if (isHall(v % ROOMS, (v / ROOMS) | 0)) { secondRoute = true; break; }
                reach[v] = 1;
                rq.push(v);
            }
        }
        if (secondRoute) break;

        let bridge: Edge | undefined;
        for (const allowLeaf of [false, true]) {
            for (const edge of closed) {
                if ((edge.horizontal ? hOpen[edge.index] : vOpen[edge.index]) === 1) continue;
                if (reach[edge.a] === reach[edge.b]) continue;
                if (Math.abs(diff[edge.a] - diff[edge.b]) > 1) continue;
                if (!allowLeaf && (isDeepLeaf(edge.a) || isDeepLeaf(edge.b))) continue;
                bridge = edge;
                break;
            }
            if (bridge) break;
        }
        if (!bridge) break;
        if (bridge.horizontal) hOpen[bridge.index] = 1;
        else vOpen[bridge.index] = 1;
        degree[bridge.a]++;
        degree[bridge.b]++;
    }

    // 5. Mark the furthest ~12% dead-end rooms (degree 1, Mythic, neighbor also Mythic) as pure Ultra (6).
    const ultraCandidates = regularIds
        .filter((id) => {
            if (diff[id] !== 5) return false;
            const nbs = openNeighbors(id, true);
            if (nbs.length !== 1) return false;
            const nb = nbs[0];
            return diff[nb] === 5 && !isHall(nb % ROOMS, (nb / ROOMS) | 0) && !isEntry(nb % ROOMS, (nb / ROOMS) | 0);
        })
        .sort((a, b) => dist[b] - dist[a] || a - b);

    for (let i = 0; i < Math.min(ULTRA_TARGET, ultraCandidates.length); i++) {
        diff[ultraCandidates[i]] = 6;
    }

    // 6. Assign biomes (outer/shallow tombway, deep interior & hall surroundings sanctum) and area indices.
    const sanctum = new Uint8Array(totalRooms);
    const innerRing = Math.floor(CENTER / 2);
    let tombwayMythic = 0;
    for (let id = 0; id < totalRooms; id++) {
        const rx = id % ROOMS, ry = (id / ROOMS) | 0;
        const ring = Math.max(Math.abs(rx - CENTER), Math.abs(ry - CENTER));
        if (isHall(rx, ry)) {
            sanctum[id] = 1;
        } else if (isEntry(rx, ry)) {
            sanctum[id] = 0;
        } else if (hallDoorRooms.has(id) || (ring <= innerRing && diff[id] >= 4) || (diff[id] >= 5 && ring <= CENTER - 1)) {
            sanctum[id] = 1;
        } else {
            sanctum[id] = 0;
            if (diff[id] === 5) tombwayMythic++;
        }
    }
    // Ensure tombway always has at least one Mythic room so every tombway species can spawn at Mythic.
    if (tombwayMythic === 0) {
        const fallback = regularIds
            .filter((id) => diff[id] === 5 && !hallDoorRooms.has(id))
            .sort((a, b) => dist[a] - dist[b])[0];
        if (fallback !== undefined) sanctum[fallback] = 0;
    }

    const roomArea = new Uint8Array(totalRooms);
    for (let id = 0; id < totalRooms; id++) {
        const rx = id % ROOMS, ry = (id / ROOMS) | 0;
        if (isHall(rx, ry)) roomArea[id] = BOSS_AREA;
        else if (isEntry(rx, ry)) roomArea[id] = 0;
        else if (sanctum[id]) roomArea[id] = diff[id] === 4 ? 5 : diff[id] === 5 ? 6 : 7;
        else roomArea[id] = diff[id] === 3 ? 1 : diff[id] === 4 ? 2 : diff[id] === 5 ? 3 : 4;
    }

    // 7. Rasterize the 71x71 layers (shape, biome, wall, area) and RLE-encode them.
    const cells = SIZE * SIZE;
    const shape: string[] = Array(cells).fill("#");
    const areaLayer: string[] = Array(cells);
    const biomeLayer: string[] = Array(cells);
    const wallLayer: string[] = Array(cells);

    const setCell = (idx: number, sym: string, areaIdx: number): void => {
        const b = AREAS[areaIdx].biome === "sanctum" ? 1 : 0;
        shape[idx] = sym;
        areaLayer[idx] = String.fromCharCode(97 + areaIdx);
        biomeLayer[idx] = String.fromCharCode(97 + b);
        wallLayer[idx] = String.fromCharCode(97 + b);
    };

    // Pick the calmer side for a doorway cell so Boss Hall and Ultra chambers keep exact boundaries.
    const doorArea = (a: number, b: number): number => {
        const aa = roomArea[a], ab = roomArea[b];
        if (aa === BOSS_AREA) return ab;
        if (ab === BOSS_AREA) return aa;
        if (diff[a] !== diff[b]) return diff[a] < diff[b] ? aa : ab;
        return sanctum[a] <= sanctum[b] ? aa : ab;
    };

    for (let row = 0; row < SIZE; row++) {
        const inY = row >= 2 && row <= SIZE - 3;
        const modY = (row - 2) % 4;
        const ry = ((row - 2) / 4) | 0;
        for (let col = 0; col < SIZE; col++) {
            const idx = row * SIZE + col;
            const inX = col >= 2 && col <= SIZE - 3;
            const modX = (col - 2) % 4;
            const rx = ((col - 2) / 4) | 0;

            if (inX && inY) {
                if (modX < 3 && modY < 3) {
                    setCell(idx, ".", roomArea[roomId(rx, ry)]);
                    continue;
                }
                if (modX === 3 && modY < 3 && rx < ROOMS - 1) {
                    const a = roomId(rx, ry), b = roomId(rx + 1, ry);
                    const merged = (isHall(rx, ry) && isHall(rx + 1, ry)) || (isEntry(rx, ry) && isEntry(rx + 1, ry));
                    if (hOpen[ry * (ROOMS - 1) + rx] && (merged || modY === 1)) {
                        setCell(idx, ".", merged ? roomArea[a] : doorArea(a, b));
                        continue;
                    }
                }
                if (modY === 3 && modX < 3 && ry < ROOMS - 1) {
                    const a = roomId(rx, ry), b = roomId(rx, ry + 1);
                    const merged = isHall(rx, ry) && isHall(rx, ry + 1);
                    if (vOpen[ry * ROOMS + rx] && (merged || modX === 1)) {
                        setCell(idx, ".", merged ? roomArea[a] : doorArea(a, b));
                        continue;
                    }
                }
                if (modX === 3 && modY === 3 && rx >= HALL_MIN && rx < HALL_MAX && ry >= HALL_MIN && ry < HALL_MAX) {
                    setCell(idx, ".", BOSS_AREA);
                    continue;
                }
            }

            // Wall cell: inherit from the nearest room, preferring sanctum when bordering a sanctum chamber.
            const rx0 = clampRoom(Math.floor((col - 2) / 4));
            const rx1 = clampRoom(Math.floor((col - 1) / 4));
            const ry0 = clampRoom(Math.floor((row - 2) / 4));
            const ry1 = clampRoom(Math.floor((row - 1) / 4));
            let picked = roomId(rx0, ry0);
            for (const cy of ry0 === ry1 ? [ry0] : [ry0, ry1]) {
                for (const cx of rx0 === rx1 ? [rx0] : [rx0, rx1]) {
                    const cand = roomId(cx, cy);
                    if (sanctum[cand]) picked = cand;
                }
            }
            setCell(idx, "#", roomArea[picked]);
        }
    }

    return {
        size: SIZE,
        waves: 0,
        biomes: BIOMES,
        walls: WALLS,
        entrance: [ENTRY_COL, ENTRY_TILE_ROW],
        checkpoints: [],
        portals: [{ to: "wastes", at: [PORTAL_COL, ENTRY_TILE_ROW] }],
        boss: { area: BOSS_AREA, col: SIZE / 2, row: SIZE / 2, radius: 2700 },
        mobs: MOBS,
        lakes: [],
        areas: AREAS,
        shape: encodeRuns(shape),
        biome: encodeRuns(biomeLayer),
        wall: encodeRuns(wallLayer),
        area: encodeRuns(areaLayer),
    };
}

/** Deterministic permanent lamp positions (world units, map centre at origin) for ~40% of rooms plus Entrance and Hall. */
export function pyramidLamps(seed: number): readonly { x: number; y: number }[] {
    const rng = makeRng((seed | 0) ^ 0x27d4eb2d);
    const roomWorld = (rx: number, ry: number): { x: number; y: number } => ({
        x: (3 + rx * 4 + 0.5) * CELL - HALF,
        y: (3 + ry * 4 + 0.5) * CELL - HALF,
    });

    const lamps: { x: number; y: number }[] = [
        // Entry Vestibule (illuminates both the entrance dome and the Wastes return portal)
        roomWorld(HALL_MIN, ENTRY_ROW),
        roomWorld(CENTER, ENTRY_ROW),
        roomWorld(HALL_MAX, ENTRY_ROW),
        // Pharaoh's Hall (centre and four corners)
        roomWorld(CENTER, CENTER),
        roomWorld(HALL_MIN, HALL_MIN),
        roomWorld(HALL_MAX, HALL_MIN),
        roomWorld(HALL_MIN, HALL_MAX),
        roomWorld(HALL_MAX, HALL_MAX),
    ];

    const regular: number[] = [];
    for (let id = 0; id < ROOMS * ROOMS; id++) {
        const rx = id % ROOMS, ry = (id / ROOMS) | 0;
        if (!isHall(rx, ry) && !isEntry(rx, ry)) regular.push(id);
    }
    for (let i = regular.length - 1; i > 0; i--) {
        const j = Math.floor(rng() * (i + 1));
        [regular[i], regular[j]] = [regular[j], regular[i]];
    }
    for (let i = 0; i < LAMP_ROOMS; i++) {
        const id = regular[i];
        lamps.push(roomWorld(id % ROOMS, (id / ROOMS) | 0));
    }
    return lamps;
}

export const PYRAMID_MAP: LayeredMap = buildPyramid(0);
