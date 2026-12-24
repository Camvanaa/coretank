import { expedition, pvp } from "../../shared/src/catalog/multipliers";

/** Menu previews use Expedition even if a PvP room is selected on the home page. */
export let combatMode = expedition;

export function setCombatMode(game: string | null) {
    combatMode = !game || game.startsWith("expedition/") ? expedition : pvp;
}
