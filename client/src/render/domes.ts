import type { Dome } from '../../../shared/src/domes';
import type { ZoneMap } from '../../../shared/src/zoneMap';
import { StyleFlags } from '../protocol/constants';
import type { ClientEntity } from '../protocol/state';

interface Impact { dome: Dome; angle: number; until: number }
const mobShot = /^mob:(shell|missile|mine|stone|drone|cube|minion|venomShot|torpedo):/;

export class DomeRenderer {
    private map?: ZoneMap;
    private near = new Map<number, Impact>();
    private flashes: Impact[] = [];

    public draw(view: { ctx: CanvasRenderingContext2D; scale: number; originX: number; originY: number },
        map: ZoneMap, roots: readonly ClientEntity[], entities: ReadonlyMap<number, ClientEntity>, now: number, closed = false) {
        if (map !== this.map) {
            this.map = map;
            this.near.clear();
            this.flashes.length = 0;
        }
        if (map.domes.length === 0 && this.flashes.length === 0 && this.near.size === 0) return;
        // The client pools deleted entities. Keep only keys and the last authoritative angle.
        for (const [key, hit] of this.near) {
            if (!entities.has(key)) {
                hit.until = now + 200;
                this.flashes.push(hit);
            }
        }
        this.near.clear();
        for (const e of roots) {
            if (!(e.ownerKey && !e.name && !(e.styleFlags & (StyleFlags.isDeployable | StyleFlags.isShield)))
                && (e.name.charCodeAt(0) !== 109 /* 'm' */ || !mobShot.test(e.name))) continue;
            const d = map.domeGrid.at(e.x, e.y, 30);
            if (d && (e.x-d.x)**2 + (e.y-d.y)**2 >= (d.radius-30)**2) {
                this.near.set(e.key, { dome: d, angle: Math.atan2(e.y-d.y,e.x-d.x), until: 0 });
            }
        }
        const { ctx, scale, originX, originY } = view;
        ctx.save();
        ctx.setTransform(scale, 0, 0, scale, originX, originY);
        ctx.fillStyle = '#fff';
        ctx.lineWidth = 6;
        for (const d of map.domes) {
            ctx.beginPath();
            ctx.arc(d.x, d.y, d.radius, 0, 2*Math.PI);
            ctx.globalAlpha = .06;
            ctx.fill();
            ctx.globalAlpha = .55;
            ctx.strokeStyle = closed && d.kind === 'gate' ? '#f14e54' : '#fff';
            ctx.stroke();
        }
        ctx.globalAlpha = 1;
        ctx.strokeStyle = '#fff';
        const half = Math.PI/9;
        for (let i = this.flashes.length-1; i >= 0; i--) {
            const { dome, angle, until } = this.flashes[i];
            if (until <= now) { this.flashes.splice(i, 1); continue; }
            ctx.beginPath();
            ctx.arc(dome.x, dome.y, dome.radius, angle-half, angle+half);
            ctx.stroke();
        }
        ctx.restore();
    }
}
