// @ts-nocheck

/*
    DiepCustom - custom tank game server that shares diep.io's WebSocket protocol
    Copyright (C) 2022 ABCxFF (github.com/ABCxFF)

    This program is free software: you can redistribute it and/or modify
    it under the terms of the GNU Affero General Public License as published
    by the Free Software Foundation, either version 3 of the License, or
    (at your option) any later version.

    This program is distributed in the hope that it will be useful,
    but WITHOUT ANY WARRANTY; without even the implied warranty of
    MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
    GNU Affero General Public License for more details.

    You should have received a copy of the GNU Affero General Public License
    along with this program. If not, see <https://www.gnu.org/licenses/>
*/

import Writer from "../Coder/Writer";
import { ArenaFlags, Color, HealthFlags, NameFlags, PhysicsFlags, TeamFlags } from "../Const/Enums";
import { resolveViewerOpacity, ViewerOverrideBits } from "../coretank/vision";
import { CameraEntity } from "./Camera";
import { DirtyGroupFlags, Entity } from "./Entity";

const _f32 = new Float32Array(1);
const _i32 = new Int32Array(_f32.buffer);
const f32Bits = (v: number): number => {
    _f32[0] = v;
    return _i32[0];
};
const F32_ZERO_BITS = f32Bits(0);
const F32_ONE_BITS = f32Bits(1);
const F32_EIGHT_BITS = f32Bits(8);

/**
 * coretank/21 compact entity creation compiler:
 *   entid(entity), vu(denseCompMask11), vu(nonDefaultBits16), followed by active group payloads.
 * Caches viewer-independent creation bytes across overlapping viewers in the same tick.
 */
export const compileCreation = (camera: CameraEntity, w: Writer, entity: Entity, overrideBits: number = 0) => {
    const isCacheable =
        overrideBits === 0 &&
        !entity.cameraData &&
        !(entity.styleData && entity.styleData.values.color === Color.Tank);

    const game = entity.game;
    const entities = game ? game.entities : null;
    const currentTick = game ? game.tick : -1;
    const canCache = isCacheable && currentTick >= 0 && entities !== null && typeof entities.allocCreateCacheSlice === "function";
    const eid = entity.id;
    if (
        canCache &&
        entities.createCacheTick === currentTick &&
        entities.createCacheTickArr[eid] === currentTick &&
        entities.createCacheHashArr[eid] === entity.hash
    ) {
        const off = entities.createCacheOffArr[eid];
        w.bytesRange(entities.createCacheBuf, off, off + entities.createCacheLenArr[eid]);
        return;
    }

    const startOffset = canCache ? w.offset : -1;

    const rel = entity.relationsData;
    const bar = entity.barrelData;
    const phy = entity.physicsData;
    const hp = entity.healthData;
    const ar = entity.arenaData;
    const nm = entity.nameData;
    const cam = entity.cameraData;
    const pos = entity.positionData;
    const sty = entity.styleData;
    const sc = entity.scoreData;
    const tm = entity.teamData;

    const denseMask =
        (rel ? 1 << 0 : 0) |
        (bar ? 1 << 1 : 0) |
        (phy ? 1 << 2 : 0) |
        (hp ? 1 << 3 : 0) |
        (ar ? 1 << 4 : 0) |
        (nm ? 1 << 5 : 0) |
        (cam ? 1 << 6 : 0) |
        (pos ? 1 << 7 : 0) |
        (sty ? 1 << 8 : 0) |
        (sc ? 1 << 9 : 0) |
        (tm ? 1 << 10 : 0);

    const hideLeader = (overrideBits & ViewerOverrideBits.HideLeaderArrow) !== 0;
    const hideMothership = (overrideBits & ViewerOverrideBits.HideMothership) !== 0;
    const hideNameHealth = (overrideBits & ViewerOverrideBits.HideNameAndHealth) !== 0;
    const stripMap = (overrideBits & ViewerOverrideBits.StripShowsOnMap) !== 0;

    let nonDef = 0;
    let wirePhysFlags = 0;
    let wireBorderW = 480;
    let wireOpacity = 1;
    let wireHealth = 1;
    let wireHealthFlags = 0;
    let wireNameFlags = 0;
    let wireName = "";

    if (pos && pos.values.flags !== 0) nonDef |= 1 << 0;
    if (phy) {
        const pv = phy.values;
        if (f32Bits(pv.width) !== F32_ZERO_BITS) nonDef |= 1 << 1;
        if (f32Bits(pv.absorbtionFactor) !== F32_ONE_BITS) nonDef |= 1 << 2;
        if (f32Bits(pv.pushFactor) !== F32_EIGHT_BITS) nonDef |= 1 << 3;
        wirePhysFlags = stripMap ? (pv.flags & ~PhysicsFlags.showsOnMap) : pv.flags;
        if (wirePhysFlags !== 0) nonDef |= 1 << 4;
    }
    if (sty) {
        const sv = sty.values;
        wireBorderW = Math.round(sv.borderWidth * 64);
        if (wireBorderW !== 480) nonDef |= 1 << 5;
        wireOpacity = overrideBits & ViewerOverrideBits.OpacityMask
            ? resolveViewerOpacity(sv.opacity, overrideBits)
            : sv.opacity;
        if (f32Bits(wireOpacity) !== F32_ONE_BITS) nonDef |= 1 << 6;
    }
    if (hp) {
        const hv = hp.values;
        wireHealth = hideNameHealth ? hv.maxHealth : hv.health;
        if (f32Bits(wireHealth) !== f32Bits(hv.maxHealth)) nonDef |= 1 << 7;
        wireHealthFlags = hideNameHealth ? (hv.flags | HealthFlags.hiddenHealthbar) : hv.flags;
        if (wireHealthFlags !== 0) nonDef |= 1 << 8;
    }
    if (rel) {
        const rv = rel.values;
        if (rv.parent && rv.parent.hash !== 0) nonDef |= 1 << 9;
        if (rv.owner && rv.owner.hash !== 0) nonDef |= 1 << 10;
        if (rv.team && rv.team.hash !== 0) nonDef |= 1 << 11;
    }
    if (bar) {
        const bv = bar.values;
        if (f32Bits(bv.trapezoidDirection) !== F32_ZERO_BITS) nonDef |= 1 << 12;
        if (bv.flags !== 0) nonDef |= 1 << 13;
    }
    if (nm) {
        const nv = nm.values;
        wireNameFlags = hideNameHealth ? (nv.flags | NameFlags.hiddenName) : nv.flags;
        wireName = hideNameHealth ? "" : nv.name;
        if (wireNameFlags !== 0) nonDef |= 1 << 14;
        if (wireName.length !== 0) nonDef |= 1 << 15;
    }

    w.entid(entity).vu(denseMask).vu(nonDef);

    if (pos) {
        const pv = pos.values;
        w.vi(Math.round(pv.x)).vi(Math.round(pv.y)).vi(Math.round(pv.angle * 64));
        if (nonDef & (1 << 0)) w.vu(pv.flags);
    }
    if (phy) {
        const pv = phy.values;
        w.float(pv.size).vu(pv.sides);
        if (nonDef & (1 << 1)) w.float(pv.width);
        if (nonDef & (1 << 2)) w.float(pv.absorbtionFactor);
        if (nonDef & (1 << 3)) w.float(pv.pushFactor);
        if (nonDef & (1 << 4)) w.vu(wirePhysFlags);
    }
    if (sty) {
        const sv = sty.values;
        const color =
            sv.color === Color.Tank &&
            !(rel && rel.values.team === (camera.cameraData.values.player && camera.cameraData.values.player.relationsData && camera.cameraData.values.player.relationsData.values.team))
                ? Color.EnemyTank
                : sv.color;
        w.vu(color).vu(sv.flags).vu(sv.zIndex);
        if (nonDef & (1 << 5)) w.vi(wireBorderW);
        if (nonDef & (1 << 6)) w.float(wireOpacity);
    }
    if (hp) {
        w.float(hp.values.maxHealth);
        if (nonDef & (1 << 7)) w.float(wireHealth);
        if (nonDef & (1 << 8)) w.vu(wireHealthFlags);
    }
    if (rel) {
        const rv = rel.values;
        if (nonDef & (1 << 9)) w.entid(rv.parent);
        if (nonDef & (1 << 10)) w.entid(rv.owner);
        if (nonDef & (1 << 11)) w.entid(rv.team);
    }
    if (bar) {
        const bv = bar.values;
        w.float(bv.reloadTime);
        if (nonDef & (1 << 12)) w.float(bv.trapezoidDirection);
        if (nonDef & (1 << 13)) w.vu(bv.flags);
    }
    if (nm) {
        if (nonDef & (1 << 14)) w.vu(wireNameFlags);
        if (nonDef & (1 << 15)) w.stringNT(wireName);
    }
    if (sc) {
        w.float(sc.values.score);
    }
    if (tm) {
        const tv = tm.values;
        w.vu(hideMothership ? (tv.flags & ~TeamFlags.hasMothership) : tv.flags)
            .vu(tv.teamColor)
            .float(tv.mothershipX)
            .float(tv.mothershipY);
    }
    if (ar) {
        const av = ar.values;
        w.vu(hideLeader ? (av.flags & ~ArenaFlags.showsLeaderArrow) : av.flags)
            .vi(av.playersNeeded)
            .float(av.leftX)
            .float(av.topY)
            .float(av.rightX)
            .float(av.bottomY)
            .float(hideLeader ? 0 : av.leaderX)
            .float(hideLeader ? 0 : av.leaderY)
            .float(av.ticksUntilStart)
            .vu(av.scoreboardAmount);
        const sbC = av.scoreboardColors.values;
        const sbT = av.scoreboardTanks.values;
        const sbN = av.scoreboardNames.values;
        const sbS = av.scoreboardSuffixes.values;
        const sbSc = av.scoreboardScores.values;
        let sbMask = 0;
        for (let i = 0; i < 10; ++i) {
            if (sbC[i] !== Color.ScoreboardBar || sbT[i] !== 0 || sbN[i] !== "" || sbS[i] !== "" || f32Bits(sbSc[i]) !== F32_ZERO_BITS) {
                sbMask |= 1 << i;
            }
        }
        w.vu(sbMask);
        for (let i = 0; i < 10; ++i) {
            if (sbMask & (1 << i)) {
                w.vu(sbC[i]).vi(sbT[i]).stringNT(sbN[i]).stringNT(sbS[i]).float(sbSc[i]);
            }
        }
    }
    if (cam) {
        const cv = cam.values;
        w.entid(cv.player)
            .vu(cv.flags)
            .float(cv.FOV)
            .vi(cv.level)
            .vi(cv.tank)
            .float(cv.levelbarProgress)
            .float(cv.levelbarMax)
            .vi(cv.statsAvailable)
            .float(cv.cameraX)
            .float(cv.cameraY)
            .float(cv.score)
            .vi(cv.respawnLevel)
            .stringNT(cv.killedBy)
            .vi(cv.spawnTick)
            .vi(cv.deathTick)
            .stringNT(cv.tankOverride)
            .float(cv.movementSpeed)
            .vu(cv.unusedClientId);
        const lims = cv.statLimits.values;
        const lvls = cv.statLevels.values;
        const names = cv.statNames.values;
        let statMask = 0;
        for (let i = 0; i < 8; ++i) {
            if (lims[i] !== 0 || lvls[i] !== 0 || names[i] !== "") statMask |= 1 << i;
        }
        w.u8(statMask);
        for (let i = 0; i < 8; ++i) {
            if (statMask & (1 << i)) {
                w.vi(lims[i]).vi(lvls[i]).stringNT(names[i]);
            }
        }
    }

    if (startOffset !== -1) {
        const endOffset = w.offset;
        const cacheOff = entities.allocCreateCacheSlice(currentTick, w.buffer, startOffset, endOffset);
        const cacheLen = endOffset - startOffset;
        entities.createCacheOffArr[eid] = cacheOff;
        entities.createCacheLenArr[eid] = cacheLen;
        entities.createCacheHashArr[eid] = entity.hash;
        entities.createCacheTickArr[eid] = currentTick;
    }
};

/**
 * coretank/21 non-position field-delta table compiler (slot identity and x/y/angle deltas are
 * written by ClientCamera before calling this, keeping this payload viewer-independent & cacheable).
 */
export const compileNonPosUpdate = (camera: CameraEntity, w: Writer, entity: Entity, overrideBits: number = 0, changedBits: number = 0) => {
    const rawDirty = entity.dirtyGroups;
    const isCacheable =
        overrideBits === 0 &&
        changedBits === 0 &&
        !entity.cameraData &&
        !((rawDirty & DirtyGroupFlags.Style) !== 0 && entity.styleData && entity.styleData.state[1] && entity.styleData.values.color === Color.Tank);

    const game = entity.game;
    const entities = game ? game.entities : null;
    const currentTick = game ? game.tick : -1;
    const canCache = isCacheable && currentTick >= 0 && entities !== null && typeof entities.allocUpdateCacheSlice === "function";
    if (canCache && entity.updateCacheTick === currentTick && entities.updateCacheTick === currentTick) {
        const off = entity.updateCacheOff;
        w.bytesRange(entities.updateCacheBuf, off, off + entity.updateCacheLen);
        return;
    }

    const startOffset = canCache ? w.offset : -1;

    let effectiveDirty = rawDirty;
    if (changedBits !== 0) {
        if (changedBits & ViewerOverrideBits.HideLeaderArrow) effectiveDirty |= DirtyGroupFlags.Arena;
        if (changedBits & ViewerOverrideBits.HideMothership) effectiveDirty |= DirtyGroupFlags.Team;
        if (changedBits & ViewerOverrideBits.HideNameAndHealth) effectiveDirty |= DirtyGroupFlags.Health | DirtyGroupFlags.Name;
        if (changedBits & ViewerOverrideBits.OpacityMask) effectiveDirty |= DirtyGroupFlags.Style;
        if (changedBits & ViewerOverrideBits.StripShowsOnMap) effectiveDirty |= DirtyGroupFlags.Physics;
    }

    const hasRelations = (effectiveDirty & DirtyGroupFlags.Relations) !== 0 && !!entity.relationsData;
    const hasBarrel = (effectiveDirty & DirtyGroupFlags.Barrel) !== 0 && !!entity.barrelData;
    const hasPhysics = (effectiveDirty & DirtyGroupFlags.Physics) !== 0 && !!entity.physicsData;
    const hasHealth = (effectiveDirty & DirtyGroupFlags.Health) !== 0 && !!entity.healthData;
    const hasArena = (effectiveDirty & DirtyGroupFlags.Arena) !== 0 && !!entity.arenaData;
    const hasName = (effectiveDirty & DirtyGroupFlags.Name) !== 0 && !!entity.nameData;
    const hasCamera = (effectiveDirty & DirtyGroupFlags.Camera) !== 0 && !!entity.cameraData;
    const hasPosition = (effectiveDirty & DirtyGroupFlags.Position) !== 0 && !!entity.positionData;
    const hasStyle = (effectiveDirty & DirtyGroupFlags.Style) !== 0 && !!entity.styleData;
    const hasScore = (effectiveDirty & DirtyGroupFlags.Score) !== 0 && !!entity.scoreData;
    const hasTeam = (effectiveDirty & DirtyGroupFlags.Team) !== 0 && !!entity.teamData;

    const hideLeader = (overrideBits & ViewerOverrideBits.HideLeaderArrow) !== 0;
    const hideMothership = (overrideBits & ViewerOverrideBits.HideMothership) !== 0;
    const hideNameHealth = (overrideBits & ViewerOverrideBits.HideNameAndHealth) !== 0;
    const stripMap = (overrideBits & ViewerOverrideBits.StripShowsOnMap) !== 0;

    const forceLeader = (changedBits & ViewerOverrideBits.HideLeaderArrow) !== 0;
    const forceMothership = (changedBits & ViewerOverrideBits.HideMothership) !== 0;
    const forceNameHealth = (changedBits & ViewerOverrideBits.HideNameAndHealth) !== 0;
    const forceOpacity = (changedBits & ViewerOverrideBits.OpacityMask) !== 0;
    const forceMap = (changedBits & ViewerOverrideBits.StripShowsOnMap) !== 0;

    let at = -1;
    if (hasPhysics) if (entity.physicsData.state[2]) { w.u8((3 - at) ^ 1); at = 3; w.float(entity.physicsData.values.size); }
    if (hasCamera) if (entity.cameraData.state[2]) { w.u8((4 - at) ^ 1); at = 4; w.entid(entity.cameraData.values.player); }
    if (hasArena) if (entity.arenaData.state[0] || forceLeader) { w.u8((5 - at) ^ 1); at = 5; w.vu(hideLeader ? (entity.arenaData.values.flags & ~ArenaFlags.showsLeaderArrow) : entity.arenaData.values.flags); }
    if (hasStyle) if (entity.styleData.state[1]) { w.u8((6 - at) ^ 1); at = 6; w.vu(entity.styleData.values.color === Color.Tank && !(entity.relationsData && entity.relationsData.values.team === (camera.cameraData.values.player && camera.cameraData.values.player.relationsData && camera.cameraData.values.player.relationsData.values.team)) ? Color.EnemyTank : entity.styleData.values.color); }
    if (hasArena) if (entity.arenaData.state[8]) { w.u8((7 - at) ^ 1); at = -1; const st = entity.arenaData.values.scoreboardColors.state, vv = entity.arenaData.values.scoreboardColors.values; for (let i = 0; i < 10; ++i) if (st[i]) { w.u8((i - at) ^ 1); w.vu(vv[i]); at = i; } w.u8(1); at = 7; }
    if (hasCamera) if (entity.cameraData.state[16]) { w.u8((8 - at) ^ 1); at = 8; w.stringNT(entity.cameraData.values.killedBy); }
    if (hasArena) if (entity.arenaData.state[13]) { w.u8((9 - at) ^ 1); at = 9; w.vi(entity.arenaData.values.playersNeeded); }
    if (hasPhysics) if (entity.physicsData.state[1]) { w.u8((10 - at) ^ 1); at = 10; w.vu(entity.physicsData.values.sides); }
    if (hasTeam) if (entity.teamData.state[3] || forceMothership) { w.u8((11 - at) ^ 1); at = 11; w.vu(hideMothership ? (entity.teamData.values.flags & ~TeamFlags.hasMothership) : entity.teamData.values.flags); }
    if (hasHealth) if (entity.healthData.state[0] || forceNameHealth) { w.u8((12 - at) ^ 1); at = 12; w.vu(hideNameHealth ? (entity.healthData.values.flags | HealthFlags.hiddenHealthbar) : entity.healthData.values.flags); }
    if (hasArena) if (entity.arenaData.state[10]) { w.u8((13 - at) ^ 1); at = -1; const st = entity.arenaData.values.scoreboardTanks.state, vv = entity.arenaData.values.scoreboardTanks.values; for (let i = 0; i < 10; ++i) if (st[i]) { w.u8((i - at) ^ 1); w.vi(vv[i]); at = i; } w.u8(1); at = 13; }
    if (hasCamera) if (entity.cameraData.state[15]) { w.u8((14 - at) ^ 1); at = 14; w.vi(entity.cameraData.values.respawnLevel); }
    if (hasCamera) if (entity.cameraData.state[6]) { w.u8((15 - at) ^ 1); at = 15; w.float(entity.cameraData.values.levelbarProgress); }
    if (hasCamera) if (entity.cameraData.state[17]) { w.u8((16 - at) ^ 1); at = 16; w.vi(entity.cameraData.values.spawnTick); }
    if (hasPhysics) if (entity.physicsData.state[4]) { w.u8((17 - at) ^ 1); at = 17; w.float(entity.physicsData.values.absorbtionFactor); }
    if (hasArena) if (entity.arenaData.state[11] || forceLeader) { w.u8((18 - at) ^ 1); at = 18; w.float(hideLeader ? 0 : entity.arenaData.values.leaderX); }
    if (hasHealth) if (entity.healthData.state[2]) { w.u8((19 - at) ^ 1); at = 19; w.float(entity.healthData.values.maxHealth); }
    if (hasStyle) if (entity.styleData.state[0]) { w.u8((20 - at) ^ 1); at = 20; w.vu(entity.styleData.values.flags); }
    if (hasBarrel) if (entity.barrelData.state[2]) { w.u8((22 - at) ^ 1); at = 22; w.float(entity.barrelData.values.trapezoidDirection); }
    if (hasPosition) if (entity.positionData.state[3]) { w.u8((23 - at) ^ 1); at = 23; w.vu(entity.positionData.values.flags); }
    if (hasArena) if (entity.arenaData.state[6]) { w.u8((24 - at) ^ 1); at = -1; const st = entity.arenaData.values.scoreboardNames.state, vv = entity.arenaData.values.scoreboardNames.values; for (let i = 0; i < 10; ++i) if (st[i]) { w.u8((i - at) ^ 1); w.stringNT(vv[i]); at = i; } w.u8(1); at = 24; }
    if (hasCamera) if (entity.cameraData.state[14]) { w.u8((25 - at) ^ 1); at = 25; w.float(entity.cameraData.values.score); }
    if (hasTeam) if (entity.teamData.state[2]) { w.u8((26 - at) ^ 1); at = 26; w.float(entity.teamData.values.mothershipY); }
    if (hasArena) if (entity.arenaData.state[9]) { w.u8((27 - at) ^ 1); at = -1; const st = entity.arenaData.values.scoreboardSuffixes.state, vv = entity.arenaData.values.scoreboardSuffixes.values; for (let i = 0; i < 10; ++i) if (st[i]) { w.u8((i - at) ^ 1); w.stringNT(vv[i]); at = i; } w.u8(1); at = 27; }
    if (hasName) if (entity.nameData.state[0] || forceNameHealth) { w.u8((28 - at) ^ 1); at = 28; w.vu(hideNameHealth ? (entity.nameData.values.flags | NameFlags.hiddenName) : entity.nameData.values.flags); }
    if (hasCamera) if (entity.cameraData.state[20]) { w.u8((29 - at) ^ 1); at = 29; w.float(entity.cameraData.values.movementSpeed); }
    if (hasArena) if (entity.arenaData.state[12] || forceLeader) { w.u8((30 - at) ^ 1); at = 30; w.float(hideLeader ? 0 : entity.arenaData.values.leaderY); }
    if (hasArena) if (entity.arenaData.state[4]) { w.u8((31 - at) ^ 1); at = 31; w.float(entity.arenaData.values.bottomY); }
    if (hasRelations) if (entity.relationsData.state[2]) { w.u8((32 - at) ^ 1); at = 32; w.entid(entity.relationsData.values.team); }
    if (hasCamera) if (entity.cameraData.state[4]) { w.u8((33 - at) ^ 1); at = 33; w.vi(entity.cameraData.values.level); }
    if (hasTeam) if (entity.teamData.state[0]) { w.u8((34 - at) ^ 1); at = 34; w.vu(entity.teamData.values.teamColor); }
    if (hasCamera) if (entity.cameraData.state[3]) { w.u8((35 - at) ^ 1); at = 35; w.float(entity.cameraData.values.FOV); }
    if (hasCamera) if (entity.cameraData.state[11]) { w.u8((36 - at) ^ 1); at = -1; const st = entity.cameraData.values.statLimits.state, vv = entity.cameraData.values.statLimits.values; for (let i = 0; i < 8; ++i) if (st[i]) { w.u8((i - at) ^ 1); w.vi(vv[i]); at = i; } w.u8(1); at = 36; }
    if (hasArena) if (entity.arenaData.state[1]) { w.u8((37 - at) ^ 1); at = 37; w.float(entity.arenaData.values.leftX); }
    if (hasArena) if (entity.arenaData.state[7]) { w.u8((38 - at) ^ 1); at = -1; const st = entity.arenaData.values.scoreboardScores.state, vv = entity.arenaData.values.scoreboardScores.values; for (let i = 0; i < 10; ++i) if (st[i]) { w.u8((i - at) ^ 1); w.vi(vv[i]); at = i; } w.u8(1); at = 38; }
    if (hasCamera) if (entity.cameraData.state[10]) { w.u8((39 - at) ^ 1); at = -1; const st = entity.cameraData.values.statLevels.state, vv = entity.cameraData.values.statLevels.values; for (let i = 0; i < 8; ++i) if (st[i]) { w.u8((i - at) ^ 1); w.vi(vv[i]); at = i; } w.u8(1); at = 39; }
    if (hasCamera) if (entity.cameraData.state[19]) { w.u8((40 - at) ^ 1); at = 40; w.stringNT(entity.cameraData.values.tankOverride); }
    if (hasCamera) if (entity.cameraData.state[5]) { w.u8((41 - at) ^ 1); at = 41; w.vi(entity.cameraData.values.tank); }
    if (hasStyle) if (entity.styleData.state[2]) { w.u8((42 - at) ^ 1); at = 42; w.float64Precision(entity.styleData.values.borderWidth); }
    if (hasCamera) if (entity.cameraData.state[18]) { w.u8((43 - at) ^ 1); at = 43; w.vi(entity.cameraData.values.deathTick); }
    if (hasPhysics) if (entity.physicsData.state[3]) { w.u8((44 - at) ^ 1); at = 44; w.float(entity.physicsData.values.width); }
    if (hasCamera) if (entity.cameraData.state[8]) { w.u8((45 - at) ^ 1); at = 45; w.vi(entity.cameraData.values.statsAvailable); }
    if (hasBarrel) if (entity.barrelData.state[0]) { w.u8((46 - at) ^ 1); at = 46; w.vu(entity.barrelData.values.flags); }
    if (hasCamera) if (entity.cameraData.state[7]) { w.u8((47 - at) ^ 1); at = 47; w.float(entity.cameraData.values.levelbarMax); }
    if (hasName) if (entity.nameData.state[1] || forceNameHealth) { w.u8((48 - at) ^ 1); at = 48; w.stringNT(hideNameHealth ? "" : entity.nameData.values.name); }
    if (hasRelations) if (entity.relationsData.state[1]) { w.u8((49 - at) ^ 1); at = 49; w.entid(entity.relationsData.values.owner); }
    if (hasHealth) if (entity.healthData.state[1] || forceNameHealth) { w.u8((50 - at) ^ 1); at = 50; w.float(hideNameHealth ? entity.healthData.values.maxHealth : entity.healthData.values.health); }
    if (hasCamera) if (entity.cameraData.state[13]) { w.u8((51 - at) ^ 1); at = 51; w.float(entity.cameraData.values.cameraY); }
    if (hasStyle) if (entity.styleData.state[3] || forceOpacity) { w.u8((52 - at) ^ 1); at = 52; w.float(overrideBits & ViewerOverrideBits.OpacityMask ? resolveViewerOpacity(entity.styleData.values.opacity, overrideBits) : entity.styleData.values.opacity); }
    if (hasBarrel) if (entity.barrelData.state[1]) { w.u8((53 - at) ^ 1); at = 53; w.float(entity.barrelData.values.reloadTime); }
    if (hasCamera) if (entity.cameraData.state[9]) { w.u8((54 - at) ^ 1); at = -1; const st = entity.cameraData.values.statNames.state, vv = entity.cameraData.values.statNames.values; for (let i = 0; i < 8; ++i) if (st[i]) { w.u8((i - at) ^ 1); w.stringNT(vv[i]); at = i; } w.u8(1); at = 54; }
    if (hasCamera) if (entity.cameraData.state[12]) { w.u8((55 - at) ^ 1); at = 55; w.float(entity.cameraData.values.cameraX); }
    if (hasTeam) if (entity.teamData.state[1]) { w.u8((56 - at) ^ 1); at = 56; w.float(entity.teamData.values.mothershipX); }
    if (hasCamera) if (entity.cameraData.state[0]) { w.u8((57 - at) ^ 1); at = 57; w.vu(entity.cameraData.values.unusedClientId); }
    if (hasRelations) if (entity.relationsData.state[0]) { w.u8((58 - at) ^ 1); at = 58; w.entid(entity.relationsData.values.parent); }
    if (hasStyle) if (entity.styleData.state[4]) { w.u8((59 - at) ^ 1); at = 59; w.vu(entity.styleData.values.zIndex); }
    if (hasCamera) if (entity.cameraData.state[1]) { w.u8((60 - at) ^ 1); at = 60; w.vu(entity.cameraData.values.flags); }
    if (hasArena) if (entity.arenaData.state[3]) { w.u8((61 - at) ^ 1); at = 61; w.float(entity.arenaData.values.rightX); }
    if (hasPhysics) if (entity.physicsData.state[5]) { w.u8((62 - at) ^ 1); at = 62; w.float(entity.physicsData.values.pushFactor); }
    if (hasPhysics) if (entity.physicsData.state[0] || forceMap) { w.u8((63 - at) ^ 1); at = 63; w.vu(stripMap ? (entity.physicsData.values.flags & ~PhysicsFlags.showsOnMap) : entity.physicsData.values.flags); }
    if (hasArena) if (entity.arenaData.state[5]) { w.u8((64 - at) ^ 1); at = 64; w.vu(entity.arenaData.values.scoreboardAmount); }
    if (hasArena) if (entity.arenaData.state[14]) { w.u8((65 - at) ^ 1); at = 65; w.float(entity.arenaData.values.ticksUntilStart); }
    if (hasArena) if (entity.arenaData.state[2]) { w.u8((66 - at) ^ 1); at = 66; w.float(entity.arenaData.values.topY); }
    if (hasScore) if (entity.scoreData.state[0]) { w.u8((67 - at) ^ 1); at = 67; w.float(entity.scoreData.values.score); }

    w.u8(1); // close table
    if (startOffset !== -1) {
        const endOffset = w.offset;
        const cacheOff = entities.allocUpdateCacheSlice(currentTick, w.buffer, startOffset, endOffset);
        const cacheLen = endOffset - startOffset;
        entity.updateCacheOff = cacheOff;
        entity.updateCacheLen = cacheLen;
        entity.updateCacheTick = currentTick;
        const eid = entity.id;
        entities.updateCacheOffArr[eid] = cacheOff;
        entities.updateCacheLenArr[eid] = cacheLen;
        entities.updateCacheTickArr[eid] = currentTick;
    }
};
