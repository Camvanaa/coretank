export {
    SHIELD_REFERENCE_BODY_DAMAGE,
    applyProjectileShieldWeaken,
    computeProjectileAttackMultiplier,
    computeProjectileShieldThreat,
    doesProjectileBypassShield,
    pastShields,
} from "./absorption";
export { sweptCircleIntersectsArc, sweptCircleIntersectsOBB } from "./geometry";
export {
    ShieldEntity,
    ShieldGroupController,
    type ArcShieldGeometry,
    type PlateShieldGeometry,
    type ShieldAbsorbEvent,
    type ShieldEntityConfig,
    type ShieldGeometrySpec,
    type ShieldKind,
} from "./ShieldBase";
export {
    DEFAULT_PLATE_LENGTH_RATIO,
    DEFAULT_PLATE_RADIAL_OFFSET,
    DEFAULT_PLATE_RADIAL_OFFSET_RATIO,
    DEFAULT_PLATE_THICKNESS,
    DEFAULT_PLATE_THICKNESS_RATIO,
    PhysicalShieldPlate,
    PhysicalShieldSet,
    type PhysicalShieldPlateConfig,
    type PhysicalShieldSetConfig,
    type PhysicalShieldSlotState,
} from "./PhysicalShield";
export { PlateShields, type PlateSpec } from "./PlateShields";
export {
    AbsorberArcShield,
    ArcShieldEntity,
    DEFAULT_ARC_SHIELD_THICKNESS,
    EnergyArcShield,
    type AbsorberArcShieldConfig,
    type ArcShieldEntityConfig,
    type EnergyArcShieldConfig,
} from "./ArcShield";
