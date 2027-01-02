import type { ZoneId } from "../layeredMap";
import type { BossKind, Species } from "./expedition";
import type { LocalizedText } from "./i18n";
import type { Rarity } from "./weapons";

/**
 * The story and the text points (docs/plan/29-story.md): one chapter for each co-op region plus a cross-region Boss
 * chapter before the First Forge, and in every surface region a few old objects that tell something when a tank comes close.
 */
export type TextLook = "stone" | "wreck" | "mast";
export const BOSS_CHAPTER_ID = "guards" as const;
export type ChapterId = ZoneId | typeof BOSS_CHAPTER_ID;

export interface TextPoint {
    /** Its cell. The object does not stand in anybody's way. */
    readonly at: readonly [col: number, row: number];
    readonly look: TextLook;
    readonly place: LocalizedText;
    readonly text: LocalizedText;
}

/** Whoever is this close to the middle of the cell reads it. */
export const READ_RADIUS = 220;
/** For the first reading by an account. */
export const TEXT_REWARD = { alloy: 2, xp: { fields: 5, other: 50 } } as const;
/** Talent points awarded to all core units when all texts of a map are collected. */
export const TEXT_COLLECTION_POINTS = 3;

/** Conditions of a step. All that are given have to be met; a step with none is done by entering the region. */
export interface StepGoal {
    /** Reach the same area as any of these cells. */
    readonly reach?: readonly (readonly [col: number, row: number])[];
    /** Any of these texts (numbered from 1), including earlier readings. */
    readonly read?: number | readonly number[];
    /** Mobs of the region from this rarity on, counted since the step began. */
    readonly kills?: {
        readonly count: number;
        readonly from: Rarity;
        /** When set, only kills of these species count. */
        readonly kinds?: readonly Species[];
        /** When set, only kills spawned or destroyed inside the spawn area of any of these cells count. */
        readonly in?: readonly (readonly [col: number, row: number])[];
    };
    /** Any checkpoint of the region but its entrance. */
    readonly checkpoint?: true;
    /** One of these Bosses with a share in its loot, now or at any time before. */
    readonly boss?: readonly BossKind[];
    /** Distinct outer-ring regions (from REGION_BOSSES) whose Boss has been beaten, in any order. */
    readonly bosses?: number;
}

export interface StoryStep extends StepGoal {
    /** The task in a few words. */
    readonly task: LocalizedText;
    /** Shown when the step begins, and when it is done. */
    readonly start?: LocalizedText;
    readonly end?: LocalizedText;
    readonly alloy: number;
    readonly xp: number;
    /** Talent points for all core units of the account. */
    readonly points?: number;
}

export interface Chapter {
    readonly number: number;
    readonly title: LocalizedText;
    /** Count chapters up to the fourth step, or all steps when complete is set. */
    readonly after?: { readonly of: readonly ChapterId[]; readonly count: number; readonly complete?: true };
    readonly steps: readonly StoryStep[];
}

export interface RegionBossTarget {
    readonly zone: ZoneId;
    readonly kinds: readonly BossKind[];
    /** Shown when this region's Boss is defeated during Chapter 7. */
    readonly end: LocalizedText;
}

/** The six outer-ring regional Boss targets required by Chapter 7 (in any order). */
export const REGION_BOSSES: readonly RegionBossTarget[] = [
    {
        zone: "fields",
        kinds: ["guardian"],
        end: {
            zh: "守卫停机了。它核心里压着同一份封锁令，签发日期早得没有记录。外环各处守的都是这道令。",
            en: "The Guardian has stopped. In its core lies the same order to close the road, older than any record. Every line around the Ring runs on it.",
        },
    },
    {
        zone: "wastes",
        kinds: ["summoner"],
        end: {
            zh: "召唤者的方块墙散了。它到最后都在把外围的坦克往东推，像在把什么东西挡在火山口外面。",
            en: "The Summoner's wall of squares has fallen apart. To the end it pushed every tank back east, as if to keep something away from the crater.",
        },
    },
    {
        zone: "ruins",
        kinds: ["defender"],
        end: {
            zh: "防御者的三座炮塔熄火了。它弹舱里塞满过载弹药，按当年的戒严令，任何车体都不准带炮管离场。",
            en: "The Defender's three turrets are silent. Its magazine is full of overloaded shells. Under martial law, no tank was to leave here with a barrel.",
        },
    },
    {
        zone: "stormheights",
        kinds: ["herald"],
        end: {
            zh: "传令者倒下了，高地的杂音停了下来。那句禁令已经播了太久，连发报的要塞自己都再没回过信。",
            en: "The Herald is down. The static on the high ground has stopped. The order ran for so long that even the Citadel that sent it had stopped answering.",
        },
    },
    {
        zone: "frozensea",
        kinds: ["icebreaker"],
        end: {
            zh: "破冰巨舰沉进冰渠。它挡住出逃的船队，也挡住北岸所有的路，和另外四位守将执行同一道死命令。",
            en: "The Icebreaker sinks into the channel. It stopped the fleeing fleet and closed every road on the north shore. It had the same standing order as the other four guards.",
        },
    },
    {
        zone: "citadel",
        kinds: ["fallenOverlord", "fallenBooster"],
        end: {
            zh: "王座上的堕落指挥官熄火了。它到最后一刻仍在重播封锁指令，核心里还压着一段没发出的录音。",
            en: "The fallen commander at the throne has stopped. To the last moment it kept broadcasting the lockdown, holding one unsent recording inside its core.",
        },
    },
];

/** Played once all six regional Bosses are down, unlocking the north gate to the First Forge. */
export const BOSS_CHAPTER_FINALE: LocalizedText = {
    zh: "冠塔放出霸主末段录音：禁令没错，原炉裂开后专吸高纯度坦克当燃料，旧军靠近就会被吸进去。你是冷灯新铸的，没接过令，从冠塔北口进去关掉它。",
    en: "The Overlord's last recording plays from Crown Tower: the order was right. Since it cracked, the First Forge pulls the purest tanks in for fuel, and the old army would be drawn straight in. Cast by a cold lamp, you never took the order. Go through the north gate and shut it down.",
};

/** By chapter, in the order of the story. */
export const CHAPTERS: Readonly<Partial<Record<ChapterId, Chapter>>> = {
    fields: {
        number: 1,
        title: { zh: "冷灯出炉", en: "A Cold Lamp" },
        steps: [
            { read: 1, alloy: 5, xp: 20,
                task: { zh: "读一读出生点北边的石碑", en: "Read the stone north of the spawn" },
                start: { zh: "这座炉灯停了很久，刚才自己亮起来，把你浇铸成形。灯座旁立着旧编号碑，驶过去读上面的字。",
                    en: "This lamp had been out for years. Just now it lit up by itself and cast you. An old numbered stone stands nearby. Drive up to it and read." } },
            { kills: { count: 12, from: 1 }, alloy: 5, xp: 40,
                task: { zh: "击毁不寻常及以上的怪物", en: "Destroy Unusual or rarer mobs" },
                start: { zh: "周围的方块和三角都在往草地外退。它们身上有旧巡逻编队的印记，先清掉十二只不寻常以上的怪，试一试炮管。",
                    en: "The squares and triangles are drawing back from the grass. They carry the marks of old patrols. Try your barrel on twelve of them, Unusual or rarer." } },
            { checkpoint: true, kills: { count: 6, from: 2 }, alloy: 8, xp: 80,
                task: { zh: "点亮另一座检查点，并击毁稀有及以上的怪物", en: "Light another checkpoint and destroy Rare or rarer mobs" },
                start: { zh: "原野外围还有几座熄着的炉灯，先点亮一座，阵亡后就能从那里重铸。撞击者巢的怪更沉更硬，去打掉六只稀有怪。",
                    en: "A few lamps further out are still dark. Light one of them and you can be recast there. The mobs of the Crasher Pit are heavier and harder: destroy six Rare ones." } },
            { read: 3, alloy: 12, xp: 150, points: 1,
                task: { zh: "找到旧沙道的断桅", en: "Find the broken mast on the old sand road" },
                start: { zh: "东侧旧路塌在沙里，断桅还在断续发报，只剩四个字：不许靠近。风从北口灌进来，顺着外环可以去荒漠和其他区域。",
                    en: "The old road in the east lies under the sand, but its broken mast is still sending: do not approach. The wind comes in from the north, where the outer ring leads to the Wastes and beyond." } },
            { read: 10, kills: { count: 3, from: 6, kinds: ["harvester"] }, alloy: 40, xp: 5000, points: 2,
                task: { zh: "查古牧场残骸，击毁究极收割机", en: "Old Pasture wreck & Ultra Harvesters" },
                start: { zh: "北边古牧场还留着末令前的究极收割机，正面刀盘能挡子弹。等配装齐了，和队友去打掉三台，顺便查一查那台旧残骸。",
                    en: "Ultra Harvesters from before the Last Order still cut across the Old Pasture in the north, blades blocking shots from the front. Bring a full loadout, destroy three, and inspect the burnt wreck there." },
                end: { zh: "这批旧收割机的浇铸日期早于末令，金属密度比外头高三倍。南面石地的守卫还在按旧令封路，但北口和外环其余五区都能过去。",
                    en: "These harvesters were cast before the Last Order, with metal three times as dense as the rest. The Guardian still holds the southern stone field, but the north gap leads out to the other five regions." } },
        ],
    },
    wastes: {
        number: 2,
        title: { zh: "沙海封锁线", en: "The Sand Line" },
        after: { of: ["fields"], count: 1 },
        steps: [
            { alloy: 10, xp: 300,
                task: { zh: "穿过原野北口的沙暴", en: "Cross the sandstorm north of the Fields" },
                end: { zh: "沙暴后面就是荒漠。这里的沙都是旧炉灰风化成的，东边布满方块防线，全冲着火山口外围。",
                    en: "Behind the storm lie the Wastes. All this sand is old furnace ash. Lines of squares cover the east, and all of them face the outside of the crater." } },
            { read: 3, alloy: 10, xp: 400,
                task: { zh: "读一读旧废墟路口的补给车", en: "Read the supply car on the old Ruins road" },
                end: { zh: "这辆补给车当年要把炮管运去废墟，半路接到停运令。命令没写理由，只要求所有车体留在原地。",
                    en: "This car was taking barrels to the Ruins when it was told to stop. The order gave no reason. It only wanted every tank to stay where it was." } },
            { kills: { count: 10, from: 2 }, alloy: 10, xp: 500,
                task: { zh: "击毁稀有及以上的怪物", en: "Destroy Rare or rarer mobs" },
                start: { zh: "巡逻队还在绕着沙海和冰湖转圈，路线和旧地图上画的一样。打掉十只稀有以上的怪，把这条路空出来。",
                    en: "The patrols still circle the basin and the lake, exactly as on the old maps. Destroy ten mobs, Rare or rarer, and clear the way." } },
            { kills: { count: 6, from: 3 }, alloy: 15, xp: 700, points: 1,
                task: { zh: "击毁史诗及以上的怪物", en: "Destroy Epic or rarer mobs" },
                start: { zh: "越往东，怪的纯度越高。它们不往外走，只拦往西开的车。去蚁狮坑或孢子林，打掉六只史诗以上的怪。",
                    en: "The further east, the purer the metal of the mobs. They never leave; they only stop tanks heading west. Destroy six, Epic or rarer, in the Antlion Pit or the Spore Wood." } },
            { read: 9, kills: { count: 6, from: 6, kinds: ["antlion"] }, alloy: 40, xp: 5000, points: 2,
                task: { zh: "查流沙窟石碑，击毁究极蚁狮", en: "Sunken Sands stone & Ultra Antlions" },
                start: { zh: "东南边的流沙窟塌出了底，几只究极蚁狮盘在沙漏里，大颚合拢时打不伤。清掉六只，去坑底读出露在沙里的旧石碑。",
                    en: "Sunken Sands in the southeast has caved in, and Ultra Antlions hold the funnels, immune whenever their jaws shut. Destroy six of them and read the stone exposed at the bottom." },
                end: { zh: "沙海下面原本是原炉的冷却槽，炉裂以后水全烧干，细灰一直在往火山口里陷。召唤者仍在东端封路，先记下这里的线索。",
                    en: "A cooling basin lay under this desert once. Since the crack, the water has boiled off and fine ash sinks back toward the crater. The Summoner still holds the east road." } },
        ],
    },
    ruins: {
        number: 3,
        title: { zh: "停摆车间", en: "The Silent Works" },
        after: { of: ["fields"], count: 1 },
        steps: [
            { alloy: 10, xp: 300,
                task: { zh: "进入废墟", en: "Enter the Ruins" },
                end: { zh: "这里是西环军械区，街道还按编号排着。哨兵没有撤岗，见到没登记的车就开火。先去装配车间找出库记录。",
                    en: "This was the armoury of the western Ring, and its streets still have their numbers. The Sentries never left their posts and fire on any tank they do not know. Look for the stock ledger in the Assembly Hall." } },
            { read: 4, alloy: 10, xp: 400,
                task: { zh: "读一读装配车间的台账", en: "Read the ledger in the Assembly Hall" },
                end: { zh: "台账在最后一天把全部炮管标成超限配发，收件栏写着要塞全军。从那天起，车间再没出过新零件。",
                    en: "On its last day the ledger marks every barrel for overload, all of them for the army of the Citadel. Since then the hall has not made a single part." } },
            { kills: { count: 10, from: 2 }, alloy: 10, xp: 500,
                task: { zh: "击毁稀有及以上的怪物", en: "Destroy Rare or rarer mobs" },
                start: { zh: "哨兵和盾卫还在按班次换岗，只是没有谁来接班。打掉十只稀有以上的怪，把车间东侧的路打通。",
                    en: "Sentries and Shield Bearers still keep their shifts, though nobody comes to relieve them. Destroy ten mobs, Rare or rarer, and open the way east of the hall." } },
            { kills: { count: 6, from: 3 }, alloy: 15, xp: 700, points: 1,
                task: { zh: "击毁史诗及以上的怪物", en: "Destroy Epic or rarer mobs" },
                start: { zh: "流浪坦克拿的都是工厂旧库存。它们没收到撤编指令，把所有靠近装配线的车体都当成拆解目标。",
                    en: "The Rogue Tanks carry old stock from the factory. Nobody ever told them to stand down, and to them every tank near the line is there to be taken apart." } },
            { read: 9, kills: { count: 10, from: 6, in: [[42, 155]] }, alloy: 40, xp: 5000, points: 2,
                task: { zh: "查圣所发报机，清理究极守军", en: "Sanctum radio & Ultra guards" },
                start: { zh: "西南圣所里还封着一台备用发报机，外头堆满了究极电塔和旧守军。打进圣所清掉十只究极怪，读出废墟和要塞最后的对答。",
                    en: "A spare transmitter is still sealed inside the Sanctum in the southwest behind Ultra Pylons and old guards. Break in, destroy ten Ultra mobs there, and read the last messages sent to the Citadel." },
                end: { zh: "废墟问要塞为何全军超限，要塞只回了两个字：封炉，此后便没了回音。守备塔防御者仍守在东南，这片军械区早已停摆。",
                    en: "The Ruins asked why the army went into overload. The Citadel answered with two words: seal it. Nothing came after that. The Defender still holds the southeast, while the armoury stays silent." } },
        ],
    },
    stormheights: {
        number: 4,
        title: { zh: "循环禁令", en: "The Order on Repeat" },
        after: { of: ["fields"], count: 1 },
        steps: [
            { reach: [[25, 58]], alloy: 10, xp: 300,
                task: { zh: "抵达雷原风车坡", en: "Reach Windslope in Stormheights" },
                end: { zh: "雷云后面是高地，原野听到的断续电波就从这里发出来。沿着断掉的电缆往东北走，找到信号哨。",
                    en: "The high ground lies behind the storm clouds. The broken signal you heard in the Fields comes from here. Follow the cut cable northeast to the Relay Post." } },
            { read: 4, alloy: 10, xp: 400,
                task: { zh: "读一读信号哨中继台的广播", en: "Listen to the broadcast at the Relay Post" },
                end: { zh: "主桅的广播在这里听得一清二楚，每三十秒重放一遍：不许任何坦克靠近原炉。发报源标在要塞王座。",
                    en: "The main mast comes through clearly here. Every thirty seconds it repeats: no tank is to approach the First Forge. The signal came from the throne in the Citadel." } },
            { kills: { count: 10, from: 2 }, alloy: 10, xp: 500,
                task: { zh: "击毁稀有及以上的怪物", en: "Destroy Rare or rarer mobs" },
                start: { zh: "干扰塔和避雷针专打靠近主桅的车。打掉十只稀有以上的怪，听听广播会不会停。",
                    en: "Jammers and Lightning Rods target tanks near the main mast. Destroy ten mobs, Rare or rarer, and listen for a break in the broadcast." } },
            { kills: { count: 6, from: 3 }, alloy: 15, xp: 700, points: 1,
                task: { zh: "击毁史诗及以上的怪物", en: "Destroy Epic or rarer mobs" },
                end: { zh: "干扰塔把附近所有自动瞄准都锁死了。传令者把整片铜林接成回路，只为让那句禁令不断电。",
                    en: "The Jammers have cut out all auto aim nearby. The Herald wired the whole Copper Field into one circuit to keep that one order on the air." } },
            { read: 9, kills: { count: 5, from: 6, in: [[23, 111]] }, alloy: 40, xp: 5000, points: 2,
                task: { zh: "查静默室铜盘，清理究极单位", en: "Dead Room disc & Ultra mobs" },
                start: { zh: "广播主桅正下方有间听不见电波的静默室，里头全是高硬度的究极雷谷单位。在静默室打掉五只究极怪，查一查原始铜盘。",
                    en: "Right beneath the main mast lies the Dead Room, packed with armored Ultra storm units where no signal reaches. Destroy five Ultra mobs inside and inspect the original copper disc." },
                end: { zh: "原始铜盘表面烧出了五道裂纹，发报源始终指向要塞王座。传令者还在山顶给主桅供电，禁令的真正缘由得去要塞里找。",
                    en: "Five cracks are burnt across the original copper disc, and its source still points to the throne of the Citadel. The Herald keeps the mast powered on the peak; the reason behind the order lies in the Citadel." } },
        ],
    },
    frozensea: {
        number: 5,
        title: { zh: "冻结舰队", en: "The Frozen Fleet" },
        after: { of: ["fields"], count: 1 },
        steps: [
            { reach: [[20, 156], [72, 112]], alloy: 10, xp: 300,
                task: { zh: "抵达冻海出生点或冰桥群", en: "Reach Ice Landing or the Ice Bridges" },
                end: { zh: "暴风雪后面是冻海。冰上全是车辙，都往东北去，没有一道是回来的。先到冰桥群，那里有块调度碑。",
                    en: "Beyond the blizzard lies the Frozen Sea. Tracks cover the ice. All of them lead northeast. None come back. Go to the Ice Bridges first. There is a sailing schedule cut into a stone there." } },
            { read: 3, alloy: 10, xp: 400,
                task: { zh: "读一读冰桥群的调度碑", en: "Read the sailing schedule at the Ice Bridges" },
                end: { zh: "调度碑写着三十七辆重型核心曾改装成船壳，准备离环北行。末令下达后，破冰巨舰奉命把它们全拦在了冰里。",
                    en: "The stone lists thirty-seven heavy cores fitted with hulls to leave the Ring and sail north. When the Last Order came, the Icebreaker was told to stop them all in the ice." } },
            { kills: { count: 10, from: 2 }, alloy: 10, xp: 500,
                task: { zh: "击毁稀有及以上的怪物", en: "Destroy Rare or rarer mobs" },
                start: { zh: "冰帆艇和水雷还守在航道上拦船。现在没有船了，它们就拦车。打掉十只稀有以上的怪，把航道清出来。",
                    en: "Ice Skiffs and Sea Mines still guard the channel. The ships are gone, so now they stop tanks. Destroy ten mobs, Rare or rarer, to clear the channel." } },
            { kills: { count: 6, from: 3 }, alloy: 15, xp: 700, points: 1,
                task: { zh: "击毁史诗及以上的怪物", en: "Destroy Epic or rarer mobs" },
                end: { zh: "冻港里的船头全指着东北外海。最后一份航海日志只留了一行：雾散了十分钟，海对岸有一点稳稳的光。",
                    en: "Every bow in the Frozen Dock points northeast, out to sea. One line remains in the last ship's log: the fog lifted for ten minutes. A steady light on the far shore." } },
            { read: 9, kills: { count: 2, from: 6, kinds: ["hullcracker"] }, alloy: 40, xp: 5000, points: 2,
                task: { zh: "查海端望台侦察艇，击毁究极破舰钳", en: "Sea's End boat & Ultra Hullcrackers" },
                start: { zh: "最北端的海端望台冻着最后一艘侦察艇，重型究极破舰钳守在冰架上。打掉两只究极破舰钳，驶到北端查看艇尾刻下的字。",
                    en: "The last scout boat lies frozen at Sea's End to the far north, guarded by heavy Ultra Hullcrackers. Destroy two of them and check the words cut into the stern at the northern tip." },
                end: { zh: "艇尾只刻了八个字：对岸有光，非本环灯。破冰巨舰仍在主航道巡逻，当年没能北行的车队全冻在了这片浮冰里。",
                    en: "Eight words are cut into the stern: a light on the far shore, no lamp of this Ring. The Icebreaker still patrols the main channel where the fleeing fleet froze in the ice." } },
        ],
    },
    citadel: {
        number: 6,
        title: { zh: "末令真相", en: "The Last Order" },
        after: { of: ["wastes", "ruins", "stormheights", "frozensea"], count: 2 },
        steps: [
            { alloy: 12, xp: 1000,
                task: { zh: "进入要塞", en: "Enter the Citadel" },
                end: { zh: "五条封锁线的命令都从这里发出。要塞的门还开着，里面没有灯。往中间走，王座外面有一块点名碑。",
                    en: "The orders for all five lines came from here. The gates of the Citadel stand open, and there is no light inside. Go to the middle: a stone with the roll call stands outside the throne." } },
            { read: 4, alloy: 12, xp: 1200,
                task: { zh: "读一读王座外的点名碑", en: "Read the roll call outside the throne" },
                end: { zh: "石碑记着最后一次点名：全军打开超限，用狂热火力压住原炉裂缝。三小时后，第一批失控单位开始攻击同僚。",
                    en: "The stone keeps the last roll call: the whole army went into overload to hold the crack of the First Forge shut. Three hours later the first of them turned on the others." } },
            { kills: { count: 10, from: 2 }, alloy: 15, xp: 1500,
                task: { zh: "击毁稀有及以上的怪物", en: "Destroy Rare or rarer mobs" },
                start: { zh: "外环的守军分不清敌我，见什么打什么。打掉十只稀有以上的怪，先在水晶洞和冥土之间站稳。",
                    en: "The guards of the outer ring no longer know friend from foe. Destroy ten mobs, Rare or rarer, and hold your ground between the crystal caves and the Underworld." } },
            { kills: { count: 6, from: 3 }, alloy: 20, xp: 2000, points: 1,
                task: { zh: "击毁史诗及以上的怪物", en: "Destroy Epic or rarer mobs" },
                start: { zh: "越靠近王座，堕落坦克越多，它们都是那次点名里的车。打掉六只史诗以上的怪，打开去中央的路。",
                    en: "The closer to the throne, the more Fallen Tanks: all of them answered that roll call. Destroy six mobs, Epic or rarer, and open the way to the middle." } },
            { read: 9, kills: { count: 4, from: 6, in: [[59, 8]] }, alloy: 40, xp: 5000, points: 2,
                task: { zh: "查晶心刻字，清理究极守卫", en: "Crystal Heart stone & Ultra guards" },
                start: { zh: "西北晶心留着霸主最后刻下的记录，镜面和棱镜把整间晶室封成了折射场。在晶心打掉四只究极怪，读出晶壁上的三行字。",
                    en: "The Overlord's last carved lines sit in the Crystal Heart to the northwest, turned into a field of reflected beams by Mirrors and Prisms. Destroy four Ultra mobs inside and read the three lines on the crystal." },
                end: { zh: "霸主刻字写明：火力加了几倍，裂缝也没合上，原炉每吞一辆车就烧得更旺。六区线索已经拼齐，下一步得打通六位守将的封锁。",
                    en: "The Overlord's carving is plain: multiplied firepower never closed the crack, and every tank the First Forge swallows makes it burn brighter. With all six regions surveyed, only the six Bosses still bar the way." } },
        ],
    },
    guards: {
        number: 7,
        title: { zh: "击败各区 Boss", en: "Defeat the Zone Bosses" },
        after: { of: ["fields", "wastes", "ruins", "stormheights", "frozensea", "citadel"], count: 6, complete: true },
        steps: [
            { bosses: 1, alloy: 40, xp: 5000,
                task: { zh: "击败 1 位区域 Boss", en: "Defeat 1 regional Boss" },
                start: { zh: "六区线索已经齐了，通往原炉的北桥仍被六道防线锁死。按任意顺序击败六区的区域 Boss，此前打过的战绩照旧算数。",
                    en: "All six regions have been surveyed, but the north bridge to the First Forge remains sealed behind six lines of defense. Defeat all six regional Bosses in any order; earlier kills still count." } },
            { bosses: 2, alloy: 40, xp: 5000,
                task: { zh: "击败 2 位不同区域的 Boss", en: "Defeat 2 different regional Bosses" } },
            { bosses: 3, alloy: 40, xp: 5000,
                task: { zh: "击败 3 位不同区域的 Boss", en: "Defeat 3 different regional Bosses" } },
            { bosses: 4, alloy: 40, xp: 5000,
                task: { zh: "击败 4 位不同区域的 Boss", en: "Defeat 4 different regional Bosses" } },
            { bosses: 5, alloy: 40, xp: 5000,
                task: { zh: "击败 5 位不同区域的 Boss", en: "Defeat 5 different regional Bosses" } },
            { bosses: 6, alloy: 40, xp: 5000,
                task: { zh: "击败全部 6 位区域 Boss", en: "Defeat all 6 regional Bosses" },
                end: BOSS_CHAPTER_FINALE },
        ],
    },
    firstforge: {
        number: 8,
        title: { zh: "合炉与远光", en: "The Forge Closes, a Light in the Distance" },
        after: { of: [BOSS_CHAPTER_ID], count: 1, complete: true },
        steps: [
            { reach: [[47, 81]], alloy: 20, xp: 3000,
                task: { zh: "抵达炉门", en: "Reach the Forge Gate" },
                end: { zh: "冠塔北面的热风全往里抽。炉门地上摆着几百副半截车壳，炉芯还没冷，随时在往回拽金属。",
                    en: "North of the Crown Tower, the hot wind blows straight into the forge. Hundreds of half-finished hulls lie at the gate. The core is still hot, still pulling metal back in." } },
            { read: [2, 3], alloy: 20, xp: 4000,
                task: { zh: "读冷模场的铸炉碑或废渣道的炉壳铭文", en: "Read the stone in the Mold Yard or the inscription in the Slag Run" },
                end: { zh: "铭文写明炉芯自带回火闸，只有过载失衡时才会合上外壳。外面的强攻压不住它，只能从炉口里面打停。",
                    en: "The inscription describes a safety gate in the core. It seals the casing only when the core overloads. No amount of fire from outside will stop it. You have to get inside." } },
            { kills: { count: 12, from: 5 }, alloy: 30, xp: 5000,
                task: { zh: "击毁神话及以上的怪物", en: "Destroy Mythic or rarer mobs" },
                start: { zh: "护炉的怪都朝里站着，它们也被炉芯拽住了。走铸造廊或引火渠都行，打掉十二只神话及以上的怪物。",
                    en: "The guards all face inward. The core has them in its grip too. Take the Cast Hall or the Ember Duct and destroy twelve mobs, Mythic or rarer." } },
            { boss: ["forgeheart"], alloy: 100, xp: 12000, points: 6,
                task: { zh: "击毁原炉之心", en: "Destroy the Heart of the Forge" },
                end: { zh: "原炉之心停转，四圈炉瓣咔哒合拢，往里拽的吸力散了。同一时间，冻海东北方的海平线上，另一座炉火稳稳亮了起来。",
                    en: "The Heart of the Forge stops. Four rings of plates click shut and the pull is gone. At that same moment, on the northeastern horizon of the Frozen Sea, another furnace lights up and burns steadily." } },
        ],
    },
};

/** By region. The id of a text is its region and its number from 1: `fields.1`. */
export const TEXT_POINTS: Readonly<Partial<Record<ZoneId, readonly TextPoint[]>>> = {
    fields: [
        { at: [82, 64], look: "stone", place: { zh: "出生点北", en: "North of the Spawn" },
            text: { zh: "原野一号炉灯。浇铸编号自零重计，未接入主桅频道。若车体损毁，残片将按最近亮起的灯座重铸。", en: "Furnace lamp No. 1 of the Fields. Casting numbers start again from zero; not registered on the main mast. A lost hull is recast from its remains at the lamp lit last." } },
        { at: [93, 48], look: "wreck", place: { zh: "方块牧场", en: "Square Ranch" },
            text: { zh: "一台半埋在草里的旧压块机。原野最早只是试模场，多余的合金浇成方块和五边形，堆在草地上等拖车来拉。拖车再没来过。", en: "An old press, half buried in the grass. The Fields were a trial foundry once. Spare alloy was cast into squares and pentagons and left outside for the tow trucks, which never came back." } },
        { at: [164, 77], look: "mast", place: { zh: "旧东沙袋口", en: "Old Eastern Gate" },
            text: { zh: "断了一半的中继杆，每隔半分钟吐出四个字：不许靠近。原本向东通往荒漠的路已经被沙埋死，新路改到了北面沙口。", en: "Half a relay mast. Every thirty seconds it spells out the same words: do not approach. The old road east to the Wastes is buried in sand, and the new one starts at the northern sand gap." } },
        { at: [50, 12], look: "stone", place: { zh: "北沙口", en: "Northern Sand Gate" },
            text: { zh: "路标被风沙磨掉一半：向北过沙暴带入荒漠，风里无怪，直行六格即换区。不要停在沙墙里回炉。", en: "The sand has worn away half of the sign: north through the sandstorm to the Wastes. Nothing lives in the wind, and the next region starts six cells on. Do not get recast inside the storm." } },
        { at: [80, 105], look: "wreck", place: { zh: "撞击者巢", en: "Crasher Pit" },
            text: { zh: "八条浅沟从坑底往外扒，全是小撞击者留下的履带痕。原炉出故障前，它们只负责把废铁推进熔炉，现在见什么撞什么。", en: "Eight shallow ruts lead out of the pit, all left by small Crashers. Before the furnace failed they only pushed scrap into the smelter. Now they ram whatever they see." } },
        { at: [36, 74], look: "wreck", place: { zh: "秘密捷径", en: "Hidden Shortcut" },
            text: { zh: "树墙底下塞着一辆断了炮管的运输车。车厢里贴着维护条：巡逻怪进不了窄渠，打不过就钻进来，别在里面开火。", en: "A transporter with a broken barrel is stuck under the trees. The note in its bed reads: patrols do not fit into the narrow channels. If a fight goes wrong, slip in here, and do not fire inside." } },
        { at: [125, 134], look: "stone", place: { zh: "环湖沙滩", en: "Lakeside" },
            text: { zh: "浅水碑：炮艇吃水浅，只能绕湖走，上不了岸。弹丸过得了水面，站在岸边反击比绕着跑省事。", en: "Shallow water ahead. Gunboats only circle the lake and never come ashore. Shots cross the water, so it is easier to fire back from the bank than to run around it." } },
        { at: [156, 22], look: "mast", place: { zh: "蜂巢林", en: "Hive Wood" },
            text: { zh: "歪斜的工频杆，底座粘满蜂蜡。最后一笔日志写着：把五件同档炮管放进炉灯重熔，偶尔能压出高一档的密实管，烧裂了就只剩几截废铁。", en: "A crooked power pole, its foot covered in beeswax. The last entry of the log: melt five barrels of one rarity in a lamp, and now and then a denser one comes out. When they crack, only scrap is left." } },
        { at: [26, 150], look: "stone", place: { zh: "采石场", en: "Old Quarry" },
            text: { zh: "采石场记录：原野南缘的石壁全是火山口早期喷出的冷渣。滚石原是用来压平路基的，撞到怪群比撞到自己划算。", en: "Quarry record: the rock along the southern edge is cold slag from the early years of the crater. The Boulders were made to level the roads. Better they hit the mobs than you." } },
        { at: [114, 17], look: "wreck", place: { zh: "古牧场", en: "Old Pasture" },
            text: { zh: "角落里卧着一台烧成暗红的旧收割机，刀盘上刻着日期。那是原野唯一一批在末令之前浇出的究极体，金属密度比外头高出三倍。", en: "An old harvester, burnt to a dark red, lies in the corner with a date cut into its blade. It is from the only batch of Ultra bodies cast here before the Last Order, three times as dense as those outside." } },
    ],
    wastes: [
        { at: [50, 163], look: "stone", place: { zh: "南沙道入口", en: "Southern Sand Road" },
            text: { zh: "荒漠界碑：向南穿过沙暴就是原野，沙暴里没有怪。东面越走越难，召唤者守在最东头。先点亮附近的炉灯，再往东去。", en: "Boundary stone of the Wastes: the Fields lie south of the sandstorm, and nothing lives in it. The way gets harder towards the east, where the Summoner keeps watch. Light the lamps nearby before you go there." } },
        { at: [43, 77], look: "wreck", place: { zh: "大沙海石丘", en: "Great Basin" },
            text: { zh: "这辆沙海巡逻车装着两件推进器，车头还卡着半块黄色方块。召唤者把整片盆地划成隔离区，任何往西靠的编队都被赶回原野。", en: "A patrol car of the Great Basin with two boosters and half a yellow square stuck in its front. The Summoner has closed off all of it and drives every column that heads west back to the Fields." } },
        { at: [108, 56], look: "wreck", place: { zh: "旧废墟路口", en: "Old Ruins Road" },
            text: { zh: "货箱上夹着两张调令。第一张：旧炮管四十二件，送废墟返修。第二张晚了三个小时：即刻停运，原地待命。炮管还在箱里，锈成了一整块。", en: "Two orders are clipped to the crate. The first: forty-two old barrels, return to the Ruins for repair. The second came three hours later: stop at once and wait. The barrels are still inside, rusted into one block." } },
        { at: [77, 31], look: "stone", place: { zh: "冰湖西岸", en: "Western Shore" },
            text: { zh: "冰湖水深记录：最后一次测量是零，湖水冻到了底。雪球会追着车滚，越滚越大，也越滚越慢。引它撞墙，或者趁它还小先打掉。", en: "Depth of the Frozen Lake: zero at the last reading, frozen to the ground. Snowballs roll after a tank, and the bigger they get, the slower they are. Lead them into a wall, or break them while they are small." } },
        { at: [105, 14], look: "mast", place: { zh: "冰湖北口", en: "Northern Gap" },
            text: { zh: "气象杆还在报数：风速九级，能见度六格。暴风雪那边是冻海。三十七辆重型车从这里往北走过，出发都有登记，抵达一栏是空的。", en: "The weather mast is still reporting: wind force nine, visibility six cells. The Frozen Sea lies behind the blizzard. Thirty-seven heavy tanks went north here. All of them signed out, and none signed in." } },
        { at: [40, 127], look: "wreck", place: { zh: "毒沼捷径", en: "Bog Shortcut" },
            text: { zh: "泥里埋着一只空油桶，桶盖刻着字：把用不上的炮管扔进炉灯熔回合金，只看纯度不分型号。毒沼里炮管烂得快，趁早熔掉省地方。", en: "An empty oil drum in the mud, with words cut into its lid: melt spare barrels down to alloy in a lamp; only their rarity counts, not their kind. Barrels rot quickly in the bog, so do it early." } },
        { at: [80, 164], look: "stone", place: { zh: "孢子林南缘", en: "Spore Wood" },
            text: { zh: "林区告示：孢子菇打破以后，毒雾五秒才散，还会引爆旁边的菇。离远了打，一颗能清掉半片林子。离近了打，清掉的是自己。", en: "Notice: the poison of a broken Sporecap stays for five seconds and sets off the ones beside it. From far away, one shot clears half the wood. From close by, it clears you." } },
        { at: [125, 84], look: "wreck", place: { zh: "天险窄道", en: "The Strait" },
            text: { zh: "六辆旧车首尾相接，车头全朝西，那边是火山口。召唤者的方块从前面推过来，把它们挤成一堆。最后一辆的炮弹是满的，一发没开。", en: "Six old tanks stand bumper to bumper, all facing west, towards the crater. The Summoner's squares came from the front and crushed them together. The last one is fully loaded and never fired a shot." } },
        { at: [141, 118], look: "stone", place: { zh: "流沙窟", en: "Sunken Sands" },
            text: { zh: "流沙坑底露出一截火山口外墙的铆钉。沙海下面原本是冷却槽，炉裂后水全烧干，只剩细灰和往里吸的沙漏。", en: "Rivets of the crater's outer wall show at the bottom of the quicksand. A cooling basin lay under the desert once. When the furnace cracked, its water boiled away and left fine ash that sinks inwards." } },
    ],
    ruins: [
        { at: [69, 11], look: "stone", place: { zh: "出生广场", en: "Plaza" },
            text: { zh: "西环军械区总目录：北为装配线，东为油桶库，南为排污泵站。戒严日起全部库存封存，未经要塞放行不准外运。", en: "Directory of the western armoury: assembly lines to the north, barrel stores to the east, pumping station to the south. All stock is sealed under martial law. Nothing leaves without the Citadel's permission." } },
        { at: [39, 70], look: "wreck", place: { zh: "旧斗场边缘", en: "Old Pit" },
            text: { zh: "盾卫用过的旧靶子，正面几十处凹痕，背面一处也没有。它掷出盾牌的时候，正面也是空的，直到盾牌飞回来为止。", en: "An old target used by the Shield Bearers. Dozens of dents in the front, not one in the back. When they throw their shield, their own front stays open until it has flown back." } },
        { at: [21, 12], look: "stone", place: { zh: "旧荒漠路口", en: "Old Wastes Road" },
            text: { zh: "向北的旧货道在塌方后断在海崖边。路牌下面有人用焊枪刻了新指路：要上雷原，改走装配车间北墙。", en: "The old freight road north broke off at the cliffs after a landslide. Somebody has welded new directions under the sign: to reach the Stormheights, take the north wall of the Assembly Hall." } },
        { at: [126, 29], look: "stone", place: { zh: "装配车间", en: "Assembly Hall" },
            text: { zh: "装配车间出库台账。最后一页：炮管一千二百件，火力上限一栏全部划掉，改成“不设上限”。收件方：要塞全军。后面的页只画了格线。", en: "Stock ledger of the Assembly Hall. Last page: twelve hundred barrels, every entry in the firepower column crossed out and replaced by \"no limit\". Receiver: the whole army of the Citadel. The pages after it are empty." } },
        { at: [124, 13], look: "mast", place: { zh: "装配车间北口", en: "Hall, North Gate" },
            text: { zh: "中继杆的指针一直朝北，信号从高地上来，每三十秒一次。云里的电闪不伤车，避雷针招来的落雷会。看见地上的红圈就让开。", en: "The needle of the relay mast points north all the time. The signal comes from the highlands, once every thirty seconds. The clouds do no harm, but Lightning Rods call down strikes. Leave the red circles on the ground." } },
        { at: [99, 88], look: "wreck", place: { zh: "工厂捷径", en: "Factory Shortcut" },
            text: { zh: "检修车卡在管道里，工单上写着：磁铁会把炮弹吸走，先拆磁铁，再打它后面的。工单没有签收，磁铁都还在车间里。", en: "A repair car is stuck in the pipe. Its work order says: Magnets pull shots away, so take them out first and then whatever is behind them. Nobody signed it, and the Magnets are still in the hall." } },
        { at: [76, 128], look: "wreck", place: { zh: "泵站水池南岸", en: "Pump Station" },
            text: { zh: "抽水机的外壳从底下被顶穿，裂口朝上。地面的鼓包停住时赶快离开。钻地虫冲出来以后有一秒半动不了，那时候再打。", en: "The housing of a pump, broken open from below. When a moving mound stops, get away from it. A Burrower that has come up cannot move for a second and a half. That is the time to hit it." } },
        { at: [147, 88], look: "stone", place: { zh: "油桶仓库", en: "Barrel Store" },
            text: { zh: "仓库守则第一条：油桶之间至少隔四格。第二条：库内禁止开火。现在桶挨着桶，怪挨着桶，第二条可以先放一放。", en: "Rule one of the store: keep four cells between oil barrels. Rule two: no firing inside. Now barrel stands beside barrel and mob beside barrel, so rule two can wait." } },
        { at: [42, 155], look: "mast", place: { zh: "圣所", en: "Sanctum" },
            text: { zh: "密室里的备用发报机记录了最后三条对答。废墟问要塞为何全军超限，要塞只回了两字：封炉。第三条发出去后再无回音。", en: "The spare transmitter in this hidden room kept the last three messages. The Ruins asked why the whole army went into overload. The Citadel sent two words: seal it. The third message was never answered." } },
    ],
    stormheights: [
        { at: [29, 164], look: "mast", place: { zh: "断线谷南口", en: "Wire Gorge, South End" },
            text: { zh: "谷口的电缆断成三截，断口很齐，是从南边拉断的。末令播出以后，废墟再没往这边发过一个字，也没派车来修。", en: "The cable at the mouth of the gorge lies in three pieces. Clean breaks, pulled from the south. Since the Last Order went out, the Ruins have sent neither a word nor a repair truck." } },
        { at: [21, 16], look: "stone", place: { zh: "出生点风标下", en: "Wind Camp Vane" },
            text: { zh: "风向记录分成两段。炉裂以前，风从东南的火山口吹来，时有时无。炉裂以后，风一直往那边去，没有停过一天。", en: "The wind log has two parts. Before the First Forge cracked, the wind blew now and then from the crater to the southeast. Since the crack it has blown towards the crater every day." } },
        { at: [15, 62], look: "wreck", place: { zh: "风车坡西崖", en: "Windslope, West Cliff" },
            text: { zh: "崖边斜靠着三辆车，都是被风推过来的。风轮出风以前会先亮出扇面，看见了就往侧面开。推进器顶着风开，很费时间。", en: "Three tanks lean against the cliff where the wind pushed them. A fan lights up before a Wind Vane blows. Turn aside when you see it. Even with a Thruster it takes a long time to drive into the wind." } },
        { at: [121, 18], look: "mast", place: { zh: "信号哨中继台", en: "Relay Post" },
            text: { zh: "末令全文：不许任何坦克靠近原炉。在编单位取消火力上限，原地封锁，等候撤令。发报：要塞王座。重放次数已经写满，盖住了日期。", en: "Last Order in full: no tank is to approach the First Forge. All units on the roll, lift the firepower cap. Hold your positions until the order is withdrawn. From the throne in the Citadel. The repeat count has run over the date." } },
        { at: [121, 44], look: "stone", place: { zh: "云脊道中段", en: "Cloudbridge" },
            text: { zh: "云脊道往东接冻海冰堤，路窄风急，两侧无怪。北面岔口通竞技场，跨过那道门会自动离队，只打单人赛。", en: "East across Cloudbridge to the Ice Causeway on the Frozen Sea. Narrow road, strong winds, no mobs on either side. The north fork leads to the Colosseum. You leave your squad at the gate and fight alone." } },
        { at: [111, 52], look: "wreck", place: { zh: "电缆捷径内", en: "Cable Trench" },
            text: { zh: "电缆沟里停着一辆放线车，线盘空了。它把最后一段线接到主桅，自己就没电了。沟很窄，巡逻怪进不来，可以在这里歇一会儿。", en: "A cable truck stands in the trench with an empty reel. It ran the last length of wire to the main mast and ran out of power. The trench is too narrow for patrols. You can rest here." } },
        { at: [66, 131], look: "mast", place: { zh: "铜塔林中心", en: "Mast Forest" },
            text: { zh: "三号接地桩仍带余电。为了挡住火山口传来的干扰，当年在这片高地插了四百根铜杆，现在全成了引雷针。", en: "Ground rod No. 3 still holds a charge. Four hundred copper rods were driven into the high ground to block interference from the crater. Now they all draw lightning." } },
        { at: [75, 158], look: "wreck", place: { zh: "蓄电谷水池旁", en: "Capacitor Basin Pool" },
            text: { zh: "几辆烧焦的旧车围成一圈，中间空着。电容球挨打会攒电，攒满就往四周放。看它快亮满时先停火，退到圈外，放完再打。", en: "A ring of burnt tanks with nothing in the middle. A Capacitor stores charge when hit and releases it in all directions when full. As it lights up, stop firing. Back out of the ring and wait for the discharge." } },
        { at: [23, 111], look: "stone", place: { zh: "静默室", en: "Dead Room" },
            text: { zh: "广播主桅正下方反而是整座高地唯一听不见电波的地方。这里放着当年签发末令的原始铜盘，盘面已经烧出五道裂纹。", en: "Right under the main mast is the only place on the heights where the signal cannot be heard. The copper disc that carried the original Last Order lies here. Five cracks are burnt into its face." } },
    ],
    frozensea: [
        { at: [109, 163], look: "stone", place: { zh: "旧航道南口", en: "Old Lane, South End" },
            text: { zh: "旧航道起点。重型车从荒漠过来，在前面的冻港装上船壳。碑上刻着出发次序，一号到三十七号，后面留着空白，说还有车会来。", en: "Start of the old channel. Heavy tanks came from the Wastes to take on hulls at the Frozen Dock ahead. The stone lists the sailing order, one to thirty-seven. A space was left for more tanks to come." } },
        { at: [25, 159], look: "wreck", place: { zh: "出生点冰棚", en: "Ice Landing" },
            text: { zh: "冰棚下停着一副船壳底座，拆下来的履带整齐地放在一边。编号三十八，没赶上船队。旁边的炉灯是它自己点的。", en: "A hull frame sits under the ice shelf. Its tracks have been taken off and stacked neatly beside it. No. 38 missed the fleet. It lit its own lamp here." } },
        { at: [88, 126], look: "stone", place: { zh: "冰桥群调度碑", en: "Ice Bridges, Sailing Schedule" },
            text: { zh: "出航调度：三十七艘，分三批过桥，重的走中间。第一批已过，第二批等候。末令到达，全部停航。破冰巨舰不再领航，改为封锁航道。", en: "Sailing schedule: thirty-seven ships in three groups across the bridges. Heavy ships in the middle. First group across. Second group waiting. Last Order received. All sailings halted. Icebreaker to close the channel instead of leading the fleet." } },
        { at: [28, 69], look: "stone", place: { zh: "冰堤道岔口", en: "Ice Causeway Fork" },
            text: { zh: "岔路牌：向西去雷原，向北是竞技场东门。进门就算离队，场内只认自己的战绩。只想赶路的，沿冰堤直走。", en: "Sign at the fork: west to Stormheights, north to the east gate of the Colosseum. You leave your squad at the gate. Only your own score counts inside. For the through road, stay on the causeway." } },
        { at: [35, 137], look: "wreck", place: { zh: "冰脊捷径内", en: "Ice Ridge Shortcut" },
            text: { zh: "冰缝里夹着一枚没炸的鱼雷。鱼雷刚出水时又慢又轻，飞远了才厉害。靠近岸边再横着躲，或者趁早把它打掉。", en: "An unexploded torpedo is wedged in the ice. Torpedoes are slow and weak just out of the water. They hit harder the farther they go. Stay near the bank and dodge sideways, or shoot them down early." } },
        { at: [36, 82], look: "wreck", place: { zh: "冻港船坞", en: "Frozen Dock" },
            text: { zh: "半截舰体冻在灰蓝冰里，船舷刷着编号 14。焊缝很粗，看得出是把重型车体匆忙拼在一起，连炮管都没来得及拆。", en: "Half a ship is frozen in the blue-grey ice, No. 14 painted on its side. The rough welds show how quickly the heavy tanks were joined together. There was no time even to take off the barrels." } },
        { at: [48, 111], look: "mast", place: { zh: "舰冢主舰旁", en: "Fleet Grave, Flagship" },
            text: { zh: "主舰的电台留着最后一段通话。二号船问还能走多远，主舰回答：冰已经合上了，关灯，省着点电。后面是四十分钟的空白。", en: "The flagship's radio kept the last exchange. Ship No. 2 asked how much farther they could go. The flagship replied: the ice has closed. Turn off the lamps. Save power. Then forty minutes of silence." } },
        { at: [68, 22], look: "mast", place: { zh: "北灯塔塔底", en: "North Beacon" },
            text: { zh: "灯塔早已停转，只有蓄电池还在记录风向。最后一页写着：南边火山口红光越亮，冰面裂得越快，留下来早晚全得回炉。", en: "The beacon stopped turning long ago. Only the battery still logs the wind. Last page: the brighter the red light in the crater to the south, the faster the ice cracks. Stay here and we will all go back into the furnace." } },
        { at: [136, 9], look: "wreck", place: { zh: "海端望台", en: "Sea's End" },
            text: { zh: "最北端冻着一艘轻型侦察艇，望远镜锁在东北方位。艇尾刻着八个字：对岸有光，非本环灯。", en: "A light scout boat lies frozen at the northern tip. Its telescope is locked to the northeast. Cut into the stern: a light on the far shore. No lamp of this Ring." } },
    ],
    citadel: [
        { at: [83, 159], look: "stone", place: { zh: "要塞南门", en: "South Gate" },
            text: { zh: "要塞南门。墙一层套一层，门开在不同的方向，直着走进不去。西边是水晶洞，东边是冥土，中间的高台就是王座。", en: "South gate of the Citadel. Wall behind wall, with every gate on a different side, so there is no straight way in. Crystal caves to the west, the Underworld to the east, and the throne on the high ground between them." } },
        { at: [164, 75], look: "stone", place: { zh: "东林雾口", en: "Eastern Grove" },
            text: { zh: "向东穿过幽雾是原野。雾很冷，是从冥土沉下来的。从原野来的新车注意：墓碑旁边的怪倒下以后还会站起来，先打墓碑。", en: "The Fields lie east, behind the gloom. The mist is cold because it sinks down from the Underworld. New tanks from the Fields, take note: what falls beside a Tombstone gets up again. Break the stone first." } },
        { at: [37, 10], look: "wreck", place: { zh: "西北雾口", en: "Northwest Valley" },
            text: { zh: "运输车停在雾边，车厢里全是改过的炮管，刻着火力上限的铭牌都磨平了。送货单上只有去程，没有写回程。", en: "A transport car at the edge of the dust, full of altered barrels. The plates with their firepower limits have been ground flat. The delivery note lists the way here and no way back." } },
        { at: [83, 115], look: "stone", place: { zh: "王座外碑", en: "Throne Stone" },
            text: { zh: "点名记录。第一小时：到一千零四十，全部超限，裂缝收窄两格。第二小时：到九百一十。第三小时：到六百，其中二百不听号令。第四小时没有点名。", en: "Roll call. First hour: 1,040 present, all in overload, crack narrower by two cells. Second hour: 910. Third hour: 600, of whom 200 no longer obey. There was no roll call in the fourth hour." } },
        { at: [61, 124], look: "wreck", place: { zh: "捷径夹道", en: "Hidden Passage" },
            text: { zh: "墙缝里卡着一辆早期的核心台，外壳标着型号代号，没有名字。上面印着炉温检查章：超过火力上限五成后，外壳五分钟内开裂。", en: "An early core is wedged between the walls. It has a model code on its hull and no name. The furnace inspector stamped it: half above the firepower limit, the hull cracks within five minutes." } },
        { at: [28, 96], look: "stone", place: { zh: "晶簇林", en: "Crystal Grove" },
            text: { zh: "试射场规则：炮弹穿过晶簇会分成三发，每发只剩四成力，打出去和打过来都一样。开火以前，先看清晶簇在谁那一边。", en: "Rules of the firing range: a shot that passes a Crystal Cluster splits into three, each with four tenths of its strength, whoever fired it. Before you shoot, see on whose side the crystals are." } },
        { at: [145, 79], look: "wreck", place: { zh: "墓园", en: "Graveyard" },
            text: { zh: "冥土里的旧模版裂成了墓碑模样。它们已经分辨不出活车和废铁，只要旁边有怪倒下，就自动照旧样子重铸半副身子。", en: "Old casting moulds, cracked into the shape of gravestones. They can no longer tell a tank from scrap. Whatever falls beside them, they cast half of it again after the old pattern." } },
        { at: [88, 12], look: "mast", place: { zh: "冠塔", en: "Crown Tower" },
            text: { zh: "冠塔原本是霸主查看原炉火候的观测口。炉裂那天，它下令把北桥锁死，只留给没接过末令、能顶住炉吸的后来者。", en: "From this tower the Overlord watched the fire of the First Forge. On the day of the crack it had the north bridge locked, to be opened only by a tank that never took the Last Order and can bear the pull of the furnace." } },
        { at: [59, 8], look: "stone", place: { zh: "晶心", en: "Crystal Heart" },
            text: { zh: "晶壁上刻着霸主留下的三行字：火力加了几倍，裂缝没有合上。它每吞掉一辆车，炉火就更旺一些。别再派车过来。", en: "Three lines that the Overlord cut into the crystal: we multiplied our fire, and the crack did not close. Each tank it swallows makes the furnace burn brighter. Send no more." } },
    ],
    firstforge: [
        { at: [48, 87], look: "stone", place: { zh: "炉门南桥头", en: "South Bridge at the Forge Gate" },
            text: { zh: "原炉总浇口。本炉铸造一切炉环构件，炉温分八档，由普通至超级。严禁已成形高纯度车体靠近主炉芯。", en: "Main pouring gate of the First Forge. Every part of the Ring is cast here, at eight heat settings from Common to Super. Finished hulls of high purity must stay clear of the main core." } },
        { at: [16, 65], look: "stone", place: { zh: "冷模场铸炉碑", en: "Foundry Stone in the Mold Yard" },
            text: { zh: "铸炉碑：炉芯设回火闸一道，过载时外壳自动合拢。闸装在炉口以内，外面的火力够不着。每百炉检查一次，最后一次没有填结果。", en: "Foundry stone: a safety gate seals the casing when the core overloads. The gate is inside the furnace mouth, out of reach of fire from outside. Inspect every hundred pours. The last result is blank." } },
        { at: [58, 63], look: "wreck", place: { zh: "废渣道渣池旁", en: "Beside the Pool in the Slag Run" },
            text: { zh: "渣车翻在池边，车斗里压着一块炉壳，内侧铸着字：过载即闭，须从内侧触发。这块壳是从炉口崩出来的，断面朝外。", en: "A slag cart lies on its side by the pool. A piece of casing in its bed bears a cast inscription: closes on overload, trigger from inside. It broke away from the furnace mouth, the torn edge facing out." } },
        { at: [39, 81], look: "wreck", place: { zh: "冷却捷径管道口", en: "Mouth of the Cooling Vent" },
            text: { zh: "检修管里躺着一辆半途卡住的堕落坦克，车身上的裂纹全是往外撑开的。它当年想钻进来关炉，却在炉口前先被超限烧穿。", en: "A Fallen Tank is wedged halfway down the service pipe. Every crack in its hull opens outward. It tried to crawl in and shut the forge down, but overload burned through the hull before it reached the mouth." } },
        { at: [24, 26], look: "stone", place: { zh: "铸造廊熔渠岸", en: "Channel Bank in the Cast Hall" },
            text: { zh: "铸造廊日报：坦克二十四辆，炮管三百件。炉裂以后改记回收量，数字一天比一天大，产量一栏从此是零。", en: "Cast Hall daily report: twenty-four tanks, three hundred barrels. After the forge cracked, they began recording how much came back. That figure rose every day. Output stayed at zero." } },
        { at: [82, 66], look: "mast", place: { zh: "引火渠东壁", en: "East Wall of the Ember Duct" },
            text: { zh: "这根桅杆只收不发，听见的也是那句禁令，音量调到了最低。炉渣虫打碎以后还会炸一次，别让它们死在车底下。", en: "This mast only receives. Even at the lowest volume you can hear the same order to stay away. Cinder Mites explode once more after they break apart. Keep them out from under your hull." } },
        { at: [66, 26], look: "stone", place: { zh: "炉瓣厅东桥头", en: "East Bridge of the Crucible Ring" },
            text: { zh: "过桥须知：锻锤挥动以前，它面前的地会先亮红，身后挥不到。挥空以后它要歇一会儿，过桥和还手都趁那时候。", en: "Bridge notice: the ground in front of a Forge Hammer glows red before it swings. It cannot reach behind itself. After a miss it has to rest. That is your chance to cross or fire back." } },
        { at: [12, 7], look: "wreck", place: { zh: "原模库", en: "Prototype Vault" },
            text: { zh: "架子上摆着十二套核心的原始母模，幻影、猞猁、闪光只刻了编号和重量级，没有任何人物记述。形状本就没有名字，只是模子。", en: "The shelves hold the master molds for twelve cores. Phantom, Lynx and Bagliore bear only serial numbers and weight classes. No biographies. The shapes never had names. They were just molds." } },
    ],
    colosseum: [
        { at: [20, 19], look: "stone", place: { zh: "西北入口", en: "Northwest Gate" },
            text: { zh: "竞技场单人演武守则：入场即离队，擂台内不问来历，靠击杀攒分，倒下时把高分折成赏金炮管留给赢家。", en: "Rules of the Colosseum: whoever enters leaves the squad. Nobody asks where you come from. Kills earn points, and whoever falls with a high score leaves a bounty barrel to the winner." } },
        { at: [55, 19], look: "stone", place: { zh: "东北入口", en: "Northeast Gate" },
            text: { zh: "东门守则：交战时不能躲进炉灯，也不能半路离场。走了按倒下算，分数清零，够数的还要留下赏金。", en: "Rules of the east gate: no hiding at a lamp and no leaving during a fight. Whoever walks out counts as defeated, loses the score, and still pays the bounty if it was high enough." } },
        { at: [38, 15], look: "wreck", place: { zh: "角斗营", en: "Barracks" },
            text: { zh: "旧护甲上刻着操典编号。这里原是测试新炮管耐压的地方，末令停播后，冠军照旧每天开场，说只要还在打，炮管就不会生锈。", en: "Old armour with drill numbers. New barrels were tested here once. After the Last Order the Champion went on opening the games every day. As long as we fight, it says, no barrel rusts." } },
        { at: [15, 37], look: "stone", place: { zh: "网场绳桩", en: "Net Yard" },
            text: { zh: "网只在落地的一下算数，落地以前开出红圈就没事。网住以后，网斗士会直冲过来。它冲空了要歇两秒，那时候还手。", en: "A net only counts when it lands. Leave the red circle before that and nothing happens. The Retiarius then charges at whatever it has caught. If it misses, it has to rest for two seconds. Strike back then." } },
        { at: [60, 38], look: "wreck", place: { zh: "武库箭槽", en: "Armoury" },
            text: { zh: "箭槽里还剩三支重箭，每支都比新车的炮管长。弩炮的瞄准线先跟着车走，定住以后就不再动。等它定住，再横着开。", en: "Three heavy bolts are left in the rack, each longer than the barrel of a new tank. The aiming line of a Ballista follows you first and then stops. Once it stands still, drive sideways." } },
        { at: [38, 60], look: "wreck", place: { zh: "兽栏铁笼", en: "Beast Pens" },
            text: { zh: "笼门是从里面推开的，锁还挂在原处。驯兽师一倒，斗兽会发疯五秒，然后自己散掉。这五秒往外跑，别回头。", en: "The cage was pushed open from inside, and the lock still hangs in its place. When a Beastmaster falls, its beasts rage for five seconds and then fall apart. Run during those five seconds and do not look back." } },
        { at: [40, 24], look: "stone", place: { zh: "赛道北弯道", en: "Northern Bend" },
            text: { zh: "赛道守则：一律顺时针。单圈纪录一百零一秒，由战车保持。最慢的一圈没有记完，那辆车停在弯道上倒了个头。", en: "Rules of the track: always clockwise. Lap record: 101 seconds, held by a Chariot. The slowest lap was never finished. That car stopped in the bend and turned around." } },
        { at: [32, 35], look: "mast", place: { zh: "中庭", en: "Court" },
            text: { zh: "天线早被冠军拧歪了。最后一条记录是冠军自己录的：外环的人爱去关炉就去，这片沙场只认准头和步法。", en: "The Champion bent this antenna long ago. The last recording is its own voice: let those on the Ring go and shut their furnace. On this sand only aim and footwork count." } },
    ],};
