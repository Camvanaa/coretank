import { writtenWeapon } from "../../../../../shared/src/catalog/weapons";
import type { BarrelDefinition } from "../../../Const/TankDefinitions";

export function secondaryGun(parent: BarrelDefinition, kind: "factory" | "rocket", size: number, width: number): BarrelDefinition {
    // Legacy tank definitions have no CoreTank loadout.
    const gun = parent.bullet.gun ?? writtenWeapon(kind)!.gun!;
    return {
        angle: kind === "rocket" ? Math.PI : 0, offset: 0, size, width, delay: 0,
        reload: gun.reload, recoil: gun.recoil,
        isTrapezoid: kind === "rocket", trapezoidDirection: 0, addon: null,
        bullet: {
            type: "bullet", health: gun.hp, damage: gun.dmg * (parent.secondaryGunScale ?? 1),
            push: gun.push * (parent.secondaryGunPush ?? 1), speed: gun.speed,
            scatterRate: gun.scatter, lifeLength: gun.life, sizeRatio: 1, absorbtionFactor: 1,
        },
    };
}
