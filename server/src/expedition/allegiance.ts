import { EXPEDITION as catalog, type Species } from "../../../shared/src/catalog/expedition";
import { SERVER_TPS } from "../../../shared/src";
import { DomeGrid } from "../../../shared/src/domes";
import { WallOutline } from "../../../shared/src/wallOutline";
import { EntityTags } from "../Const/Enums";
import { livingInCircle } from "../coretank/abilities/area";
import type { FlyingShotRuntime } from "../coretank/program/flying";
import type LivingEntity from "../Entity/Live";
import type TankBody from "../Entity/Tank/TankBody";
import type GameServer from "../Game";
import type { Fields } from "./Fields";
import { Mob } from "./Mob";
import { makeMoves } from "./MobMoves";

const fallback: Species[] = ["square", "triangle", "pentagon"];
const sandboxZones = new WeakMap<GameServer, Fields>();

/** The three fallback species only need an open map and a home for their rounds and warnings. */
export function mobZone(game: GameServer): Fields {
    if ("spawnMob" in game.arena) return game.arena as Fields;
    let zone = sandboxZones.get(game);
    if (zone) return zone;
    const { leftX, topY, rightX, bottomY } = game.arena.arenaData.values;
    const width = rightX - leftX, height = bottomY - topY;
    const walls = new WallOutline([[{x:leftX,y:topY}, {x:leftX,y:bottomY}, {x:rightX,y:bottomY}, {x:rightX,y:topY}]], width, height);
    const domeGrid = new DomeGrid([], width, height, width);
    const sandbox = {
        game, random: Math.random, map: { walls, mobWalls: walls, domeGrid }, domeGrid,
        mobs: new Set<Mob>(), ground: new Set(), tombstones: new Set(), chargeStarts: new WeakMap(),
        players: new Map(), targets: [], friends: new Set<Mob>(),
        inShortcut: () => false, replaceMob() {},
        push: (unit: LivingEntity, v: {x: number; y: number}) => unit.applyExternalKnockback(v.x, v.y),
        spawnMob(kind: Species, rarity: number, x: number, y: number) {
            const mob = new Mob(sandbox, kind, rarity, x, y);
            mob.moves = makeMoves(mob, sandbox);
            sandbox.mobs.add(mob);
            return mob;
        },
    } as unknown as Fields;
    sandboxZones.set(game, sandbox);
    return sandbox;
}

export function ordinarySpecies(zone: Fields, except?: Species): Species {
    const area = catalog.zones.find(z => zone.game.gamemode === `expedition/${z.id}`);
    const pool = area?.mobs.filter(entry => !entry.elite).map(entry => entry.id as Species);
    const alternatives = pool?.filter(kind => kind !== except);
    const choices = alternatives?.length ? alternatives : fallback.filter(kind => kind !== except);
    return choices[Math.floor(zone.random() * choices.length)];
}

export function present(tank: TankBody): boolean {
    return !!tank.hash && !tank.deletionAnimation && tank.healthData.values.health > .0001 && !tank.inTransit;
}

/** Rounds retain the side on which they were fired, even after a change of allegiance. */
export class MobSide {
    constructor(public readonly owner: TankBody | null, public readonly egg?: FlyingShotRuntime) {}

    public hostile(unit: LivingEntity): boolean {
        return this.owner ? unit.relationsData.values.team !== this.owner.relationsData.values.team : unit instanceof Mob;
    }

    public targets(mob: Mob, zone: Fields): LivingEntity[] {
        const { x, y } = mob.positionData.values;
        const accepts = (unit: LivingEntity) => unit !== mob && !unit.isProjectile() && !unit.isPhased() &&
            this.hostile(unit) && !zone.inShortcut(unit) && !zone.domeGrid.between(mob.positionData.values, unit.positionData.values);
        if (this.egg && this.owner) {
            return livingInCircle(mob.game, x, y, 1400, unit =>
                (unit instanceof Mob || (unit.entityTags & EntityTags.isTank) !== 0 || unit.isDummy() || ("isPhantomDecoy" in unit && !!unit.isPhantomDecoy)) &&
                accepts(unit) && (unit.positionData.x - x) ** 2 + (unit.positionData.y - y) ** 2 <= 1400 ** 2);
        }
        const targets: LivingEntity[] = [];
        for (const other of zone.mobs) {
            if (other.hash && !other.deletionAnimation && other.healthData.health > 0 && accepts(other)) targets.push(other);
        }
        for (const other of zone.targets) {
            if (!(other instanceof Mob && zone.mobs.has(other)) && accepts(other)) targets.push(other);
        }
        return targets;
    }

    public hit(unit: LivingEntity, damage: number) {
        const shot = this.egg;
        if (!shot || this.owner !== shot.caster.tank || unit.isProjectile() || unit.isShield() || !this.hostile(unit)) return;
        if (shot.group.damage > 0) shot.caster.hurt(unit, shot.group.damage, null, shot.rarity);
        shot.onHit(unit, damage);
    }
}

/** Only altered mobs need a clock. Its lifetime follows the mob, independently of any one field. */
export class MobChange {
    public egg?: FlyingShotRuntime;
    private charmed?: MobSide;
    private charmUntil = 0;
    private frenzy?: MobSide;
    private fields = 0;
    private hatched?: MobSide;
    public original?: Mob;
    private restoreAt = 0;
    public cube = false;

    constructor(public mob: Mob) {
        mob.change = this;
        mob.game.entities.weaponAreas.add(this);
    }

    public hatch(egg: FlyingShotRuntime) {
        this.egg = egg;
        this.hatched = new MobSide(egg.caster.tank, egg);
        this.update();
    }

    public transform(kind?: Species) {
        this.original ??= this.mob;
        this.restoreAt = this.mob.game.tick + 10 * SERVER_TPS;
        this.cube = kind === undefined;
        this.mob = this.mob.replaceBody(this, kind ?? "square", this.original, this.cube);
        this.update();
    }

    public charm(owner: TankBody) {
        this.charmUntil = owner.game.tick + 10 * SERVER_TPS;
        if (this.charmed?.owner !== owner) this.charmed = new MobSide(owner, this.egg);
        this.update();
    }

    public enterFervour() {
        if (++this.fields === 1) {
            this.frenzy = new MobSide(null, this.egg);
            this.update();
        }
    }

    public leaveFervour() {
        if (--this.fields === 0) {
            this.frenzy = undefined;
            this.update();
        }
    }

    private update() {
        const side = this.charmed ?? this.frenzy ?? this.hatched;
        this.mob.switchSide(side);
        if (!side && !this.original) this.finish();
    }

    public beforeContacts(tick: number) {
        if (this.original && tick >= this.restoreAt) {
            const original = this.original;
            this.cube = false;
            this.mob = this.mob.replaceBody(this, original.kind, original, false, true);
            this.original = undefined;
            this.update();
        }
        if (this.charmed && (tick >= this.charmUntil || !present(this.charmed.owner!))) {
            this.charmed = undefined;
            this.update();
        }
        if (this.egg) {
            if (!present(this.egg.caster.tank)) return this.mob.destroy(false);
            const { bullet } = this.egg;
            bullet.prevX = bullet.positionData.x;
            bullet.prevY = bullet.positionData.y;
            bullet.positionData.x = this.mob.positionData.x;
            bullet.positionData.y = this.mob.positionData.y;
        }
    }

    public finish() {
        const { mob, egg } = this;
        mob.game.entities.weaponAreas.delete(this);
        mob.change = undefined;
        mob.forgetFriend();
        if (egg?.bullet.hash) egg.bullet.destroy(false);
    }
}
