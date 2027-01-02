import type { Rarity } from "../../../../../shared/src";
import LivingEntity from "../../../Entity/Live";
import { AcidShell } from "../../../Entity/Tank/Projectile/AnthillShots";
import Bullet from "../../../Entity/Tank/Projectile/Bullet";
import { ProximityMine } from "../../../Entity/Tank/Projectile/FrozenGround";
import GravityShell from "../../../Entity/Tank/Projectile/GravityShell";
import { FrostAnchor } from "../../../Entity/Tank/Projectile/IceAnchor";
import { Blade } from "../../../Entity/Tank/Projectile/PitCompanions";
import { StormShot } from "../../../Entity/Tank/Projectile/StormShots";
import Trap from "../../../Entity/Tank/Projectile/Trap";
import { buildCircuitBarrelDefs } from "../../loadout";
import { registerAct } from "../acts";
import { canSpawnAt, isSecondaryCross, projectileBarrel } from "../secondary";
import type { Caster, Origin, SecondaryKind } from "../types";

function convertible(bullet: Bullet, kind: SecondaryKind | "acid"): boolean {
    const shape = bullet.program?.shape;
    if (shape === "summon" || shape === "deploy" || kind === "cross" && isSecondaryCross(bullet)) return false;
    if (bullet instanceof Trap || bullet instanceof Blade || bullet instanceof FrostAnchor || bullet instanceof ProximityMine) return false;
    if (bullet instanceof StormShot && bullet.isGrounded) return false;
    return !(bullet instanceof GravityShell && !bullet.isPhysical);
}

function acidPool({ tank, weaponIndex }: Caster, origin: Origin, rarity: Rarity): void {
    if (!canSpawnAt(tank, origin)) return;
    const def = buildCircuitBarrelDefs("acidsprayer", rarity, weaponIndex, { angle: 0, offset: 0 }, tank.model)[0];
    AcidShell.poolAt(projectileBarrel(tank, def, 0), tank, origin);
}

function convert(caster: Caster, kind: SecondaryKind | "acid"): void {
    const { tank } = caster, { entities } = tank.game;
    const shots: { entity: LivingEntity; origin: Origin; rarity: Rarity }[] = [];
    // The spatial index does not include shots from this very cast yet.
    for (let id = 0; id <= entities.lastId; id++) {
        const entity = entities.inner[id];
        if (!LivingEntity.isLive(entity) || !entity.hash || entity.deletionAnimation || entity.healthData.health <= 0) continue;
        if (!entity.isProjectile() || entity.isDrone() || entity.isDeployable() || entity.resolveCombatOwnerLiving() !== tank) continue;
        const bullet = entity instanceof Bullet ? entity : null;
        if (bullet && !convertible(bullet, kind)) continue;
        const { x, y, angle } = entity.positionData.values;
        const scale = entity.combatScale;
        const rarity = bullet?.program?.rarity ?? entity.weaponRarity ?? (scale && "skill" in scale ? scale.skill : undefined) ?? caster.rarity;
        shots.push({ entity, origin: { x, y, angle: bullet?.getMovementAngle() ?? angle }, rarity });
    }

    // Silence the whole group before deleting anything. A linked shot may otherwise end its siblings.
    for (const { entity } of shots) if (entity instanceof Bullet) entity.program?.suppress();
    for (const { entity } of shots) if (entity.hash) entity.delete();
    for (const { origin, rarity } of shots) {
        if (kind === "acid") acidPool(caster, origin, rarity);
        else caster.secondary(kind, origin, rarity);
    }
}

for (const [id, kind] of [
    ["shots-to-rockets", "rocket"],
    ["shots-to-sawblades", "saw"],
    ["shots-to-cross-blasts", "cross"],
    ["shots-to-black-holes", "blackhole"],
    ["shots-to-nukes", "nuke"],
    ["shots-to-acid", "acid"],
] as const) registerAct(id, caster => convert(caster, kind));
