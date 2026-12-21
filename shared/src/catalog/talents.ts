/** Percentages are in display units. Durations are seconds. */
export const TALENTS = {
    aid: { delay: 22 }, steady: { regen: 20, delay: 36 },
    recycle: { heal: 4 }, stainless: { resistance: 50 },
    desperate: { below: 30, factor: 2 }, repair: { range: 600, regen: 10 },
    armor: { dp: 8 }, light: { hp: -5, speed: 4 },
    hold: { delay: 1, dp: 20 }, stable: { resistance: 25 },
    lastStand: { below: 25, duration: 2, dp: 150 }, colossus: { hp: 6, size: 5, speed: -3 },
    horns: { damage: 10 }, cushion: { reduction: 15 },
    ram: { push: 30 }, edges: { slow: 15, duration: 1 },
    crush: { below: 30, damage: 25 }, thorns: { reflect: 20 },
    range: { lifetime: 10 }, brawler: { velocity: -10, damage: 5 },
    eagle: { vision: 5 }, pointBlank: { range: 350, damage: 8 },
    impact: { push: 25 }, barrage: { scatter: 10, reload: 5 },
    hard: { resistance: 15 }, feather: { penetration: -10, velocity: 6 },
    drill: { hardness: 25 }, through: { damage: 10 },
    heavy: { size: 10 }, pierce: { penetration: 10, damage: -4 },
    opening: { delay: 2, damage: 20 }, sustained: { delay: 3, damage: 6 },
    breaker: { damage: 20 }, initiative: { above: 80, damage: 8 },
    finish: { below: 25, damage: 12 }, balance: { damage: 4 },
    burst: { delay: 2, shots: 3, reload: 30 }, calm: { above: 70, reload: 5 },
    hot: { duration: 3, reload: 15 }, mount: { delay: 1, reload: 8 },
    rapid: { reload: 6, recoil: 20 }, hive: { reload: 15 },
    sprint: { delay: 2, speed: 6 }, brace: { recoil: -25 },
    dodge: { duration: 1, speed: 15 }, winter: { resistance: 20 },
    lunge: { duration: 2, speed: 20 }, agile: { acceleration: 15 },
} as const;

export type Talent = keyof typeof TALENTS;
function node(stat: number, points: 3 | 5 | 7, a: Talent, b: Talent) {
    return { id: `${stat}:${points}`, stat, points, choices: [a, b] };
}
export const TALENT_NODES = [
    node(0, 3, "aid", "steady"), node(0, 5, "recycle", "stainless"), node(0, 7, "desperate", "repair"),
    node(1, 3, "armor", "light"), node(1, 5, "hold", "stable"), node(1, 7, "lastStand", "colossus"),
    node(2, 3, "horns", "cushion"), node(2, 5, "ram", "edges"), node(2, 7, "crush", "thorns"),
    node(3, 3, "range", "brawler"), node(3, 5, "eagle", "pointBlank"), node(3, 7, "impact", "barrage"),
    node(4, 3, "hard", "feather"), node(4, 5, "drill", "through"), node(4, 7, "heavy", "pierce"),
    node(5, 3, "opening", "sustained"), node(5, 5, "breaker", "initiative"), node(5, 7, "finish", "balance"),
    node(6, 3, "burst", "calm"), node(6, 5, "hot", "mount"), node(6, 7, "rapid", "hive"),
    node(7, 3, "sprint", "brace"), node(7, 5, "dodge", "winter"), node(7, 7, "lunge", "agile"),
];

export function talentNode(id: string) {
    return TALENT_NODES.find(n => n.choices.includes(id as Talent));
}

export function unlockedTalents(stats: readonly number[], choices: readonly string[]): string[] {
    const seen = new Set<string>();
    return choices.filter(id => {
        const node = talentNode(id);
        if (!node || seen.has(node.id) || !(stats[node.stat] >= node.points)) return false;
        seen.add(node.id);
        return true;
    });
}
