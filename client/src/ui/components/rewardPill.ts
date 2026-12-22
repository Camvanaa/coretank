import type { PvpReward } from "../../../../shared/src/account";
import { t } from "../../i18n";
import { el, withIcon } from "../arena/dom";
import { ICONS } from "../arena/icons";

/** "+12 Alloy", and a note once the day's PvP limit is reached. */
export function createRewardPill({ amount, pvpAlloy, pvpCap }: PvpReward): HTMLElement {
    const text = t(pvpAlloy >= pvpCap ? "reward.alloyFull" : "reward.alloy", { amount });
    return withIcon(el("div", "ah-reward", { role: "status" }, [el("span", "ol", {}, [text])]), ICONS.alloy);
}
