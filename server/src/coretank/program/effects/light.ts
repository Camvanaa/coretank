import { programGlow } from "../../../../../shared/src/program/looks";
import { NameFlags } from "../../../Const/Enums";
import { NameGroup } from "../../../Native/FieldGroups";
import { arenaLightOf } from "../../vision";
import { registerEffect } from "./index";

registerEffect("light", (_count, { bullet }) => {
    const mask = arenaLightOf(bullet.game.arena);
    if (!mask?.addProgramLight) return null;
    let remove: (() => void) | undefined;
    return {
        start() {
            if (!bullet.hash || bullet.deletionAnimation) return;
            bullet.nameData ??= new NameGroup(bullet);
            if (!bullet.nameData.name) {
                bullet.nameData.name = programGlow("lamp");
                bullet.nameData.flags |= NameFlags.hiddenName;
            }
            remove = mask.addProgramLight?.(bullet, "light");
        },
        end() { remove?.(); },
    };
});
