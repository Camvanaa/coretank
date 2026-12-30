import { EXPEDITION } from "../../../shared/src/catalog/expedition";
import { drawAnthillWarning } from "./anthillWarnings";
import { drawForgeWarning } from "./forgeWarnings";
import { drawForgeHeartWarning } from "./forgeHeart";
import { drawPyramidWarning } from "./pyramidWarnings";
import { drawMobBody, mobBody, type BodyColors, type MobBody } from "./mobBodies";
import { PIT_SHOTS } from "./pitGear";
import { raceLane, type TrackSection } from "../../../shared/src/raceTrack";
import { zoneMap } from "../../../shared/src/zoneMap";

let net: MobBody | undefined;
const curves = new Map<string,TrackSection[]>();

const PI2 = Math.PI * 2;

/** Local world units, facing right. The server sends the final footprint and the fraction of time elapsed. */
export function drawPitWarning(
    ctx: CanvasRenderingContext2D,
    name: string,
    length: number,
    age: number,
    colors: BodyColors,
    now = 0,
    calm = false,
    frozen = false,
    forge = false,
    anthill = false,
    pyramid = false
) {
    if (drawAnthillWarning(ctx, name, length, age, now, calm, anthill)) return;
    if (drawForgeHeartWarning(ctx, name, length, age, now, calm, forge)) return;
    const [, , kind, width, state] = name.split(":"), w = Number(width);

    if (drawForgeWarning(ctx, kind, width, state, length, age, now, calm, forge)) return;
    if (drawPyramidWarning(ctx, name, length, age, now, calm, pyramid)) return;

    // Stormheights-exclusive live / wire / status / residual / drum marks (old zone marks fall through untouched).
    if (kind === "sector" && state === "live") {
        const half = w * Math.PI / 180;
        ctx.save();
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.arc(0, 0, length, -half, half);
        ctx.closePath();
        ctx.fillStyle = "rgba(88, 212, 255, 0.22)";
        ctx.fill();
        ctx.save();
        ctx.clip();
        const step = 120;
        const offset = calm ? 84 : 44 + ((now * 0.24) % step);
        ctx.lineCap = "round";
        ctx.lineJoin = "round";
        for (let r = offset; r < length - 14; r += step) {
            const span = half * 0.72;
            ctx.beginPath();
            ctx.arc(0, 0, r, -span, span);
            ctx.strokeStyle = "rgba(32, 108, 142, 0.65)";
            ctx.lineWidth = 8;
            ctx.stroke();
            ctx.strokeStyle = "#b5f3ff";
            ctx.lineWidth = 3.5;
            ctx.stroke();
            // Forward wind chevron on the center line
            const tip = Math.min(length - 8, r + 14);
            ctx.beginPath();
            ctx.moveTo(tip - 16, -13);
            ctx.lineTo(tip, 0);
            ctx.lineTo(tip - 16, 13);
            ctx.strokeStyle = "#206c8e";
            ctx.lineWidth = 7;
            ctx.stroke();
            ctx.strokeStyle = "#ffffff";
            ctx.lineWidth = 3;
            ctx.stroke();
        }
        ctx.restore();
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.arc(0, 0, length, -half, half);
        ctx.closePath();
        ctx.strokeStyle = "#236c8e";
        ctx.lineWidth = 5;
        ctx.stroke();
        ctx.strokeStyle = "#8ce8ff";
        ctx.lineWidth = 2;
        ctx.stroke();
        ctx.restore();
        return;
    }

    if (kind === "lane" && state === "live") {
        const half = w / 2;
        const inset = Math.min(3.5, half * 0.28);
        ctx.save();
        ctx.fillStyle = "#754108";
        ctx.fillRect(0, -half, length, w);
        ctx.fillStyle = "#ffd23b";
        ctx.fillRect(0, -half + inset, length, Math.max(2, w - inset * 2));
        // Flat jagged white-gold core strictly inside the exact hitbox width
        const steps = Math.max(2, Math.round(length / 54));
        const seed = calm ? 1 : 1 + Math.floor(now / 95);
        const amp = Math.max(2, half * 0.44);
        ctx.beginPath();
        ctx.moveTo(0, 0);
        for (let i = 1; i < steps; i++) {
            const x = (length * i) / steps;
            const n = Math.sin(seed * 41.3 + i * 17.7) * 43758.5453;
            const y = (i % 2 ? 1 : -1) * amp * (0.45 + 0.55 * (n - Math.floor(n)));
            ctx.lineTo(x, y);
        }
        ctx.lineTo(length, 0);
        ctx.lineCap = "round";
        ctx.lineJoin = "round";
        ctx.strokeStyle = "#fff8cc";
        ctx.lineWidth = Math.max(3, Math.min(9, w * 0.22));
        ctx.stroke();
        ctx.restore();
        return;
    }

    if (kind === "lane" && state === "wire") {
        const half = w / 2;
        ctx.save();
        ctx.fillStyle = "rgba(241, 78, 84, 0.26)";
        ctx.fillRect(0, -half, length * Math.max(0, Math.min(1, age)), w);
        ctx.strokeStyle = "#f14e54";
        ctx.lineWidth = 3;
        ctx.setLineDash([16, 10]);
        ctx.strokeRect(0, -half, length, w);
        // Center conductor guide line + end caps strictly inside the lane width
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.lineTo(length, 0);
        ctx.strokeStyle = "rgba(255, 224, 224, 0.85)";
        ctx.lineWidth = 2.5;
        ctx.setLineDash([10, 10]);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.strokeStyle = "#f14e54";
        ctx.lineWidth = 3.5;
        ctx.beginPath();
        ctx.moveTo(0, -half);
        ctx.lineTo(0, half);
        ctx.moveTo(length, -half);
        ctx.lineTo(length, half);
        ctx.stroke();
        ctx.restore();
        return;
    }

    if (kind === "circle" && width === "pulse") {
        ctx.save();
        if (state === "live") {
            ctx.beginPath();
            ctx.arc(0, 0, length, 0, PI2);
            ctx.fillStyle = "rgba(44, 56, 74, 0.25)";
            ctx.fill();
            ctx.strokeStyle = "#2b3748";
            ctx.lineWidth = 5;
            ctx.stroke();
            ctx.strokeStyle = "#b8c7d9";
            ctx.lineWidth = 2;
            ctx.stroke();
            // Subtle inner signal-disruption ring & cardinal ticks (non-intrusive, calm)
            ctx.beginPath();
            ctx.arc(0, 0, length * 0.56, 0, PI2);
            ctx.strokeStyle = "rgba(184, 200, 218, 0.32)";
            ctx.lineWidth = 2.5;
            ctx.setLineDash([18, 22]);
            ctx.stroke();
            ctx.setLineDash([]);
            ctx.beginPath();
            for (let i = 0; i < 4; i++) {
                const a = (i * Math.PI) / 2;
                ctx.moveTo((length - 20) * Math.cos(a), (length - 20) * Math.sin(a));
                ctx.lineTo((length - 4) * Math.cos(a), (length - 4) * Math.sin(a));
            }
            ctx.strokeStyle = "rgba(205, 219, 235, 0.72)";
            ctx.lineWidth = 3.5;
            ctx.stroke();
        } else {
            ctx.beginPath();
            ctx.arc(0, 0, length * Math.max(0, Math.min(1, age)), 0, PI2);
            ctx.fillStyle = "rgba(155, 167, 186, 0.24)";
            ctx.fill();
            ctx.beginPath();
            ctx.arc(0, 0, length, 0, PI2);
            ctx.strokeStyle = "#344152";
            ctx.lineWidth = 5;
            ctx.setLineDash([18, 12]);
            ctx.stroke();
            ctx.strokeStyle = "#cfdbe8";
            ctx.lineWidth = 2.5;
            ctx.stroke();
            ctx.setLineDash([]);
        }
        ctx.restore();
        return;
    }

    if (kind === "circle" && width === "field" && state === "live") {
        // Lingering residual electric field (Capacitor Epic Mark with age 0..1; Herald RailRush Patch with age 0)
        ctx.save();
        ctx.beginPath();
        ctx.arc(0, 0, length, 0, PI2);
        ctx.fillStyle = "rgba(232, 134, 42, 0.25)";
        ctx.fill();
        ctx.strokeStyle = "#8f480c";
        ctx.lineWidth = 5.5;
        ctx.setLineDash([16, 10]);
        ctx.stroke();
        ctx.strokeStyle = "#ffc947";
        ctx.lineWidth = 2.5;
        ctx.stroke();
        ctx.setLineDash([]);
        // Internal flat static-crackle zigzags (scaled cleanly for both r=85 and r=360)
        const rings = length > 180 ? 2 : 1;
        const step = calm ? 0 : Math.floor(now / 160);
        ctx.lineCap = "round";
        ctx.lineJoin = "round";
        for (let ring = 0; ring < rings; ring++) {
            const rr = length * (ring ? 0.72 : 0.42);
            const spokes = ring ? 6 : 4;
            for (let i = 0; i < spokes; i++) {
                const base = (i * PI2) / spokes + ring * 0.5 + (step % 2) * 0.14;
                const a0 = base - 0.24, a1 = base - 0.08, a2 = base + 0.08, a3 = base + 0.24;
                const jog = Math.max(5, length * 0.055);
                ctx.beginPath();
                ctx.moveTo(rr * Math.cos(a0), rr * Math.sin(a0));
                ctx.lineTo((rr + jog) * Math.cos(a1), (rr + jog) * Math.sin(a1));
                ctx.lineTo((rr - jog) * Math.cos(a2), (rr - jog) * Math.sin(a2));
                ctx.lineTo(rr * Math.cos(a3), rr * Math.sin(a3));
                ctx.strokeStyle = "#9c4e0e";
                ctx.lineWidth = Math.max(4, length * 0.025);
                ctx.stroke();
                ctx.strokeStyle = "#ffe67a";
                ctx.lineWidth = Math.max(2, length * 0.012);
                ctx.stroke();
            }
        }
        // Subtle remaining-duration arc when driven by Mark (age in (0, 1))
        if (age > 0.01 && age < 0.99) {
            ctx.beginPath();
            ctx.arc(0, 0, Math.max(4, length - 6), -Math.PI / 2, -Math.PI / 2 + (1 - age) * PI2);
            ctx.strokeStyle = "rgba(255, 232, 128, 0.78)";
            ctx.lineWidth = 3;
            ctx.stroke();
        }
        ctx.restore();
        return;
    }

    if (kind === "band" && state === "live") {
        const inner = (length * w) / 100;
        const mid = (inner + length) * 0.5;
        const amp = Math.max(4, (length - inner) * 0.3);
        ctx.save();
        ctx.beginPath();
        ctx.arc(0, 0, length, 0, PI2);
        if (inner > 0) {
            ctx.moveTo(inner, 0);
            ctx.arc(0, 0, inner, 0, PI2, true);
        }
        ctx.fillStyle = "rgba(255, 148, 36, 0.40)";
        ctx.fill("evenodd");
        // Flat sawtooth electric ring strictly inside [inner, length]
        const teeth = Math.max(24, Math.round(mid / 18));
        const shift = calm ? 0 : (Math.floor(now / 140) % 2) * (Math.PI / teeth);
        ctx.beginPath();
        for (let i = 0; i <= teeth; i++) {
            const a = shift + (i * PI2) / teeth;
            const r = mid + (i % 2 ? amp : -amp);
            if (i) ctx.lineTo(r * Math.cos(a), r * Math.sin(a));
            else ctx.moveTo(r * Math.cos(a), r * Math.sin(a));
        }
        ctx.closePath();
        ctx.strokeStyle = "#8a4208";
        ctx.lineWidth = 5;
        ctx.stroke();
        ctx.strokeStyle = "#ffe055";
        ctx.lineWidth = 2.2;
        ctx.stroke();
        // Exact inner & outer damage boundaries
        ctx.beginPath();
        ctx.arc(0, 0, length, 0, PI2);
        if (inner > 0) {
            ctx.moveTo(inner, 0);
            ctx.arc(0, 0, inner, 0, PI2, true);
        }
        ctx.strokeStyle = "#8a4208";
        ctx.lineWidth = 4;
        ctx.stroke();
        ctx.strokeStyle = "#ffbd38";
        ctx.lineWidth = 1.8;
        ctx.stroke();
        ctx.restore();
        return;
    }

    if (kind === "wave" && width === "drum") {
        const half = EXPEDITION.mobMoves.thunderdrum.opening * Math.PI / 360;
        ctx.save();
        ctx.lineCap = "butt";
        if (state === "warn") {
            const cur = length * Math.max(0, Math.min(1, age));
            if (cur > 2) {
                ctx.beginPath();
                ctx.arc(0, 0, cur, half, PI2 - half);
                ctx.strokeStyle = "rgba(241, 78, 84, 0.32)";
                ctx.lineWidth = 4;
                ctx.stroke();
            }
            // Exact final danger ring outside the 60° opening
            ctx.beginPath();
            ctx.arc(0, 0, length, half, PI2 - half);
            ctx.strokeStyle = "#8a1e22";
            ctx.lineWidth = 9;
            ctx.stroke();
            ctx.strokeStyle = "#f14e54";
            ctx.lineWidth = 5;
            ctx.stroke();
            // High-contrast 60° safe exit arc + boundary pillar ticks (readable even on copperfield green)
            ctx.beginPath();
            ctx.arc(0, 0, length, -half, half);
            ctx.strokeStyle = "#174a1c";
            ctx.lineWidth = 14;
            ctx.stroke();
            ctx.strokeStyle = "#67eb58";
            ctx.lineWidth = 8.5;
            ctx.stroke();
            ctx.strokeStyle = "#eaffdf";
            ctx.lineWidth = 2.5;
            ctx.stroke();
            ctx.beginPath();
            for (const a of [-half, half]) {
                ctx.moveTo((length - 14) * Math.cos(a), (length - 14) * Math.sin(a));
                ctx.lineTo((length + 14) * Math.cos(a), (length + 14) * Math.sin(a));
            }
            ctx.strokeStyle = "#174a1c";
            ctx.lineWidth = 8;
            ctx.stroke();
            ctx.strokeStyle = "#67eb58";
            ctx.lineWidth = 4;
            ctx.stroke();
        } else {
            const cur = length * Math.max(0, Math.min(1, age));
            if (cur > 1) {
                ctx.beginPath();
                ctx.arc(0, 0, cur, half, PI2 - half);
                ctx.strokeStyle = "#753f0a";
                ctx.lineWidth = 16;
                ctx.stroke();
                ctx.strokeStyle = "#ffbe38";
                ctx.lineWidth = 10.5;
                ctx.stroke();
                ctx.strokeStyle = "#fff5b8";
                ctx.lineWidth = 3.8;
                ctx.stroke();
                // Crisp safe-gap edge markers on the live expanding ring
                ctx.beginPath();
                for (const a of [-half, half]) {
                    ctx.moveTo(Math.max(0, cur - 10) * Math.cos(a), Math.max(0, cur - 10) * Math.sin(a));
                    ctx.lineTo((cur + 10) * Math.cos(a), (cur + 10) * Math.sin(a));
                }
                ctx.strokeStyle = "#174a1c";
                ctx.lineWidth = 6.5;
                ctx.stroke();
                ctx.strokeStyle = "#67eb58";
                ctx.lineWidth = 3;
                ctx.stroke();
            }
        }
        ctx.restore();
        return;
    }

    ctx.strokeStyle = ctx.fillStyle = "#f14e54";
    ctx.lineWidth = 3;
    ctx.beginPath();
    if (kind === "blade") {
        const body = mobBody("harvester"), r = length / 1.12;
        ctx.scale(r,r);
        ctx.translate(-.7,0);
        drawMobBody(ctx, { ...body, parts: body.parts.slice(-2) }, Math.max(7.5 / r, 0.135), colors);
    } else if (kind === "shadow") {
        const step = EXPEDITION.wraith.speed;
        ctx.globalAlpha = .85;
        ctx.fillRect(Math.max(0,length*age-step),-w/2,Math.min(step,length),w);
    } else if (kind === "bash" || kind === "sector") {
        const half = kind === "sector" ? w * Math.PI / 180 : EXPEDITION.superSkills.shieldBearer.half;
        ctx.moveTo(0,0);
        ctx.arc(0,0,length,-half,half);
        ctx.closePath();
        ctx.globalAlpha = .85;
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(0,0);
        ctx.arc(0,0,length*age,-half,half);
        ctx.globalAlpha = .28;
        ctx.fill();
    } else if (kind === "curve") {
        const parts = name.split(":");
        const x = w, y = Number(parts[4]), cw = Number(parts[5]) || EXPEDITION.superSkills.chariot.width;
        if (!Number.isFinite(x + y)) return;
        let path = curves.get(name);
        if (!path) {
            path = raceLane(zoneMap("colosseum"), { x, y }, cw);
            if (curves.size >= 32) curves.clear();
            curves.set(name, path);
        }
        if (!path.length) return;
        const strip = (points: TrackSection[],last: number) => {
            ctx.beginPath();
            ctx.moveTo(points[0].inner.x-x,points[0].inner.y-y);
            for (let i=1;i<=last;i++) ctx.lineTo(points[i].inner.x-x,points[i].inner.y-y);
            for (let i=last;i>=0;i--) ctx.lineTo(points[i].outer.x-x,points[i].outer.y-y);
            ctx.closePath();
        };
        strip(path,path.length-1);
        ctx.globalAlpha = .85;
        ctx.stroke();
        strip(path,Math.round((path.length-1)*Math.min(1,Math.max(0,age))));
        ctx.globalAlpha = .28;
        ctx.fill();
    } else if (kind === "band") {
        const inner = length*w/100;
        const band = (outer: number) => {
            ctx.beginPath();
            ctx.arc(0,0,outer,0,2*Math.PI);
            if (inner) {
                ctx.moveTo(inner,0);
                ctx.arc(0,0,inner,0,2*Math.PI,true);
            }
        };
        band(length);
        ctx.globalAlpha = .85;
        ctx.stroke();
        band(inner+(length-inner)*age);
        ctx.globalAlpha = .28;
        ctx.fill("evenodd");
    } else if (kind === "wave" && (width === "track" || width === "course")) {
        const ice = EXPEDITION.superSkills.iceskiff;
        const trackW = Number(state) || ice.width;
        const halfW = trackW * 0.5;
        const innerR = Math.max(2, length - halfW);
        const outerR = length + halfW;
        const arcRad = (ice.arc * Math.PI) / 180;
        ctx.save();
        ctx.lineCap = "butt";
        ctx.lineJoin = "miter";
        if (width === "course") {
            // Exact 270° red warning course band `[r - halfW, r + halfW]`
            ctx.beginPath();
            ctx.arc(0, 0, length, 0, arcRad);
            ctx.strokeStyle = "rgba(241, 78, 84, 0.24)";
            ctx.lineWidth = trackW;
            ctx.stroke();

            // Crisp dashed outer & inner danger edges strictly on the exact hitbox bounds
            ctx.setLineDash([20, 12]);
            for (const r of [innerR + 2, outerR - 2]) {
                ctx.beginPath();
                ctx.arc(0, 0, r, 0, arcRad);
                ctx.strokeStyle = "#8a1e22";
                ctx.lineWidth = 6;
                ctx.stroke();
                ctx.strokeStyle = "#f14e54";
                ctx.lineWidth = 3;
                ctx.stroke();
            }
            ctx.setLineDash([]);

            // Radial start/end boundary caps at 0 and 270°
            ctx.beginPath();
            for (const a of [0, arcRad]) {
                ctx.moveTo(innerR * Math.cos(a), innerR * Math.sin(a));
                ctx.lineTo(outerR * Math.cos(a), outerR * Math.sin(a));
            }
            ctx.strokeStyle = "#8a1e22";
            ctx.lineWidth = 6.5;
            ctx.stroke();
            ctx.strokeStyle = "#f14e54";
            ctx.lineWidth = 3.2;
            ctx.stroke();

            // Clockwise direction chevrons inside the course band
            ctx.lineCap = "round";
            ctx.lineJoin = "round";
            const count = 6;
            const shift = calm ? 0.5 : (now * 0.0005) % 1;
            for (let i = 0; i < count; i++) {
                const a = ((i + shift) / count) * arcRad;
                const tx = -Math.sin(a), ty = Math.cos(a);
                const rx = Math.cos(a), ry = Math.sin(a);
                const cx = length * rx, cy = length * ry;
                ctx.beginPath();
                ctx.moveTo(cx - tx * 16 - rx * 16, cy - ty * 16 - ry * 16);
                ctx.lineTo(cx + tx * 12, cy + ty * 12);
                ctx.lineTo(cx - tx * 16 + rx * 16, cy - ty * 16 + ry * 16);
                ctx.strokeStyle = "rgba(138, 30, 34, 0.72)";
                ctx.lineWidth = 7;
                ctx.stroke();
                ctx.strokeStyle = "rgba(255, 214, 214, 0.85)";
                ctx.lineWidth = 3;
                ctx.stroke();
            }

            // High-contrast 90° safe-exit opening marker on `[270°, 360°]`
            ctx.lineCap = "butt";
            ctx.beginPath();
            ctx.arc(0, 0, length, arcRad, PI2);
            ctx.strokeStyle = "#174a1c";
            ctx.lineWidth = 14;
            ctx.stroke();
            ctx.strokeStyle = "#67eb58";
            ctx.lineWidth = 8.5;
            ctx.stroke();
            ctx.strokeStyle = "#eaffdf";
            ctx.lineWidth = 2.5;
            ctx.stroke();
        } else {
            // Live carved ice track from 0 to `span` radians (`age` carries laid radians)
            const span = Math.max(0, Math.min(PI2, age));
            if (span > 0.002) {
                ctx.beginPath();
                ctx.arc(0, 0, length, 0, span);
                ctx.strokeStyle = "rgba(77, 184, 232, 0.78)";
                ctx.lineWidth = trackW;
                ctx.stroke();

                // Twin crisp white skate-blade grooves along the carved ice band
                for (const off of [-halfW * 0.44, halfW * 0.44]) {
                    ctx.beginPath();
                    ctx.arc(0, 0, length + off, 0, span);
                    ctx.strokeStyle = "#eefbff";
                    ctx.lineWidth = 3.5;
                    ctx.stroke();
                }

                // Crystalline fracture chevrons spaced evenly along the laid arc
                const marks = Math.max(1, Math.floor(span / 0.24));
                ctx.beginPath();
                for (let i = 1; i <= marks; i++) {
                    const a = (span * i) / (marks + 1);
                    const s = i % 2 ? 1 : -1;
                    const a0 = a - 0.045, a1 = a + 0.03;
                    ctx.moveTo((length - halfW * 0.7 * s) * Math.cos(a0), (length - halfW * 0.7 * s) * Math.sin(a0));
                    ctx.lineTo(length * Math.cos(a1), length * Math.sin(a1));
                    ctx.lineTo((length + halfW * 0.66 * s) * Math.cos(a0), (length + halfW * 0.66 * s) * Math.sin(a0));
                }
                ctx.strokeStyle = "#1d5880";
                ctx.lineWidth = 3;
                ctx.stroke();

                // Dark glacier-navy exact inner, outer, and end borders (readable on pale packice)
                ctx.beginPath();
                ctx.arc(0, 0, innerR + 2.5, 0, span);
                ctx.strokeStyle = "#184a6e";
                ctx.lineWidth = 5;
                ctx.stroke();
                ctx.beginPath();
                ctx.arc(0, 0, outerR - 2.5, 0, span);
                ctx.stroke();
                ctx.beginPath();
                for (const a of [0, span]) {
                    ctx.moveTo(innerR * Math.cos(a), innerR * Math.sin(a));
                    ctx.lineTo(outerR * Math.cos(a), outerR * Math.sin(a));
                }
                ctx.lineWidth = 5.5;
                ctx.stroke();
            }
        }
        ctx.restore();
        return;
    } else if (kind === "wave" && width === "full") {
        // Foghorn expanding (`full`) & Epic returning (`full:in`) cold arctic fog wave ring
        const returning = state === "in";
        const frac = Math.max(0, Math.min(1, returning ? 1 - age : age));
        const cur = length * frac;
        ctx.save();
        // Dashed outer reach reference when returning so players see where it came from
        if (returning) {
            ctx.beginPath();
            ctx.arc(0, 0, length, 0, PI2);
            ctx.strokeStyle = "rgba(25, 73, 107, 0.45)";
            ctx.lineWidth = 3.5;
            ctx.setLineDash([16, 14]);
            ctx.stroke();
            ctx.setLineDash([]);
        }
        if (cur > 2) {
            // Trailing cold-mist band on the trailing side of the wave front
            const skirtW = Math.min(28, cur * 0.45);
            const skirtR = returning ? Math.min(length, cur + skirtW * 0.5) : Math.max(1, cur - skirtW * 0.5);
            ctx.beginPath();
            ctx.arc(0, 0, skirtR, 0, PI2);
            ctx.strokeStyle = "rgba(86, 198, 245, 0.28)";
            ctx.lineWidth = skirtW;
            ctx.stroke();

            // Crisp three-tone flat cold wave front on exact `r = cur`
            ctx.beginPath();
            ctx.arc(0, 0, cur, 0, PI2);
            ctx.strokeStyle = "#184769";
            ctx.lineWidth = 17;
            ctx.stroke();
            ctx.strokeStyle = "#5bc6f2";
            ctx.lineWidth = 11;
            ctx.stroke();
            ctx.strokeStyle = "#eefbff";
            ctx.lineWidth = 4;
            ctx.stroke();

            // Directional chevrons around the wave pointing outward (`full`) or inward (`full:in`)
            const dir = returning ? -1 : 1;
            const chevBase = cur + dir * 2;
            const chevSpin = calm ? 0 : (now * 0.0004) * dir;
            ctx.lineCap = "round";
            ctx.lineJoin = "round";
            for (let i = 0; i < 8; i++) {
                const a = chevSpin + (i * PI2) / 8;
                const c = Math.cos(a), s = Math.sin(a), nx = -s, ny = c;
                const tipR = Math.max(2, chevBase + dir * 13);
                const backR = Math.max(1, chevBase - dir * 7);
                ctx.beginPath();
                ctx.moveTo(backR * c - nx * 11, backR * s - ny * 11);
                ctx.lineTo(tipR * c, tipR * s);
                ctx.lineTo(backR * c + nx * 11, backR * s + ny * 11);
                ctx.strokeStyle = "#184769";
                ctx.lineWidth = 7;
                ctx.stroke();
                ctx.strokeStyle = "#eefbff";
                ctx.lineWidth = 3;
                ctx.stroke();
            }
        }
        ctx.restore();
        return;
    } else if (kind === "wave" && (width === "in" || (frozen && (width === "warn" || !width)))) {
        // Super Foghorn Long Blast (`wave:warn`, `wave`, `wave:in`) in Frozen Sea: two opposite 50° gaps at 0 and π.
        const half = EXPEDITION.superSkills.waveGap / 2;
        const preview = width === "warn";
        const returning = width === "in" || state === "in";
        const frac = Math.max(0, Math.min(1, returning ? 1 - age : age));
        ctx.save();
        ctx.lineCap = "butt";
        if (preview) {
            const cur = length * Math.max(0, Math.min(1, age));
            for (const a of [0, Math.PI]) {
                if (cur > 2) {
                    ctx.beginPath();
                    ctx.arc(0, 0, cur, a + half, a + Math.PI - half);
                    ctx.strokeStyle = "rgba(241, 78, 84, 0.34)";
                    ctx.lineWidth = 5;
                    ctx.stroke();
                }
                // Exact final danger fog-wall arcs outside the two 50° gaps
                ctx.beginPath();
                ctx.arc(0, 0, length, a + half, a + Math.PI - half);
                ctx.strokeStyle = "#8a1e22";
                ctx.lineWidth = 10;
                ctx.stroke();
                ctx.strokeStyle = "#f14e54";
                ctx.lineWidth = 5.5;
                ctx.stroke();
                // High-contrast 50° safe-exit arcs + pillar edge ticks
                ctx.beginPath();
                ctx.arc(0, 0, length, a - half, a + half);
                ctx.strokeStyle = "#174a1c";
                ctx.lineWidth = 15;
                ctx.stroke();
                ctx.strokeStyle = "#67eb58";
                ctx.lineWidth = 9;
                ctx.stroke();
                ctx.strokeStyle = "#eaffdf";
                ctx.lineWidth = 2.5;
                ctx.stroke();
                ctx.beginPath();
                for (const edge of [a - half, a + half]) {
                    ctx.moveTo((length - 15) * Math.cos(edge), (length - 15) * Math.sin(edge));
                    ctx.lineTo((length + 15) * Math.cos(edge), (length + 15) * Math.sin(edge));
                }
                ctx.strokeStyle = "#174a1c";
                ctx.lineWidth = 8;
                ctx.stroke();
                ctx.strokeStyle = "#67eb58";
                ctx.lineWidth = 4;
                ctx.stroke();
            }
        } else {
            const cur = length * frac;
            if (cur > 2) {
                const dir = returning ? -1 : 1;
                const skirtW = Math.min(28, cur * 0.45);
                const skirtR = returning ? Math.min(length, cur + skirtW * 0.5) : Math.max(1, cur - skirtW * 0.5);
                for (const a of [0, Math.PI]) {
                    // Trailing cold-mist skirt
                    ctx.beginPath();
                    ctx.arc(0, 0, skirtR, a + half, a + Math.PI - half);
                    ctx.strokeStyle = "rgba(86, 198, 245, 0.28)";
                    ctx.lineWidth = skirtW;
                    ctx.stroke();
                    // Live cold fog-wall arc on exact `r = cur`
                    ctx.beginPath();
                    ctx.arc(0, 0, cur, a + half, a + Math.PI - half);
                    ctx.strokeStyle = "#184769";
                    ctx.lineWidth = 18;
                    ctx.stroke();
                    ctx.strokeStyle = "#5bc6f2";
                    ctx.lineWidth = 11.5;
                    ctx.stroke();
                    ctx.strokeStyle = "#eefbff";
                    ctx.lineWidth = 4;
                    ctx.stroke();
                    // Subtle dashed safe-gap window guide + crisp green gap edge posts
                    ctx.beginPath();
                    ctx.arc(0, 0, cur, a - half, a + half);
                    ctx.strokeStyle = "rgba(103, 235, 88, 0.55)";
                    ctx.lineWidth = 4;
                    ctx.setLineDash([14, 12]);
                    ctx.stroke();
                    ctx.setLineDash([]);
                    ctx.beginPath();
                    for (const edge of [a - half, a + half]) {
                        ctx.moveTo(Math.max(0, cur - 13) * Math.cos(edge), Math.max(0, cur - 13) * Math.sin(edge));
                        ctx.lineTo((cur + 13) * Math.cos(edge), (cur + 13) * Math.sin(edge));
                    }
                    ctx.strokeStyle = "#174a1c";
                    ctx.lineWidth = 7.5;
                    ctx.stroke();
                    ctx.strokeStyle = "#67eb58";
                    ctx.lineWidth = 3.5;
                    ctx.stroke();
                    // Outward / inward direction chevrons along each solid fog wall
                    ctx.lineCap = "round";
                    ctx.lineJoin = "round";
                    for (const off of [-0.55, 0, 0.55]) {
                        const ca = a + Math.PI / 2 + off;
                        const c = Math.cos(ca), s = Math.sin(ca), nx = -s, ny = c;
                        const tipR = Math.max(2, cur + dir * 14);
                        const backR = Math.max(1, cur - dir * 7);
                        ctx.beginPath();
                        ctx.moveTo(backR * c - nx * 11, backR * s - ny * 11);
                        ctx.lineTo(tipR * c, tipR * s);
                        ctx.lineTo(backR * c + nx * 11, backR * s + ny * 11);
                        ctx.strokeStyle = "#184769";
                        ctx.lineWidth = 7;
                        ctx.stroke();
                        ctx.strokeStyle = "#eefbff";
                        ctx.lineWidth = 3;
                        ctx.stroke();
                    }
                    ctx.lineCap = "butt";
                }
            }
        }
        ctx.restore();
        return;
    } else if (kind === "wave") {
        const half = w > 0 ? w * Math.PI / 360 : EXPEDITION.superSkills.waveGap / 2, preview = width === "warn" || state === "warn";
        if (state === "in") age = 1 - age;
        ctx.save();
        ctx.lineCap = "round";
        if (preview) {
            const clampedAge = Math.max(0.06, Math.min(1, age));
            const progR = Math.max(18, length * clampedAge);
            for (const a of [0, Math.PI]) {
                // 1. Approaching inner wave front at `length * age` so two-stage Guardian waves separate into two concentric rings
                ctx.beginPath();
                ctx.arc(0, 0, progR, a + half, a + Math.PI - half);
                ctx.strokeStyle = "rgba(24, 32, 38, 0.58)";
                ctx.lineWidth = 8.5;
                ctx.stroke();
                ctx.strokeStyle = "rgba(255, 102, 92, 0.78)";
                ctx.lineWidth = 4.5;
                ctx.stroke();

                // 2. High-contrast outer reach boundary
                ctx.beginPath();
                ctx.arc(0, 0, length, a + half, a + Math.PI - half);
                ctx.strokeStyle = "rgba(24, 32, 38, 0.72)";
                ctx.lineWidth = 8;
                ctx.stroke();
                ctx.strokeStyle = "#ff4d54";
                ctx.lineWidth = 4;
                ctx.stroke();

                // 3. Outlined safe-gap arc + radial gate ticks + outward directional chevron on the approaching ring
                ctx.beginPath();
                ctx.arc(0, 0, length, a - half, a + half);
                ctx.strokeStyle = "#182026";
                ctx.lineWidth = 13;
                ctx.stroke();
                ctx.strokeStyle = "#9eff7a";
                ctx.lineWidth = 7.5;
                ctx.stroke();

                for (const edge of [a - half, a + half]) {
                    const c = Math.cos(edge), s = Math.sin(edge);
                    ctx.beginPath();
                    ctx.moveTo((length - 20) * c, (length - 20) * s);
                    ctx.lineTo((length + 14) * c, (length + 14) * s);
                    ctx.strokeStyle = "#182026";
                    ctx.lineWidth = 7.5;
                    ctx.stroke();
                    ctx.strokeStyle = "#ffffff";
                    ctx.lineWidth = 3.5;
                    ctx.stroke();
                }

                if (progR > 64) {
                    const mc = Math.cos(a), ms = Math.sin(a);
                    const px = -ms, py = mc;
                    const tipR = Math.min(length - 8, progR + 14);
                    const baseR = tipR - 18;
                    ctx.beginPath();
                    ctx.moveTo(baseR * mc - 13 * px, baseR * ms - 13 * py);
                    ctx.lineTo(tipR * mc, tipR * ms);
                    ctx.lineTo(baseR * mc + 13 * px, baseR * ms + 13 * py);
                    ctx.strokeStyle = "#182026";
                    ctx.lineWidth = 7.5;
                    ctx.stroke();
                    ctx.strokeStyle = "#b8ff8c";
                    ctx.lineWidth = 3.8;
                    ctx.stroke();
                }
            }
        } else {
            const liveR = Math.max(0, length * age);
            for (const a of [0, Math.PI]) {
                ctx.beginPath();
                ctx.arc(0, 0, liveR, a + half, a + Math.PI - half);
                ctx.strokeStyle = "rgba(24, 32, 38, 0.78)";
                ctx.lineWidth = 14;
                ctx.stroke();
                ctx.strokeStyle = "#f14e54";
                ctx.lineWidth = 8.5;
                ctx.stroke();
                ctx.strokeStyle = "#ffd6d8";
                ctx.lineWidth = 2.6;
                ctx.stroke();
            }
        }
        ctx.restore();
    } else if (kind === "net") {
        const { lasts, spread } = EXPEDITION.retiarius;
        const r = length * (.4 + .6 * Math.min(1, age * lasts / spread));
        ctx.scale(r,r);
        ctx.globalAlpha = .8;
        drawMobBody(ctx, net ??= PIT_SHOTS.net(), 5/r, colors);
    } else if (kind === "follow" || kind === "aim") {
        ctx.lineWidth = kind === "aim" ? 5 : 2;
        ctx.globalAlpha = kind === "aim" ? .85 : .45;
        ctx.moveTo(0,0);
        ctx.lineTo(length,0);
        ctx.stroke();
    } else if (kind === "beat" || kind === "ring" || kind === "call") {
        ctx.globalAlpha = kind === "beat" ? .5 : .55;
        if (kind === "beat") ctx.strokeStyle = "#d19a3f";
        ctx.arc(0,0,kind === "beat" ? length*age : length,0,2*Math.PI);
        ctx.stroke();
    } else if (kind === "spear") {
        ctx.fillStyle = "#ffffff";
        ctx.globalAlpha = .35;
        ctx.fillRect(0,-w/2,length,w);
        const tip = length*(1-age);
        ctx.globalAlpha = 1;
        ctx.fillStyle = "#d3d8de";
        ctx.strokeStyle = "#80878f";
        ctx.moveTo(tip,0);
        ctx.lineTo(tip-w,-w*.36);
        ctx.lineTo(tip-w,w*.36);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
    } else {
        // An afterimage of a Wraith
        if (width === "echo") ctx.strokeStyle = ctx.fillStyle = "#a06bff";
        if (kind === "circle") ctx.arc(0,0,length,0,2*Math.PI);
        else if (kind === "dash") ctx.roundRect(-w/2,-w/2,length+w,w,w/2);
        else if (kind === "lane") ctx.rect(0,-w/2,length,w);
        else return;
        ctx.globalAlpha = .85;
        ctx.stroke();
        ctx.globalAlpha = .28;
        if (kind === "circle") {
            ctx.beginPath();
            ctx.arc(0,0,length*age,0,2*Math.PI);
            ctx.fill();
        } else {
            ctx.clip();
            const cap = kind === "dash" ? w/2 : 0;
            ctx.fillRect(-cap,-w/2,(length+2*cap)*age,w);
        }
    }
}
