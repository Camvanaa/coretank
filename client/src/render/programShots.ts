import type { ProgramLook } from "../../../shared/src";
import { addLine, addPolygon } from "./groundShapes";
import { both, box, discs, part, shape, type BodyPart, type MobBody } from "./mobParts";

const TURN = 2 * Math.PI;
const INK = 0x303345, STEEL = 0xd2deec, WHITE = 0xfffdf0, GOLD = 0xffda54, AMBER = 0xff9539;
const FIRE = 0xe6553a, ICE = 0x7be0f2, VIOLET = 0x9b5de5, MINT = 0x48c9a9, GREEN = 0x66df78;
const none = { outline: "none" } as const;
const line = { isLine: true, width: 1.2 } as const;
const thin = { width: 0.65 };
const body = (reach: number, ...parts: BodyPart[]): MobBody => ({ reach, parts });
const rim = (team: number) => part(team, discs([0, 0, 1]));
const dot = (color: number, r: number, x = 0, y = 0) => part(color, discs([x, y, r]), none);
const oval = (x: number, rx: number, ry: number) => (p: Path2D) => p.ellipse(x, 0, rx, ry, 0, 0, TURN);
const star = (points: number, r: number, waist: number) => (p: Path2D) =>
    addPolygon(p, 0, 0, points * 2, 0, i => i % 2 ? waist : r);
const plus = (color: number, r: number) => part(color, p => {
    p.rect(-r, -r / 3, 2 * r, 2 * r / 3);
    p.rect(-r / 3, -r, 2 * r / 3, 2 * r);
}, none);
const eyes = (x: number, y: number) => part(INK, discs([x, -y, .12], [x, y, .12]), none);
const wings = (color: number) => part(color, both((p, s) => {
    p.moveTo(.35, .15 * s);
    p.quadraticCurveTo(-.1, 1.75 * s, -.92, 1.08 * s);
    p.quadraticCurveTo(-1.26, .68 * s, -.12, .1 * s);
    p.closePath();
}), thin);

function hole(team: number, white: boolean, arms: number): MobBody {
    const core = white ? WHITE : 0x241e39, accent = white ? ICE : 0xc4a2ff;
    return body(1.35, rim(team), dot(core, .69), part(accent, p => {
        for (let i = 0; i < arms; i++) {
            const a = TURN * i / arms, c = Math.cos(a), s = Math.sin(a), d = white ? 1 : -1;
            p.moveTo(.53 * c, .53 * s);
            p.quadraticCurveTo(.94 * c - .2 * s * d, .94 * s + .2 * c * d, .93 * c - .96 * s * d, .93 * s + .96 * c * d);
            p.quadraticCurveTo(1.18 * c + .15 * s * d, 1.18 * s - .15 * c * d, .53 * c, .53 * s);
        }
    }, none), dot(core, .52));
}

function egg(team: number, hollow: boolean): MobBody {
    return body(1.2, part(team, oval(0, 1.18, .93)), part(0xffebbb, oval(-.05, .91, .65), thin),
        hollow ? part(INK, star(6, .62, .37), none) : part(0xc98a49, discs([-.43, -.17, .24], [.07, .28, .16], [.36, -.21, .19]), none));
}

function worm(team: number, large: boolean): MobBody {
    return body(1.52, part(team, discs([-1, .18, .46]), thin), part(team, discs([-.44, 0, .61]), thin),
        part(team, discs([.38, 0, .8])), dot(large ? FIRE : INK, .52, .49),
        part(large ? GOLD : WHITE, both((p, s) => shape([[.58, s * .28], [1.39, s * .55], [.97, s * .08]])(p)), thin));
}

function bomb(team: number, large: boolean): MobBody {
    return body(1.4, part(GOLD, large ? star(8, 1.36, .78) : box(-.26, -1.3, .52, .56, .08), thin),
        rim(team), dot(large ? INK : WHITE, .68), plus(large ? GOLD : 0xe09822, .55));
}

const PROGRAM_SHOT_BUILDERS: Partial<Record<ProgramLook, (team: number) => MobBody>> = {
    fireball: t => body(1.44, part(FIRE, shape([[-1.43, 0], [-.6, -.82], [.4, 0], [-.6, .82]]), thin),
        rim(t), dot(FIRE, .68), dot(GOLD, .4, .14)),
    light: t => body(1.48, part(t, shape([[-1.48, 0], [.1, -.79], [1.4, 0], [.1, .79]])), part(WHITE, star(4, .85, .25), none)),
    bubble: t => body(1, rim(t), dot(ICE, .7), part(WHITE, discs([-.29, -.24, .21], [.31, .31, .12]), none)),
    saw: t => body(1.28, part(STEEL, star(9, 1.28, .86), thin), part(t, discs([0, 0, .77]), thin), dot(INK, .3)),
    bolt: t => body(1.18, part(t, (p) => addPolygon(p, 0, 0, 6, 0, 1.18)), dot(INK, .68), part(AMBER, star(5, .75, .29), none)),
    rocket: t => body(1.6, part(AMBER, shape([[-1.59, 0], [-.62, -.42], [-.62, .42]]), thin),
        part(INK, both((p, s) => shape([[-1.11, s], [-.82, .23 * s], [.14, .52 * s]])(p)), thin),
        part(t, shape([[-.9, -.66], [.46, -.66], [1.42, 0], [.46, .66], [-.9, .66]])),
        part(FIRE, shape([[.44, -.59], [1.3, 0], [.44, .59]]), none), part(WHITE, box(.12, -.57, .28, 1.14), none)),
    cross: t => body(1.3, part(t, star(4, 1.3, .72)), plus(GOLD, .86), dot(WHITE, .27)),
    nuke: t => body(1.08, rim(t), dot(GOLD, .73), part(INK, p => {
        for (let i = 0; i < 3; i++) {
            const a = i * TURN / 3;
            p.moveTo(0, 0); p.arc(0, 0, .65, a, a + TURN / 6); p.closePath();
        }
    }, none), dot(GOLD, .26), dot(INK, .15)),
    blackhole: t => hole(t, false, 2),

    teleport: t => body(1.39, part(t, shape([[-1.05, -.9], [.28, -.9], [1.29, 0], [.28, .9], [-1.05, .9], [-.55, 0]])),
        part(WHITE, shape([[-.48, -.65], [.04, -.65], [.76, 0], [.04, .65], [-.48, .65], [.18, 0]]), none)),
    recall: t => body(1.08, rim(t), part(WHITE, shape([[-.72, -.08], [0, -.73], [.72, -.08], [.49, -.08], [.49, .55], [-.49, .55], [-.49, -.08]]), none),
        part(VIOLET, box(-.17, .04, .34, .51), none)),
    swap: t => body(1.24, part(t, box(-1.12, -.87, 2.24, 1.74, .5)), part(WHITE, both((p, s) => shape([
        [-.8 * s, -.46 * s], [.3 * s, -.46 * s], [.3 * s, -.75 * s], [.89 * s, -.32 * s], [.3 * s, .08 * s], [.3 * s, -.18 * s], [-.8 * s, -.18 * s],
    ])(p)), none)),
    hook: t => body(1.45, part(t, shape([[-1.24, -.33], [.02, -.33], [-.51, -1], [.1, -1], [1.37, 0], [.1, 1], [-.51, 1], [.02, .33], [-1.24, .33]])),
        part(STEEL, shape([[1.26, 0], [.06, -.88], [.47, 0], [.06, .88]]), none), dot(INK, .2, -.75)),
    heal: t => body(1, rim(t), dot(0x36b865, .72), plus(WHITE, .57)),
    deadlyheal: t => body(1.29, part(t, star(6, 1.29, .86)), dot(INK, .71), plus(GREEN, .57)),
    beacon: t => body(1.3, part(t, (p) => addPolygon(p, 0, 0, 4, 0, 1.3)), dot(INK, .66),
        part(GOLD, shape([[-.43, -.45], [.43, -.45], [-.43, .45], [.43, .45]]), none)),

    fly: t => body(1.48, wings(0xd6f4fc), part(t, oval(-.2, .91, .62)), part(INK, discs([.63, 0, .47]), thin),
        part(WHITE, discs([.77, -.2, .14], [.77, .2, .14]), none)),
    smallfly: t => body(1.24, part(WHITE, discs([-.39, -.71, .42], [-.39, .71, .42]), thin), part(t, oval(0, .91, .58)), dot(INK, .3, .51)),
    firebug: t => body(1.39, part(INK, both((p, s) => addLine(p, [[-.86, .95 * s], [0, 0], [.78, .99 * s]])), line),
        part(t, oval(-.08, 1.06, .81)), dot(FIRE, .58, -.24), dot(AMBER, .3, -.29), eyes(.64, .2)),
    wasp: t => body(1.53, wings(WHITE), part(INK, shape([[-1.53, 0], [-.78, -.4], [-.78, .4]]), none),
        part(GOLD, oval(-.4, .78, .57), thin), part(INK, box(-.63, -.54, .29, 1.08), none), part(t, discs([.48, 0, .64])), eyes(.72, .23)),
    rockspirit: t => body(1.19, part(t, p => addPolygon(p, 0, 0, 6, 0, 1.19)),
        part(0x766154, p => addPolygon(p, -.07, 0, 5, .35, .79), thin), part(ICE, discs([.23, -.25, .15], [.23, .25, .15]), none)),
    egg: t => egg(t, false),
    hollowegg: t => egg(t, true),
    deer: t => body(1.54, part(0x99613c, both((p, s) => {
        addLine(p, [[0, .4 * s], [-.44, 1.06 * s], [-1.11, .98 * s]]);
        addLine(p, [[-.65, 1.04 * s], [-.77, 1.3 * s]]);
    }), line), part(t, oval(-.05, .96, .75)), part(0xf4ce99, oval(.74, .53, .39), thin), dot(FIRE, .22, 1.11), eyes(.4, .38)),
    duck: t => body(1.4, part(t, oval(-.28, .98, .75)), dot(WHITE, .39, -.49), part(AMBER, box(.74, -.22, .62, .44, .17), thin),
        part(GOLD, discs([.46, 0, .61]), thin), eyes(.63, .24)),
    fish: t => body(1.5, part(AMBER, shape([[-1.27, -.74], [-.37, 0], [-1.27, .74], [-1.08, 0]]), thin),
        part(t, oval(.22, .99, .72)), part(WHITE, box(-.15, -.59, .3, 1.18, .12), none), eyes(.77, .2)),
    worm: t => worm(t, false),
    bigworm: t => worm(t, true),
    ghost: t => body(1.46, part(t, shape([[1.27, 0], [-.89, -1.1], [-.59, 0], [-.89, 1.1]])),
        dot(INK, .43, .04), dot(MINT, .24, .14)),
    grub: t => body(1.28, part(0xf4ce99, discs([-.79, 0, .47]), thin), part(t, discs([-.12, 0, .71])),
        part(0xbd7649, discs([.65, 0, .51]), thin), eyes(.84, .19)),

    holybomb: t => bomb(t, false),
    gigaholybomb: t => bomb(t, true),
    meteor: t => body(1.63, part(FIRE, shape([[-1.6, 0], [-.32, -.94], [.99, 0], [-.32, .94]]), thin),
        part(t, p => addPolygon(p, .12, 0, 7, 0, 1.02)), dot(0x644c43, .67, .14), part(AMBER, discs([-.05, -.23, .23], [.42, .16, .17]), none)),
    whitehole: t => hole(t, true, 2),
    gigablackhole: t => hole(t, false, 3),
    gigawhitehole: t => hole(t, true, 3),
    omegablackhole: t => hole(t, false, 5),
    omegawhitehole: t => hole(t, true, 5),
    cube: t => body(1.35, part(t, box(-.93, -.93, 1.86, 1.86, .09)), part(GOLD, box(-.56, -.56, 1.12, 1.12, .06), thin)),
};

export const PROGRAM_BORDER = .18;
type ProgramSprite = (team: number) => MobBody & { readonly key: string };
const sprites = new Map<ProgramLook, ProgramSprite>();

/** Keep the program and weapon namespaces separate, even for a shared name like rocket. */
export function programShot(look: ProgramLook): ProgramSprite {
    let sprite = sprites.get(look);
    if (!sprite) {
        const teams = new Map<number, ReturnType<ProgramSprite>>();
        sprite = team => {
            let shot = teams.get(team);
            if (!shot) {
                const picture = PROGRAM_SHOT_BUILDERS[look]?.(team) ?? body(1, rim(team), dot(WHITE, .36));
                teams.set(team, shot = { ...picture, key: `program:${look}:${team}` });
            }
            return shot;
        };
        sprites.set(look, sprite);
    }
    return sprite;
}
