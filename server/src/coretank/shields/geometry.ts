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
