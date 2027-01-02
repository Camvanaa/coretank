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

import { maxPlayerLevel } from "../config";
import { BARREL_COLOR_PALETTE } from "../../../shared/src/catalog/weapons";

/**
 * The IDs for all the team colors, by name.
 */
export const enum Color {
    Border = 0,
    Barrel = 1,
    Tank = 2,
    TeamBlue = 3,
    TeamRed = 4,
    TeamPurple = 5,
    TeamGreen = 6,
    Shiny = 7,
    EnemySquare = 8,
    EnemyTriangle = 9,
    EnemyPentagon = 10,
    EnemyCrasher = 11,
    Neutral = 12,
    ScoreboardBar = 13,
    Box = 14,
    EnemyTank = 15,
    NecromancerSquare = 16,
    Fallen = 17,

    kMaxColors = 18,

    EmblemWhite = 21,
    EmblemDark = 22,
    EmblemGold = 23,
    EmblemMint = 24,
    EmblemAmber = 25,
    EmblemViolet = 26,
    FrostBarrel = 27,
    VenomBarrel = 28
}

/**
 * The hex color codes of each color (by ID), expressed as an int (0x00RRGGBB)
 */
export const ColorsHexCode: Record<Color, number> = {
    [Color.Border]: 0x555555,
    [Color.Barrel]: 0x999999,
    [Color.Tank]: 0x00B2E1,
    [Color.TeamBlue]: 0x00B2E1,
    [Color.TeamRed]: 0xF14E54,
    [Color.TeamPurple]: 0xBF7FF5,
    [Color.TeamGreen]: 0x00E16E,
    [Color.Shiny]: 0x8AFF69,
    [Color.EnemySquare]: 0xFFE869,
    [Color.EnemyTriangle]: 0xFC7677,
    [Color.EnemyPentagon]: 0x768DFC,
    [Color.EnemyCrasher]: 0xF177DD,
    [Color.Neutral]: 0xFFE869,
    [Color.ScoreboardBar]: 0x43FF91,
    [Color.Box]: 0xBBBBBB,
    [Color.EnemyTank]: 0xF14E54,
    [Color.NecromancerSquare]: 0xFCC376,
    [Color.Fallen]: 0xC0C0C0,
    [Color.kMaxColors]: 0x000000,
    [Color.EmblemWhite]: 0xF4F6F8,
    [Color.EmblemDark]: 0x2F343A,
    [Color.EmblemGold]: 0xFFD84D,
    [Color.EmblemMint]: 0x3EE68A,
    [Color.EmblemAmber]: 0xFF9F38,
    [Color.EmblemViolet]: 0xC278FF,
    ...BARREL_COLOR_PALETTE,
}

/**
 * The IDs for all the tanks, by name.
 */
export const enum Tank {
    Basic         = 0,
    Twin          = 1,
    Triplet       = 2,
    TripleShot    = 3,
    QuadTank      = 4,
    OctoTank      = 5,
    Sniper        = 6,
    MachineGun    = 7,
    FlankGuard    = 8,
    TriAngle      = 9,
    Destroyer     = 10,
    Overseer      = 11,
    Overlord      = 12,
    TwinFlank     = 13,
    PentaShot     = 14,
    Assassin      = 15,
    ArenaCloser   = 16,
    Necromancer   = 17,
    TripleTwin    = 18,
    Hunter        = 19,
    Gunner        = 20,
    Stalker       = 21,
    Ranger        = 22,
    Booster       = 23,
    Fighter       = 24,
    Hybrid        = 25,
    Manager       = 26,
    Mothership    = 27,
    Predator      = 28,
    Sprayer       = 29,
    Trapper       = 31,
    GunnerTrapper = 32,
    Overtrapper   = 33,
    MegaTrapper   = 34,
    TriTrapper    = 35,
    Smasher       = 36,
    Landmine      = 37,
    AutoGunner    = 39,
    Auto5         = 40,
    Auto3         = 41,
    SpreadShot    = 42,
    Streamliner   = 43,
    AutoTrapper   = 44,
    DominatorD    = 45,
    DominatorG    = 46,
    DominatorT    = 47,
    Battleship    = 48,
    Annihilator   = 49,
    AutoSmasher   = 50,
    Spike         = 51,
    Factory       = 52,
    Skimmer       = 54,
    Rocketeer     = 55
}

/**
 * The IDs for all the stats, by name.
 */
export const enum Stat {
    MovementSpeed = 0,
    Reload = 1,
    BulletDamage = 2,
    BulletPenetration = 3,
    BulletSpeed = 4,
    BodyDamage = 5,
    MaxHealth = 6,
    HealthRegen = 7
}

/**
 * Total Stat Count
 */
export const StatCount = 8;

/**
 * All the indices available on scoreboard - used for type security
 */
export type ValidScoreboardIndex = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9;

/**
 * Packet headers for the [serverbound packets](https://github.com/ABCxFF/diepindepth/blob/main/protocol/serverbound.md).
 */
export const enum ServerBound {
    Init            = 0x0,
    Input           = 0x1,
    Spawn           = 0x2,
    StatUpgrade     = 0x3,
    TankUpgrade     = 0x4,
    Ping            = 0x5,
    TCPInit         = 0x6,
    ExtensionFound  = 0x7,
    ToRespawn       = 0x8,
    TakeTank        = 0x9,
    SetLoadout      = 0xA,
    Chat            = 0xB,
    RefreshGear     = 0xC,
    SquadInvite     = 0xD,
    SquadAnswer     = 0xE,
    /** Checkpoint u8; a second u8 selects another enabled zone for live travel. */
    Travel          = 0xF,
    /** `vu` id of a mate's marker: respawn beside it. */
    BeaconRespawn   = 0x10,
    PassageCommit   = 0x11,
    /** `stringNT` JSON, SpiralAction (shared/src/spiral.ts). */
    Spiral          = 0x12,
    /** `vu` tick of the last decoded Update (0x00), for frame-ack flow control. */
    Ack             = 0x13,
    /** `stringNT` target player name for chat `/squad-invite` (coretank/22). */
    SquadInviteByName = 0x14,
    /** Request online player names for chat Tab completion (coretank/22). */
    ChatPeers       = 0x15
}
/**
 * Packet headers for the [clientbound packets](https://github.com/ABCxFF/diepindepth/blob/main/protocol/clientbound.md).
 */
export const enum ClientBound {
    Update          = 0x0,
    OutdatedClient  = 0x1,
    Compressed      = 0x2,
    Notification    = 0x3,
    /** `stringNT(gamemode)`, `stringNT(host)`, `stringNT(layout)` (empty for fixed maps). */
    ServerInfo      = 0x4,
    Ping            = 0x5,
    PartyCode       = 0x6,
    Accept          = 0x7,
    InvalidParty    = 0x9,
    PlayerCount     = 0xA,
    ProofOfWork     = 0xB,
    AbilityState    = 0xC,
    Effects         = 0xD,
    BuildInfo       = 0xE,
    VisualEvent     = 0x10,
    TetherState     = 0x11,
    DamageNumbers   = 0x12,
    DamageMeter     = 0x13,
    ChatMessage     = 0x14,
    ZoneState       = 0x15,
    Loot            = 0x16,
    ZoneBoss        = 0x17,
    Squad           = 0x18,
    PvpReward       = 0x1A,
    SquadInvite     = 0x1B,
    /** Destination, passage ticket and optional seam id. Empty destination cancels the passage. */
    Portal          = 0x1C,
    SuperEvent      = 0x1D,
    /** `u8` stored dashes, `u8` most, `vu` ms until the next one, `vu` distance, `u8` ticks, `u8` 1 with Pursuit. All 0 without the talent. */
    DashState       = 0x1E,
    /** `stringNT` JSON, ZoneStake[]: the claims of this player to the Boss and the Super of the zone. */
    ZoneStake       = 0x1F,
    /** `stringNT` JSON, TuningState: what has been tuned in the Sandbox. */
    Tuning          = 0x21,
    /** The destination has checked the ticket and keeps a place. */
    PassageReady    = 0x20,
    /** `stringNT` JSON, StoryUpdate: the chapters of this player. */
    Story           = 0x22,
    /** `stringNT` JSON, SpiralState (shared/src/spiral.ts). */
    Spiral          = 0x23,
    // 0x24 is ElementState.
    ProgramHud      = 0x25,
    // 0x26 is Batch.
    /** `stringNT` JSON, ChatPeersPayload: online player names for chat Tab completion (coretank/22). */
    ChatPeers       = 0x27
}

/**
 * Flags sent within the [input packet](https://github.com/ABCxFF/diepindepth/blob/main/protocol/serverbound.md#0x01-input-packet).
 */
export const enum InputFlags {
    leftclick     = 1 << 0,
    up            = 1 << 1,
    left          = 1 << 2,
    down          = 1 << 3,
    right         = 1 << 4,
    godmode       = 1 << 5,
    suicide       = 1 << 6,
    rightclick    = 1 << 7,
    levelup       = 1 << 8,
    gamepad       = 1 << 9,
    switchtank    = 1 << 10,
    adblock       = 1 << 11,
    ability       = 1 << 12,
    autoTurretOff = 1 << 13,
    autoFire = 1 << 14,
    dash = 1 << 15,
    hideAllyShots = 1 << 16
}

/**
 * The flag names for the arena field group.
 */
export const enum ArenaFlags {
    noJoining        = 1 << 0,
    showsLeaderArrow = 1 << 1,
    hiddenScores     = 1 << 2,
    gameReadyStart   = 1 << 3,
    canUseCheats     = 1 << 4
}
/**
 * The flag names for the team field group.
 */
export const enum TeamFlags {
    hasMothership = 1 << 0
}
/**
 * The flag names for the camera field group.
 */
export const enum CameraFlags {
    usesCameraCoords      = 1 << 0,
    showingDeathStats     = 1 << 1,
    gameWaitingStart      = 1 << 2
}
/**
 * The flag names for the tsyle field group.
 */
export const enum StyleFlags {
    isVisible          = 1 << 0,
    hasBeenDamaged     = 1 << 1,
    isFlashing         = 1 << 2,
    renderFirst        = 1 << 3,
    isStar             = 1 << 4,
    isCachable         = 1 << 5,
    showsAboveParent   = 1 << 6,
    hasNoDmgIndicator  = 1 << 7,
    isDeployable       = 1 << 8,
    isShield           = 1 << 9,
    underDrum          = 1 << 10,
    repairShield       = 1 << 11,
    // Bits 12 to 17: the picture of a weapon, see shared/src/weaponLooks.ts
    /** Its shot is out or being loaded. */
    isUnloaded         = 1 << 18,
    /** A piece of a shot that has split. */
    isFragment         = 1 << 19,
    /** Physical shot electrified after passing through an allied Wire Gun wire. */
    isElectrified      = 1 << 20
}
/**
 * The flag names for the position field group.
 */
export const enum PositionFlags {
    absoluteRotation    = 1 << 0,
    canMoveThroughWalls = 1 << 1
}
/**
 * The flag names for the physics field group.
 */
export const enum PhysicsFlags {
    isTrapezoid             = 1 << 0,
    showsOnMap              = 1 << 1,
    doChildrenCollision     = 1 << 2,
    noOwnTeamCollision      = 1 << 3,
    isSolidWall             = 1 << 4,
    onlySameOwnerCollision  = 1 << 5,
    isBase                  = 1 << 6,
    _unknown1               = 1 << 7,
    canEscapeArena          = 1 << 8
}
/**
 * The flag names for the barrel field group.
 */
export const enum BarrelFlags {
    hasShot = 1 << 0
}
/**
 * The flag names for the health field group.
 */
export const enum HealthFlags {
    hiddenHealthbar = 1 << 0
}
/**
 * The flag names for the name field group.
 */
export const enum NameFlags {
    hiddenName = 1 << 0,
    highlightedName = 1 << 1,
    godMode = 1 << 2
}

/**
 * Entity type flags.
 */
export const enum EntityTags {
    isShape = 1 << 0,
    isTank = 1 << 1,
    isDominator = 1 << 2,
    isBoss = 1 << 3,
    isShiny = 1 << 4,
    isMob = 1 << 5,
}

/**
 * Credits to CX for discovering this.
 * This is not fully correct but it works up to the decimal (float rounding likely causes this).
 * 
 * `[index: level]->score at level`
 */
export const levelToScoreTable = Array(maxPlayerLevel).fill(0);

for (let i = 1; i < maxPlayerLevel; ++i) {
    levelToScoreTable[i] = levelToScoreTable[i - 1] + (40 / 9 * 1.06 ** (i - 1) * Math.min(31, i));
}

/**
 * Credits to CX for discovering this.
 * This is not fully correct but it works up to the decimal (float rounding likely causes this).
 * 
 * Used for level calculation across the codebase.
 * 
 * `(level)->score at level`
 */
export function levelToScore(level: number): number {
    if (level >= maxPlayerLevel) return levelToScoreTable[maxPlayerLevel - 1];
    if (level <= 0) return 0;

    return levelToScoreTable[level - 1];
}
