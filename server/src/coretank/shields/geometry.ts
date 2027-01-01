/**
 * Narrow-phase swept-segment geometry tests for CoreTank directional shields:
 * - Rotated OBB plates (Shell Physical Shields)
 * - Circular frontal arcs (future Typhon Energy Shield & Ammit Absorber Shield)
 *
 * Testing the swept segment `(prev -> cur)` against the shield prevents high-speed
 * bullets and lasers (30-55 u/tick) from tunneling through thin plates or arcs.
 */

export function shortestAngleDiffRad(from: number, to: number): number {
    let diff = (to - from) % (Math.PI * 2);
    if (diff > Math.PI) diff -= Math.PI * 2;
    else if (diff < -Math.PI) diff += Math.PI * 2;
    return diff;
}

/** First contact on the last movement segment, with the normal pointing out of the shield. */
export interface RoundImpact {
    time: number;
    nx: number;
    ny: number;
    depth: number;
}

// Same tolerance as position separation. Rounding a contact back onto its face is not a second hit.
const CONTACT_EPSILON = 1e-7;

/** Entry into a circle from (x,y) along (dx,dy). A separating tangent isn't a new hit. */
export function circleEntry(x: number, y: number, dx: number, dy: number, r: number): number {
    const gap = x*x + y*y - r*r;
    if (gap < -2*r*CONTACT_EPSILON) return 0;
    const dot = x*dx + y*dy;
    if (dot >= 0) return Infinity;
    if (gap <= 0) return 0;
    const disc = dot*dot - (dx*dx + dy*dy)*gap;
    return disc < 0 ? Infinity : gap / (Math.sqrt(disc) - dot);
}

// The same circle calculation covers the corners of a flat plate and the tips of an arc.
function capImpact(x: number, y: number, dx: number, dy: number, r: number, best?: RoundImpact) {
    const time = circleEntry(x, y, dx, dy, r);
    if (time > 1 || best && time >= best.time) return best;
    const px = x + time*dx, py = y + time*dy, d = Math.hypot(px, py);
    if (!d) return best; // The adjoining face already covers the centre.
    const nx = px/d, ny = py/d;
    return { time, nx, ny, depth: r - (x+dx)*nx - (y+dy)*ny };
}

/** Sweep a round against the four faces and rounded corners in plate-local coordinates. */
export function flatImpact(x: number, y: number, dx: number, dy: number, r: number,
    angle: number, halfLength: number, halfThickness: number): RoundImpact | undefined {
    const c = Math.cos(angle), s = Math.sin(angle);
    const u = x*c + y*s, v = y*c - x*s, du = dx*c + dy*s, dv = dy*c - dx*s;
    const a = Math.abs(u) - halfLength, b = Math.abs(v) - halfThickness;
    if (a > r + Math.abs(du) || b > r + Math.abs(dv)) return;
    let hit: RoundImpact | undefined;
    if (a <= 0 && b <= 0) {
        const nx = a > b ? Math.sign(u) || 1 : 0, ny = a > b ? 0 : Math.sign(v) || -1;
        hit = { time: 0, nx, ny, depth: r - Math.max(a,b) - du*nx - dv*ny };
    } else {
        for (let sign = -1; sign <= 1; sign += 2) {
            if (u*sign >= halfLength && (a < r - CONTACT_EPSILON || du*sign < 0)) {
                const time = a < r ? 0 : (r-a)/(du*sign);
                if (time <= 1 && Math.abs(v+dv*time) <= halfThickness && (!hit || time < hit.time))
                    hit = { time, nx: sign, ny: 0, depth: r-a-du*sign };
            }
            if (v*sign >= halfThickness && (b < r - CONTACT_EPSILON || dv*sign < 0)) {
                const time = b < r ? 0 : (r-b)/(dv*sign);
                if (time <= 1 && Math.abs(u+du*time) <= halfLength && (!hit || time < hit.time))
                    hit = { time, nx: 0, ny: sign, depth: r-b-dv*sign };
            }
        }
        if (hit?.time !== 0) for (let i = -1; i <= 1; i += 2) for (let j = -1; j <= 1; j += 2) {
            hit = capImpact(u-i*halfLength, v-j*halfThickness, du, dv, r, hit);
        }
    }
    if (!hit) return;
    const { nx, ny } = hit;
    return { time: hit.time, nx: c*nx-s*ny, ny: s*nx+c*ny, depth: hit.depth };
}

/** Sweep against both radial boundaries and the end caps, including paths across the whole arc. */
export function arcImpact(x: number, y: number, dx: number, dy: number, reach: number,
    angle: number, halfArc: number, radius: number): RoundImpact | undefined {
    const outer = radius + reach, inner = radius - reach, start = Math.hypot(x,y);
    if (Math.abs(start-radius) > reach + Math.abs(dx) + Math.abs(dy)) return;
    let hit: RoundImpact | undefined;
    // A segment can enter through an open sector and strike the far plate from inside.
    const entry = start > inner + CONTACT_EPSILON ? circleEntry(x,y,dx,dy,outer) : Infinity;
    const len2 = dx*dx + dy*dy, dot = x*dx + y*dy;
    const disc = dot*dot + len2*(inner*inner - start*start);
    const exit = inner > 0 && len2 && disc >= 0 ? (Math.sqrt(disc) - dot) / len2 : Infinity;
    for (let side = 0; side < 2; side++) {
        let time = side ? exit : entry;
        if (time > 1) continue;
        if (time < 0) {
            if (start > inner + CONTACT_EPSILON || dot <= 0) continue;
            time = 0;
        }
        const px = x + time*dx, py = y + time*dy, d = Math.hypot(px,py);
        if (!d || Math.abs(shortestAngleDiffRad(angle, Math.atan2(py,px))) > halfArc) continue;
        const sign = d < radius ? -1 : 1, nx = sign*px/d, ny = sign*py/d;
        hit = { time, nx, ny, depth: reach + sign*radius - (x+dx)*nx - (y+dy)*ny };
        if (time === 0) return hit;
        break;
    }
    for (let sign = -1; sign <= 1; sign += 2) {
        const end = angle + sign*halfArc;
        hit = capImpact(x-radius*Math.cos(end), y-radius*Math.sin(end), dx,dy,reach,hit);
    }
    return hit;
}

/** Minimum squared distance from point (px, py) to segment (ax, ay)-(bx, by). */
function pointToSegmentDistSq(
    px: number,
    py: number,
    ax: number,
    ay: number,
    bx: number,
    by: number
): number {
    const abx = bx - ax;
    const aby = by - ay;
    const lenSq = abx * abx + aby * aby;
    if (lenSq <= 1e-12) {
        const dx = px - ax;
        const dy = py - ay;
        return dx * dx + dy * dy;
    }
    let t = ((px - ax) * abx + (py - ay) * aby) / lenSq;
    if (t < 0) t = 0;
    else if (t > 1) t = 1;
    const cx = ax + abx * t;
    const cy = ay + aby * t;
    const dx = px - cx;
    const dy = py - cy;
    return dx * dx + dy * dy;
}

/** A grazing mob shot can clip an arc tip between samples. Coordinates are relative to the hull. */
export function crossesShieldArc(
    ax: number, ay: number, bx: number, by: number, angle: number, halfArc: number, radius: number, reach: number
): boolean {
    const left = angle - halfArc, right = angle + halfArc;
    if (pointToSegmentDistSq(radius * Math.cos(left), radius * Math.sin(left), ax, ay, bx, by) <= reach * reach ||
        pointToSegmentDistSq(radius * Math.cos(right), radius * Math.sin(right), ax, ay, bx, by) <= reach * reach) return true;

    // Away from the tips, minimum radial error occurs at a circle crossing or the closest point.
    const dx = bx - ax, dy = by - ay, lengthSq = dx * dx + dy * dy;
    if (!lengthSq) return false;
    const t = -(ax * dx + ay * dy) / lengthSq;
    const x = ax + t * dx, y = ay + t * dy;
    const offset = Math.sqrt(Math.max(0, radius * radius - x * x - y * y) / lengthSq);
    for (let sign = -1; sign <= 1; sign += 2) {
        const at = Math.max(0, Math.min(1, t + sign * offset));
        const px = ax + at * dx, py = ay + at * dy;
        if (Math.abs(Math.hypot(px, py) - radius) <= reach && Math.abs(shortestAngleDiffRad(angle, Math.atan2(py, px))) <= halfArc) return true;
    }
    return false;
}

/** Exact segment-vs-AABB intersection in local space (Liang-Barsky slab test). */
function segmentIntersectsAABB(
    ax: number,
    ay: number,
    bx: number,
    by: number,
    halfX: number,
    halfY: number
): boolean {
    let tMin = 0;
    let tMax = 1;
    const dx = bx - ax;
    const dy = by - ay;

    if (Math.abs(dx) < 1e-12) {
        if (ax < -halfX || ax > halfX) return false;
    } else {
        let t1 = (-halfX - ax) / dx;
        let t2 = (halfX - ax) / dx;
        if (t1 > t2) {
            const tmp = t1;
            t1 = t2;
            t2 = tmp;
        }
        if (t1 > tMin) tMin = t1;
        if (t2 < tMax) tMax = t2;
        if (tMin > tMax) return false;
    }

    if (Math.abs(dy) < 1e-12) {
        if (ay < -halfY || ay > halfY) return false;
    } else {
        let t1 = (-halfY - ay) / dy;
        let t2 = (halfY - ay) / dy;
        if (t1 > t2) {
            const tmp = t1;
            t1 = t2;
            t2 = tmp;
        }
        if (t1 > tMin) tMin = t1;
        if (t2 < tMax) tMax = t2;
        if (tMin > tMax) return false;
    }

    return tMax >= tMin && tMax >= 0 && tMin <= 1;
}

/**
 * Exact test for whether a circle moving linearly from (prevX, prevY) to (curX, curY)
 * touches a rotated oriented rectangle centered at (obbX, obbY) with orientation `obbAngle`,
 * half-length `halfLen` along local X, and half-thickness `halfThick` along local Y.
 */
export function sweptCircleIntersectsOBB(
    curX: number,
    curY: number,
    prevX: number,
    prevY: number,
    radius: number,
    obbX: number,
    obbY: number,
    obbAngle: number,
    halfLen: number,
    halfThick: number
): boolean {
    const cos = Math.cos(obbAngle);
    const sin = Math.sin(obbAngle);

    // Transform endpoints into OBB local coordinates
    const dcx = curX - obbX;
    const dcy = curY - obbY;
    const lcx = dcx * cos + dcy * sin;
    const lcy = -dcx * sin + dcy * cos;

    // Fast static check at current position
    const clampX = Math.max(-halfLen, Math.min(halfLen, lcx));
    const clampY = Math.max(-halfThick, Math.min(halfThick, lcy));
    const ex = lcx - clampX;
    const ey = lcy - clampY;
    const rSq = radius * radius;
    if (ex * ex + ey * ey <= rSq) return true;

    const dpx = prevX - obbX;
    const dpy = prevY - obbY;
    const lpx = dpx * cos + dpy * sin;
    const lpy = -dpx * sin + dpy * cos;
    if (Math.abs(lcx - lpx) < 1e-9 && Math.abs(lcy - lpy) < 1e-9) {
        return false;
    }

    // Coarse reject against Minkowski-inflated AABB
    if (!segmentIntersectsAABB(lpx, lpy, lcx, lcy, halfLen + radius, halfThick + radius)) {
        return false;
    }

    // Inner core boxes (horizontal & vertical faces of the rounded Minkowski rectangle)
    if (segmentIntersectsAABB(lpx, lpy, lcx, lcy, halfLen, halfThick + radius)) return true;
    if (segmentIntersectsAABB(lpx, lpy, lcx, lcy, halfLen + radius, halfThick)) return true;

    // Exact corner circle checks (4 corners)
    if (pointToSegmentDistSq(-halfLen, -halfThick, lpx, lpy, lcx, lcy) <= rSq) return true;
    if (pointToSegmentDistSq(halfLen, -halfThick, lpx, lpy, lcx, lcy) <= rSq) return true;
    if (pointToSegmentDistSq(halfLen, halfThick, lpx, lpy, lcx, lcy) <= rSq) return true;
    if (pointToSegmentDistSq(-halfLen, halfThick, lpx, lpy, lcx, lcy) <= rSq) return true;

    return false;
}

/** Exact SAT overlap test for two rotated oriented bounding boxes. */
export function obbIntersectsOBB(
    ax: number,
    ay: number,
    aAngle: number,
    aHalfX: number,
    aHalfY: number,
    bx: number,
    by: number,
    bAngle: number,
    bHalfX: number,
    bHalfY: number
): boolean {
    const ac = Math.cos(aAngle), as = Math.sin(aAngle);
    const bc = Math.cos(bAngle), bs = Math.sin(bAngle);
    const dx = bx - ax, dy = by - ay;
    const axes: readonly [number, number][] = [
        [ac, as],
        [-as, ac],
        [bc, bs],
        [-bs, bc],
    ];
    for (let i = 0; i < 4; i++) {
        const [ux, uy] = axes[i];
        const ra = aHalfX * Math.abs(ac * ux + as * uy) + aHalfY * Math.abs(-as * ux + ac * uy);
        const rb = bHalfX * Math.abs(bc * ux + bs * uy) + bHalfY * Math.abs(-bs * ux + bc * uy);
        if (Math.abs(dx * ux + dy * uy) > ra + rb) return false;
    }
    return true;
}

/** Check whether a single point (x, y) with circle radius touches a circular arc annulus. */
function circleTouchesArcPoint(
    x: number,
    y: number,
    radius: number,
    originX: number,
    originY: number,
    arcCenterAngle: number,
    halfArcRad: number,
    arcRadius: number,
    halfThick: number
): boolean {
    const dx = x - originX;
    const dy = y - originY;
    const dist = Math.hypot(dx, dy);
    const minR = Math.max(0, arcRadius - halfThick - radius);
    const maxR = arcRadius + halfThick + radius;
    if (dist < minR || dist > maxR) return false;
    if (dist <= 1e-6) return halfArcRad >= Math.PI - 1e-6;

    const pointAngle = Math.atan2(dy, dx);
    const angleDiff = Math.abs(shortestAngleDiffRad(arcCenterAngle, pointAngle));
    const angularPad = dist > radius ? Math.asin(Math.min(1, radius / dist)) : Math.PI;
    if (angleDiff <= halfArcRad + angularPad) {
        // If outside strict angular sector, verify exact distance to the nearest arc endpoint
        if (angleDiff <= halfArcRad) return true;
        const sign = shortestAngleDiffRad(arcCenterAngle, pointAngle) >= 0 ? 1 : -1;
        const endAngle = arcCenterAngle + sign * halfArcRad;
        const endX = originX + Math.cos(endAngle) * arcRadius;
        const endY = originY + Math.sin(endAngle) * arcRadius;
        const capR = halfThick + radius;
        const edx = x - endX;
        const edy = y - endY;
        return edx * edx + edy * edy <= capR * capR;
    }
    return false;
}

/**
 * Test whether a circle sweeping from (prevX, prevY) to (curX, curY) intersects a circular arc
 * centered at (originX, originY) with orientation `arcCenterAngle`, half-span `halfArcRad`,
 * mean radius `arcRadius`, and radial half-thickness `halfThick`.
 */
export function sweptCircleIntersectsArc(
    curX: number,
    curY: number,
    prevX: number,
    prevY: number,
    radius: number,
    originX: number,
    originY: number,
    arcCenterAngle: number,
    halfArcRad: number,
    arcRadius: number,
    halfThick: number
): boolean {
    if (circleTouchesArcPoint(curX, curY, radius, originX, originY, arcCenterAngle, halfArcRad, arcRadius, halfThick)) {
        return true;
    }

    const segDx = curX - prevX;
    const segDy = curY - prevY;
    const segLen = Math.hypot(segDx, segDy);
    if (segLen <= 1e-6) return false;

    // Sample along the swept segment at steps <= max(6, radius + halfThick) so fast bullets cannot skip the arc
    const step = Math.max(6, radius + halfThick);
    const samples = Math.min(16, Math.max(2, Math.ceil(segLen / step)));
    for (let i = 0; i < samples; i++) {
        const t = i / samples;
        const sx = prevX + segDx * t;
        const sy = prevY + segDy * t;
        if (circleTouchesArcPoint(sx, sy, radius, originX, originY, arcCenterAngle, halfArcRad, arcRadius, halfThick)) {
            return true;
        }
    }
    return false;
}
