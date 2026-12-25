import { Color, ColorsHexCode } from "../Const/Enums";
import type ObjectEntity from "../Entity/Object";

/** The colour of a unit for a visual event, and the one in which others see it where nobody has a team. */
export function eventColor({ styleData, relationsData }: ObjectEntity) {
    const { color } = styleData.values;
    return {
        color: ColorsHexCode[color],
        foes: color === Color.Tank ? { team: relationsData.values.team, color: ColorsHexCode[Color.EnemyTank] } : undefined,
    };
}
