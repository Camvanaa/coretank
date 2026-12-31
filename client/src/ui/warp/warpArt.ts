import type { CaseDropTier, CoreId, WarpBannerId } from "../../../../shared/src";

export interface BannerArtLabels {
    readonly behemoth: string;
    readonly ravana: string;
    readonly nuo: string;
    readonly scorpion: string;
    readonly siren: string;
}

const TAU = Math.PI * 2;
const r2 = (n: number) => Math.round(n * 100) / 100;

function polyPoints(cx: number, cy: number, r: number, sides: number, rotDeg = 0): string {
    const rot = (rotDeg * Math.PI) / 180;
    const pts: string[] = [];
    for (let i = 0; i < sides; i++) {
        const a = rot + (i * TAU) / sides;
        pts.push(`${r2(cx + Math.cos(a) * r)},${r2(cy + Math.sin(a) * r)}`);
    }
    return pts.join(" ");
}

function starPoints(cx: number, cy: number, outerR: number, innerRatio: number, points: number, rotDeg = -90): string {
    const rot = (rotDeg * Math.PI) / 180;
    const pts: string[] = [];
    const total = points * 2;
    for (let i = 0; i < total; i++) {
        const a = rot + (i * Math.PI) / points;
        const rad = i % 2 === 0 ? outerR : outerR * innerRatio;
        pts.push(`${r2(cx + Math.cos(a) * rad)},${r2(cy + Math.sin(a) * rad)}`);
    }
    return pts.join(" ");
}

function arcPlatePath(cx: number, cy: number, rIn: number, rOut: number, startDeg: number, endDeg: number): string {
    const a0 = (startDeg * Math.PI) / 180;
    const a1 = (endDeg * Math.PI) / 180;
    const large = Math.abs(endDeg - startDeg) > 180 ? 1 : 0;
    const x0o = r2(cx + Math.cos(a0) * rOut);
    const y0o = r2(cy + Math.sin(a0) * rOut);
    const x1o = r2(cx + Math.cos(a1) * rOut);
    const y1o = r2(cy + Math.sin(a1) * rOut);
    const x1i = r2(cx + Math.cos(a1) * rIn);
    const y1i = r2(cy + Math.sin(a1) * rIn);
    const x0i = r2(cx + Math.cos(a0) * rIn);
    const y0i = r2(cy + Math.sin(a0) * rIn);
    return `M${x0o} ${y0o} A${rOut} ${rOut} 0 ${large} 1 ${x1o} ${y1o} L${x1i} ${y1i} A${rIn} ${rIn} 0 ${large} 0 ${x0i} ${y0i} Z`;
}

function svgGridLines(w: number, h: number, step: number, stroke = "rgba(22,30,38,0.085)"): string {
    const segs: string[] = [];
    for (let x = 24; x < w; x += step) segs.push(`M${x} 0V${h}`);
    for (let y = 24; y < h; y += step) segs.push(`M0 ${y}H${w}`);
    return `<path d="${segs.join(" ")}" fill="none" stroke="${stroke}" stroke-width="1.4"/>`;
}

function warpedGridLines(w: number, h: number, sx: number, sy: number, step: number): string {
    const paths: string[] = [];
    const warpPt = (gx: number, gy: number): [number, number] => {
        const dx = gx - sx;
        const dy = gy - sy;
        const d = Math.hypot(dx, dy) + 42;
        const pull = Math.min(36, 3600 / d);
        return [r2(gx - (dx / d) * pull), r2(gy - (dy / d) * pull)];
    };
    for (let gx = 20; gx <= w; gx += step) {
        const pts: string[] = [];
        for (let gy = 0; gy <= h; gy += 28) {
            const [px, py] = warpPt(gx, gy);
            pts.push(`${gy === 0 ? "M" : "L"}${px} ${py}`);
        }
        paths.push(pts.join(" "));
    }
    for (let gy = 20; gy <= h; gy += step) {
        const pts: string[] = [];
        for (let gx = 0; gx <= w; gx += 28) {
            const [px, py] = warpPt(gx, gy);
            pts.push(`${gx === 0 ? "M" : "L"}${px} ${py}`);
        }
        paths.push(pts.join(" "));
    }
    return `<path d="${paths.join(" ")}" fill="none" stroke="rgba(22,16,32,0.13)" stroke-width="1.35"/>`;
}

/** Authentic CoreTank core emblem rendered at (0,0) with body radius R (matches shared/src/catalog/cores.ts). */
function coreEmblemSvg(coreId: CoreId, r: number): string {
    const sw = (v: number) => r2(Math.max(1.8, (v / 50) * r));
    switch (coreId) {
        case "condor":
            return [
                `<polygon points="${starPoints(0, 0, r * 0.68, 0.4, 5, 0)}" fill="#ffd84d" stroke="#bf9f38" stroke-width="${sw(5)}" stroke-linejoin="round"/>`,
                `<polygon points="${polyPoints(r * 0.04, 0, r * 0.39, 4, 45)}" fill="#f4f6f8" stroke="#b6b8ba" stroke-width="${sw(4.5)}" stroke-linejoin="round"/>`,
                `<circle cx="${r2(r * 0.04)}" cy="0" r="${r2(r * 0.14)}" fill="#2f343a" stroke="#1e2226" stroke-width="${sw(3.5)}"/>`,
            ].join("");
        case "mauler":
            return [
                `<polygon points="${polyPoints(0, 0, r * 0.63, 6, 0)}" fill="#2f343a" stroke="#1e2226" stroke-width="${sw(5)}" stroke-linejoin="round"/>`,
                `<polygon points="${starPoints(0, 0, r * 0.51, 0.42, 8, 22.5)}" fill="#c278ff" stroke="#8f56bf" stroke-width="${sw(4.5)}" stroke-linejoin="round"/>`,
                `<circle cx="0" cy="0" r="${r2(r * 0.16)}" fill="#ffd84d" stroke="#bf9f38" stroke-width="${sw(3.5)}"/>`,
            ].join("");
        case "behemoth":
            return [
                `<polygon points="${polyPoints(0, 0, r * 0.62, 8, 22.5)}" fill="#2f343a" stroke="#1e2226" stroke-width="${sw(5)}" stroke-linejoin="round"/>`,
                `<rect x="${r2(-r * 0.28)}" y="${r2(-r * 0.22)}" width="${r2(r * 0.56)}" height="${r2(r * 0.16)}" rx="2" fill="#f4f6f8" stroke="#b6b8ba" stroke-width="${sw(4)}"/>`,
                `<rect x="${r2(-r * 0.28)}" y="${r2(r * 0.06)}" width="${r2(r * 0.56)}" height="${r2(r * 0.16)}" rx="2" fill="#f4f6f8" stroke="#b6b8ba" stroke-width="${sw(4)}"/>`,
            ].join("");
        case "ravana":
            return [
                `<polygon points="${starPoints(0, 0, r * 0.65, 0.4, 3, 0)}" fill="#ff9f38" stroke="#bf772a" stroke-width="${sw(5)}" stroke-linejoin="round"/>`,
                `<polygon points="${starPoints(0, 0, r * 0.65, 0.4, 3, 60)}" fill="#ffd84d" stroke="#bf9f38" stroke-width="${sw(4.5)}" stroke-linejoin="round"/>`,
                `<polygon points="${polyPoints(0, 0, r * 0.28, 4, 45)}" fill="#2f343a" stroke="#1e2226" stroke-width="${sw(4)}" stroke-linejoin="round"/>`,
            ].join("");
        case "siren":
            return [
                `<polygon points="${starPoints(0, 0, r * 0.65, 0.4, 6, 0)}" fill="#f4f6f8" stroke="#b6b8ba" stroke-width="${sw(5)}" stroke-linejoin="round"/>`,
                `<polygon points="${polyPoints(0, 0, r * 0.31, 6, 30)}" fill="#c278ff" stroke="#8f56bf" stroke-width="${sw(4)}" stroke-linejoin="round"/>`,
            ].join("");
        case "scorpion":
            return [
                `<polygon points="${polyPoints(r * -0.06, 0, r * 0.59, 3, 0)}" fill="#2f343a" stroke="#1e2226" stroke-width="${sw(5)}" stroke-linejoin="round"/>`,
                `<polygon points="${starPoints(r * 0.08, 0, r * 0.53, 0.4, 4, 0)}" fill="#3ee68a" stroke="#2dac67" stroke-width="${sw(4.5)}" stroke-linejoin="round"/>`,
            ].join("");
        case "nuo":
            return [
                `<polygon points="${polyPoints(0, 0, r * 0.59, 4, 45)}" fill="#f4f6f8" stroke="#b6b8ba" stroke-width="${sw(5)}" stroke-linejoin="round"/>`,
                `<polygon points="${polyPoints(0, r * -0.22, r * 0.32, 3, -90)}" fill="#f4f6f8" stroke="#b6b8ba" stroke-width="${sw(4)}" stroke-linejoin="round"/>`,
                `<polygon points="${polyPoints(0, r * 0.22, r * 0.32, 3, 90)}" fill="#f4f6f8" stroke="#b6b8ba" stroke-width="${sw(4)}" stroke-linejoin="round"/>`,
                `<circle cx="0" cy="0" r="${r2(r * 0.2)}" fill="#ffd84d" stroke="#bf9f38" stroke-width="${sw(4)}"/>`,
            ].join("");
        default:
            return `<circle cx="0" cy="0" r="${r2(r * 0.35)}" fill="#f4f6f8" stroke="#b6b8ba" stroke-width="${sw(4)}"/>`;
    }
}

/** Ceramic insulator stack + bolted copper grounding pad (from stormheightsLandmarks.ts rodArray). */
function copperGroundingNode(x: number, y: number, r = 21): string {
    return `<g transform="translate(${x},${y})">
    <polygon points="${polyPoints(0, 0, r * 1.15, 8, 22.5)}" fill="#6e503a" stroke="#414e5d" stroke-width="2.6" stroke-linejoin="round"/>
    <polygon points="${polyPoints(0, 0, r * 0.94, 8, 22.5)}" fill="#598c7e"/>
    <circle r="${r2(r * 0.62)}" fill="#5c6b78"/>
    <circle r="${r2(r * 0.48)}" fill="#bcc8cf"/>
    <circle r="${r2(r * 0.31)}" fill="#96a6b0"/>
    <circle r="${r2(r * 0.16)}" fill="#8f6b4f"/>
  </g>`;
}

/** Multi-faceted flat-vector Crystal Grove prism (from citadelLandmarks.ts prism()). */
function crystalPrism(
    cx: number,
    cy: number,
    deg: number,
    len: number,
    half: number,
    faces: readonly [string, string, string, string],
): string {
    const [left, face, right, tip] = faces;
    const L = len * 0.5;
    const t = half * 1.75;
    const a = -half * 0.32;
    const b = half * 0.42;
    return `<g transform="translate(${cx},${cy}) rotate(${deg})">
    <polygon points="${r2(-L + t)},${r2(-half)} ${r2(L - t)},${r2(-half)} ${r2(L - t * 0.5)},${r2(a)} ${r2(-L + t * 0.5)},${r2(a)}" fill="${left}"/>
    <polygon points="${r2(-L + t)},${r2(half)} ${r2(L - t)},${r2(half)} ${r2(L - t * 0.5)},${r2(b)} ${r2(-L + t * 0.5)},${r2(b)}" fill="${right}"/>
    <polygon points="${r2(-L + t * 0.5)},${r2(a)} ${r2(L - t * 0.5)},${r2(a)} ${r2(L)},0 ${r2(L - t * 0.5)},${r2(b)} ${r2(-L + t * 0.5)},${r2(b)} ${r2(-L)},0" fill="${face}"/>
    <polygon points="${r2(L - t)},${r2(-half)} ${r2(L)},0 ${r2(L - t * 0.5)},${r2(a)}" fill="${tip}"/>
    <polygon points="${r2(-L + t)},${r2(half)} ${r2(-L)},0 ${r2(-L + t * 0.5)},${r2(b)}" fill="${tip}"/>
    <polygon points="${r2(-L * 0.45)},${r2(a * 0.48)} ${r2(L * 0.32)},${r2(a * 0.48)} ${r2(L * 0.28)},${r2(a * 0.48 + half * 0.16)} ${r2(-L * 0.42)},${r2(a * 0.48 + half * 0.16)}" fill="${tip}" opacity="0.85"/>
  </g>`;
}

/**
 * Banner 1: Celestialflight · Condor — Authentic Stormheights (雷原高地) Top-Down Map Diorama.
 * Palette & landmarks directly match stormheightsLandmarks.ts & wallLooks.ts:
 * slate ground (#8c9fb3), riveted steelwork cliffs (#414e5d/#516175), Wind Camp 12-sided compass &
 * patinated copper wind vane, copper grounding rod busbars with crackling arcs, severed trunk cables,
 * spinning 3-blade wind turbine rotor, sweeping highland wind ribbons, and Condor engaging with 3 sonic arcs.
 */
function buildCondorBannerSvg(): string {
    const hx = 574;
    const hy = 354;
    const tx = 746;
    const ty = 158;

    // 4 ribbed acoustic quadrant shield plates orbiting Condor
    const plates = [0, 90, 180, 270]
        .map((base, idx) => {
            const fill = idx % 2 === 0 ? "#7be0f2" : "#ffe869";
            const stroke = idx % 2 === 0 ? "#4f99a8" : "#c7b142";
            const rib = idx % 2 === 0 ? "#e0fcff" : "#fff7c2";
            const dOuter = arcPlatePath(0, 0, 92, 108, base - 32, base + 32);
            const dRib = arcPlatePath(0, 0, 98, 102, base - 22, base + 22);
            return (
                `<path d="${dOuter}" fill="${fill}" stroke="${stroke}" stroke-width="3.8" stroke-linejoin="round"/>` +
                `<path d="${dRib}" fill="${rib}" stroke="none"/>`
            );
        })
        .join("");

    // 16 compass dial ticks around Wind Camp rose (stormheightsLandmarks.ts windCamp)
    const compassTicks: string[] = [];
    for (let i = 0; i < 16; i++) {
        const a = (i * TAU) / 16;
        const r0 = i % 2 === 0 ? 100 : 108;
        const r1 = 124;
        compassTicks.push(`M${r2(Math.cos(a) * r0)} ${r2(Math.sin(a) * r0)}L${r2(Math.cos(a) * r1)} ${r2(Math.sin(a) * r1)}`);
    }

    // 3 spinning wind-turbine blades on the upper-right slate cliff island
    const turbineBlades = [0, 120, 240]
        .map(
            (deg) =>
                `<g transform="rotate(${deg})">` +
                `<polygon points="8,-5 56,-9 65,0 56,6 8,4" fill="#a2b4c6" stroke="#414e5d" stroke-width="2.6" stroke-linejoin="round"/>` +
                `<polygon points="36,-6 47,-5 47,4 36,5" fill="#598c7e"/>` +
                `</g>`,
        )
        .join("");

    // 8 copper collector pier spokes on bottom-right cliff shoulder (rodArray island)
    const collectorSpokes: string[] = [];
    for (let i = 0; i < 8; i++) {
        const a = (i * TAU) / 8;
        collectorSpokes.push(`M${r2(Math.cos(a) * 14)} ${r2(Math.sin(a) * 14)}L${r2(Math.cos(a) * 40)} ${r2(Math.sin(a) * 40)}`);
    }

    const crescent = (r: number) =>
        `M${r2(Math.cos(-0.78) * r)} ${r2(Math.sin(-0.78) * r)} A${r} ${r} 0 0 1 ${r2(Math.cos(0.78) * r)} ${r2(Math.sin(0.78) * r)} L${r2(Math.cos(0.78) * r - 14)} ${r2(Math.sin(0.78) * r * 0.86)} A${r2(r * 0.76)} ${r2(r * 0.76)} 0 0 0 ${r2(Math.cos(-0.78) * r - 14)} ${r2(Math.sin(-0.78) * r * 0.86)} Z`;

    return `<svg class="cw-art-svg" viewBox="0 0 840 600" preserveAspectRatio="xMaxYMid slice" aria-hidden="true" focusable="false">
  <!-- Stormheights highland slate floor (#8c9fb3) + subtle weathered highland paving patches -->
  <rect width="840" height="600" fill="#8c9fb3"/>
  <polygon points="180,0 560,0 440,210 140,250" fill="#8497ab"/>
  <polygon points="280,600 840,340 840,600" fill="#8396aa"/>
  <polygon points="480,70 840,12 840,220 560,290" fill="#94a7bb"/>
  ${svgGridLines(840, 600, 44, "rgba(38,50,64,0.08)")}

  <!-- Subtle highland stone flagstones extending across mid-left for mobile continuity -->
  <g fill="#7e91a5" opacity="0.5">
    <rect x="240" y="138" width="76" height="44" rx="4"/>
    <rect x="326" y="138" width="64" height="44" rx="4"/>
    <rect x="268" y="192" width="88" height="42" rx="4"/>
    <rect x="312" y="392" width="72" height="40" rx="4"/>
  </g>

  <!-- Cloudbridge stepped stone causeway slab crossing beneath Condor's firing lane -->
  <g transform="translate(658,258) rotate(-48.6)">
    <rect x="-152" y="-52" width="304" height="104" rx="6" fill="#697b8f" stroke="#516175" stroke-width="4"/>
    <rect x="-144" y="-44" width="288" height="88" rx="4" fill="#96a8ba"/>
    <line x1="-130" y1="0" x2="130" y2="0" stroke="#bcc8cf" stroke-width="3.5" stroke-dasharray="18 14"/>
    <rect x="-144" y="-50" width="288" height="7" fill="#516175"/>
    <rect x="-144" y="43" width="288" height="7" fill="#516175"/>
    <!-- Copper guardrail footing caps along Cloudbridge -->
    <rect x="-106" y="-53" width="14" height="13" rx="2" fill="#8f6b4f"/>
    <rect x="0" y="-53" width="14" height="13" rx="2" fill="#8f6b4f"/>
    <rect x="96" y="-53" width="14" height="13" rx="2" fill="#8f6b4f"/>
    <rect x="-106" y="40" width="14" height="13" rx="2" fill="#8f6b4f"/>
    <rect x="0" y="40" width="14" height="13" rx="2" fill="#8f6b4f"/>
    <rect x="96" y="40" width="14" height="13" rx="2" fill="#8f6b4f"/>
  </g>

  <!-- Inlaid Copper Grounding Rod Array + Bus Strips + Crackling Highland Arc (stormheightsLandmarks.ts rodArray) -->
  <g>
    <polyline points="356,144 476,144 476,236" fill="none" stroke="#6e503a" stroke-width="11" stroke-linejoin="round" stroke-linecap="round"/>
    <polyline points="356,144 476,144 476,236" fill="none" stroke="#a88263" stroke-width="5" stroke-linejoin="round" stroke-linecap="round"/>
    <line x1="476" y1="144" x2="594" y2="114" stroke="#6e503a" stroke-width="10" stroke-linecap="round"/>
    <line x1="476" y1="144" x2="594" y2="114" stroke="#a88263" stroke-width="4.5" stroke-linecap="round"/>
    ${copperGroundingNode(356, 144, 18)}
    ${copperGroundingNode(476, 144, 21)}
    ${copperGroundingNode(476, 236, 19)}
    ${copperGroundingNode(594, 114, 19)}
    <!-- Subtle crackling cyan-white electric arc discharging between two copper grounding rods -->
    <polyline class="cw-svg-arc-flash" points="476,144 504,129 520,141 548,121 566,130 594,114" fill="none" stroke="#d9fbff" stroke-width="3.2" stroke-linejoin="round" stroke-linecap="round"/>
  </g>

  <!-- Severed heavy trunk cables lying in Wire Gorge (stormheightsLandmarks.ts wireGorge) -->
  <g>
    <path d="M352 466 Q430 492 486 534" fill="none" stroke="#445160" stroke-width="13" stroke-linecap="round"/>
    <path d="M352 466 Q430 492 486 534" fill="none" stroke="#5b6a7a" stroke-width="4.5" stroke-linecap="round"/>
    <path d="M360 448 Q438 474 494 516" fill="none" stroke="#445160" stroke-width="12" stroke-linecap="round"/>
    <path d="M360 448 Q438 474 494 516" fill="none" stroke="#5b6a7a" stroke-width="4" stroke-linecap="round"/>
    <!-- Concrete anchor sleeve & frayed bare copper wires -->
    <g transform="translate(422,482) rotate(30)">
      <rect x="-14" y="-22" width="28" height="44" rx="3" fill="#516175"/>
      <rect x="-9" y="-17" width="18" height="34" rx="2" fill="#96a8ba"/>
    </g>
    <g stroke="#a87d59" stroke-width="3" stroke-linecap="round">
      <line x1="486" y1="534" x2="508" y2="546"/>
      <line x1="486" y1="534" x2="502" y2="556"/>
      <line x1="494" y1="516" x2="518" y2="522"/>
      <line x1="494" y1="516" x2="513" y2="534"/>
    </g>
  </g>

  <!-- Staked highland shelter tarp near left-bottom (windCamp) -->
  <g transform="translate(414,358) rotate(-24)">
    <g stroke="#516175" stroke-width="2.4">
      <line x1="-28" y1="-18" x2="-40" y2="-28"/><line x1="28" y1="-18" x2="40" y2="-28"/>
      <line x1="-28" y1="18" x2="-40" y2="28"/><line x1="28" y1="18" x2="40" y2="28"/>
    </g>
    <rect x="-32" y="-20" width="64" height="40" rx="3" fill="#516175"/>
    <rect x="-28" y="-16" width="56" height="32" rx="2" fill="#6b848f"/>
    <rect x="-19" y="-16" width="9" height="32" fill="#5a717c"/>
    <rect x="8" y="-16" width="9" height="32" fill="#5a717c"/>
    <circle cx="-40" cy="-28" r="3" fill="#a88263"/><circle cx="40" cy="-28" r="3" fill="#a88263"/>
    <circle cx="-40" cy="28" r="3" fill="#a88263"/><circle cx="40" cy="28" r="3" fill="#a88263"/>
  </g>

  <!-- Wind Camp 12-Sided Stone Compass Rose + Patinated Copper Wind Vane under Condor -->
  <g transform="translate(${hx},${hy})">
    <polygon points="${polyPoints(0, 0, 148, 12, 15)}" fill="#697b8f" stroke="#516175" stroke-width="4.5" stroke-linejoin="round"/>
    <polygon points="${polyPoints(0, 0, 138, 12, 15)}" fill="#7e91a5"/>
    <circle r="124" fill="#96a8ba" stroke="#697b8f" stroke-width="3"/>
    <path d="${compassTicks.join(" ")}" fill="none" stroke="#697b8f" stroke-width="3.2" stroke-linecap="round"/>
    <!-- Patinated copper wind vane pointing SE toward the First Forge crater -->
    <g transform="rotate(33)">
      <polygon points="-98,-11 66,-11 106,0 66,11 -98,11 -76,0" fill="#598c7e" stroke="#414e5d" stroke-width="2.5" stroke-linejoin="round"/>
      <polygon points="22,-6 94,0 22,6" fill="#a88263"/>
    </g>
    <circle r="84" fill="#a2b4c6" stroke="#7e91a5" stroke-width="3"/>
  </g>

  <!-- Riveted Steelwork Cliff Walls + Spinning 3-Blade Wind Turbine (wallLooks.ts steelwork + windslope) -->
  <g>
    <polygon points="688,-10 850,-10 850,126 756,126 688,58" fill="#516175" stroke="#414e5d" stroke-width="7" stroke-linejoin="round"/>
    <rect x="716" y="4" width="126" height="110" fill="#626d79" stroke="#4d5761" stroke-width="3"/>
    <line x1="726" y1="14" x2="830" y2="104" stroke="#7c8895" stroke-width="6" opacity="0.5"/>
    <line x1="830" y1="14" x2="726" y2="104" stroke="#7c8895" stroke-width="6" opacity="0.5"/>
    <!-- Spinning 3-blade Wind Turbine on slate island top -->
    <g transform="translate(778,62)">
      <circle r="38" fill="#516175" stroke="#414e5d" stroke-width="4"/>
      <circle r="30" fill="#7e91a5"/>
      <g class="cw-svg-rotor-spin">${turbineBlades}</g>
      <circle r="11" fill="#a88263" stroke="#6e503a" stroke-width="3"/>
      <circle r="4.5" fill="#516175"/>
    </g>
  </g>
  <g>
    <polygon points="684,610 850,610 850,468 748,468 684,532" fill="#516175" stroke="#414e5d" stroke-width="7" stroke-linejoin="round"/>
    <rect x="716" y="482" width="124" height="118" fill="#626d79" stroke="#4d5761" stroke-width="3"/>
    <!-- Copper Collector Pier Top (rodArray) -->
    <g transform="translate(776,538)">
      <polygon points="${polyPoints(0, 0, 48, 8, 22.5)}" fill="#6e503a" stroke="#414e5d" stroke-width="4" stroke-linejoin="round"/>
      <circle r="38" fill="#8f6b4f"/>
      <path d="${collectorSpokes.join(" ")}" stroke="#a88263" stroke-width="4.5" stroke-linecap="round"/>
      <circle r="18" fill="#598c7e" stroke="#414e5d" stroke-width="2.5"/>
      <circle r="8" fill="#bcc8cf"/>
    </g>
  </g>

  <!-- Flat drifting cloud shadow & sweeping highland wind-gust ribbons -->
  <g class="cw-svg-cloud-drift" opacity="0.14">
    <polygon points="240,290 640,40 730,115 330,365" fill="#414e5d"/>
  </g>
  <g fill="none" stroke="#dcebfa" stroke-linecap="round">
    <path class="cw-svg-wind-1" d="M350,240 Q470,180 610,126" stroke-width="3.2" stroke-dasharray="68 240"/>
    <path class="cw-svg-wind-2" d="M400,450 Q555,375 720,290" stroke-width="2.8" stroke-dasharray="56 250"/>
    <path class="cw-svg-wind-3" d="M460,545 Q620,468 780,382" stroke-width="2.6" stroke-dasharray="48 240"/>
  </g>

  <!-- Authentic CoreTank field polygons drifting on the highland -->
  <g class="cw-svg-float-a">
    <polygon points="${polyPoints(446, 178, 19, 4, 22)}" fill="#ffe869" stroke="#bfae4e" stroke-width="4.2" stroke-linejoin="round"/>
    <polygon points="${polyPoints(786, 376, 18, 3, -16)}" fill="#fc7677" stroke="#bd5859" stroke-width="4" stroke-linejoin="round"/>
  </g>
  <g class="cw-svg-float-b">
    <polygon points="${polyPoints(470, 496, 16, 3, 40)}" fill="#fc7677" stroke="#bd5859" stroke-width="3.8" stroke-linejoin="round"/>
    <polygon points="${polyPoints(802, 266, 15, 4, 18)}" fill="#ffe869" stroke="#bfae4e" stroke-width="3.8" stroke-linejoin="round"/>
  </g>

  <!-- Target Stormheights Pentagon + Orbiting Pink Crashers + Impact Shockwave -->
  <g transform="translate(${tx},${ty})">
    <circle class="cw-svg-impact" r="52" fill="none" stroke="#7be0f2" stroke-width="4.2"/>
    <g class="cw-svg-spin-rev">
      <circle r="52" fill="none" stroke="#c7b142" stroke-width="6" stroke-dasharray="15 10"/>
      <circle r="52" fill="none" stroke="#ffe869" stroke-width="3" stroke-dasharray="15 10"/>
      <polygon points="${polyPoints(60, -16, 10, 3, 20)}" fill="#f177dd" stroke="#b459a5" stroke-width="2.8" stroke-linejoin="round"/>
      <polygon points="${polyPoints(-54, 28, 9, 3, 195)}" fill="#f177dd" stroke="#b459a5" stroke-width="2.6" stroke-linejoin="round"/>
    </g>
    <polygon points="${polyPoints(0, 0, 32, 5, -18)}" fill="#768dfc" stroke="#5869bd" stroke-width="4.8" stroke-linejoin="round"/>
    <polygon points="${polyPoints(0, 0, 17, 5, -18)}" fill="#8fa3ff"/>
    <polygon class="cw-svg-spark-twinkle" points="${starPoints(28, -28, 12, 0.34, 4, 0)}" fill="#ffe869" stroke="#bf9f38" stroke-width="2.2" stroke-linejoin="round"/>
    <polygon class="cw-svg-spark-twinkle" points="${starPoints(-30, -20, 9, 0.34, 4, 0)}" fill="#d9fbff" stroke="#4f99a8" stroke-width="2" stroke-linejoin="round"/>
  </g>

  <!-- Triple Staggered Piercing Sonic Crescent Waves -->
  <g transform="translate(${hx},${hy}) rotate(-48.6)">
    <g transform="translate(120,0)">
      <g class="cw-svg-sonic-1">
        <path d="${crescent(52)}" fill="#7be0f2" stroke="#4f99a8" stroke-width="4" stroke-linejoin="round"/>
        <path d="${crescent(40)}" fill="#e3fcff"/>
      </g>
    </g>
    <g transform="translate(172,0)">
      <g class="cw-svg-sonic-2">
        <path d="${crescent(46)}" fill="#7be0f2" stroke="#4f99a8" stroke-width="3.8" stroke-linejoin="round"/>
        <path d="${crescent(34)}" fill="#e3fcff"/>
      </g>
    </g>
    <g transform="translate(216,0)">
      <g class="cw-svg-sonic-3">
        <path d="${crescent(38)}" fill="#ffe869" stroke="#c7b142" stroke-width="3.5" stroke-linejoin="round"/>
        <path d="${crescent(26)}" fill="#fff8cc"/>
      </g>
    </g>
  </g>

  <!-- Orbiting 4 Ribbed Acoustic Quadrant Shield Plates -->
  <g transform="translate(${hx},${hy})">
    <g class="cw-svg-orbit">${plates}</g>
  </g>

  <!-- Armed Hero Condor Tank with Hover-Bob & Flickering Twin Thruster Plumes -->
  <g transform="translate(${hx},${hy})">
    <g class="cw-svg-hero-bob">
      <g transform="rotate(-48.6)">
        <g transform="rotate(155)">
          <g transform="translate(82,0)">
            <g class="cw-svg-flame">
              <polygon points="0,-11 42,0 0,11" fill="#ff9f38" stroke="#bf772a" stroke-width="3" stroke-linejoin="round"/>
              <polygon points="0,-5.5 24,0 0,5.5" fill="#ffe869"/>
            </g>
          </g>
          <polygon points="44,-11 84,-17 84,17 44,11" fill="#7f858c" stroke="#575c61" stroke-width="4.4" stroke-linejoin="round"/>
          <rect x="65" y="-12" width="8" height="24" rx="2" fill="#9ea6b0" stroke="#575c61" stroke-width="2.4"/>
        </g>
        <g transform="rotate(205)">
          <g transform="translate(82,0)">
            <g class="cw-svg-flame">
              <polygon points="0,-11 42,0 0,11" fill="#ff9f38" stroke="#bf772a" stroke-width="3" stroke-linejoin="round"/>
              <polygon points="0,-5.5 24,0 0,5.5" fill="#ffe869"/>
            </g>
          </g>
          <polygon points="44,-11 84,-17 84,17 44,11" fill="#7f858c" stroke="#575c61" stroke-width="4.4" stroke-linejoin="round"/>
          <rect x="65" y="-12" width="8" height="24" rx="2" fill="#9ea6b0" stroke="#575c61" stroke-width="2.4"/>
        </g>
        <g transform="rotate(50)">
          <polygon points="34,-12 90,-18 90,18 34,12" fill="#999999" stroke="#6f6f6f" stroke-width="4.6" stroke-linejoin="round"/>
          <rect x="57" y="-11" width="11" height="22" rx="2" fill="#b4b4b4" stroke="#6f6f6f" stroke-width="2.6"/>
        </g>
        <g transform="rotate(-50)">
          <polygon points="34,-12 90,-18 90,18 34,12" fill="#999999" stroke="#6f6f6f" stroke-width="4.6" stroke-linejoin="round"/>
          <rect x="57" y="-11" width="11" height="22" rx="2" fill="#b4b4b4" stroke="#6f6f6f" stroke-width="2.6"/>
        </g>
        <g transform="rotate(26)">
          <rect x="34" y="-12" width="66" height="24" rx="3" fill="#88939e" stroke="#5e6770" stroke-width="4.4"/>
          <rect x="57" y="-4.5" width="20" height="9" rx="2" fill="#7be0f2" stroke="#4f99a8" stroke-width="2.2"/>
          <rect x="82" y="-9" width="22" height="18" rx="3" fill="#7be0f2" stroke="#4f99a8" stroke-width="3.4"/>
        </g>
        <g transform="rotate(-26)">
          <rect x="34" y="-12" width="66" height="24" rx="3" fill="#88939e" stroke="#5e6770" stroke-width="4.4"/>
          <rect x="57" y="-4.5" width="20" height="9" rx="2" fill="#7be0f2" stroke="#4f99a8" stroke-width="2.2"/>
          <rect x="82" y="-9" width="22" height="18" rx="3" fill="#7be0f2" stroke="#4f99a8" stroke-width="3.4"/>
        </g>
        <rect x="32" y="-22" width="76" height="44" rx="4" fill="#999999" stroke="#6f6f6f" stroke-width="5"/>
        <rect x="54" y="-15" width="24" height="30" rx="3" fill="#b0b0b0" stroke="#6f6f6f" stroke-width="2.8"/>
        <rect x="86" y="-24" width="15" height="48" rx="3" fill="#c4c4c4" stroke="#6f6f6f" stroke-width="4"/>
        <circle r="58" fill="#00b2e1" stroke="#0085a8" stroke-width="6.4"/>
        <circle r="48" fill="none" stroke="#36ccf2" stroke-width="2.6" opacity="0.65"/>
        ${coreEmblemSvg("condor", 58)}
      </g>
    </g>
  </g>
</svg>`;
}

/**
 * Banner 2: Dark Singularity · Mauler — Authentic Citadel (要塞) Top-Down Map Diorama.
 * Palette & landmarks directly match citadelLandmarks.ts:
 * Citadel stone (#736b82), dark fortress walls (#332c42) with watchtowers & wine/gold wall banners,
 * Throne Forecourt royal carpet (#7c475b + #b59a63) & cracked Fallen Crown floor mosaic,
 * Crystal Grove multi-faceted Violet/Rose/Azure prisms, Ember Chasm pulsing lava fissures & iron anchor chain,
 * and Mauler with spinning 16-tooth Spiked Armor pulling debris into a 5-layer Dark-Light Singularity.
 */
function buildMaulerBannerSvg(): string {
    const mx = 544;
    const my = 374;
    const sx = 716;
    const sy = 186;

    const VIOLET = ["#6f5fb4", "#9183d0", "#7f70c3", "#b5a9e6"] as const;
    const ROSE = ["#8a569f", "#b27cc0", "#9d68b0", "#d2a8dc"] as const;
    const AZURE = ["#4a6fb2", "#7099d3", "#5c85c4", "#a5c8ea"] as const;

    const spikesOuter = starPoints(0, 0, 82, 0.72, 16, 11.25);
    const spikesInner = starPoints(0, 0, 72, 0.78, 16, 0);

    // 3 sharp crimson-magenta event-horizon sickle blades
    const orbitBlades = [0, 120, 240]
        .map((deg) => {
            const d = arcPlatePath(0, 0, 78, 94, deg, deg + 62);
            const dIn = arcPlatePath(0, 0, 83, 88, deg + 8, deg + 52);
            return (
                `<path d="${d}" fill="#ff2b75" stroke="#b81e54" stroke-width="3.6" stroke-linejoin="round"/>` +
                `<path d="${dIn}" fill="#ff8fb8"/>`
            );
        })
        .join("");

    // 6 swirling violet/magenta accretion shards
    const accretionShards = [0, 60, 120, 180, 240, 300]
        .map((deg, idx) => {
            const a = (deg * Math.PI) / 180;
            const px = r2(Math.cos(a) * 58);
            const py = r2(Math.sin(a) * 58);
            return `<polygon points="${polyPoints(px, py, 8.5, 3, deg + 35)}" fill="${idx % 2 === 0 ? "#c278ff" : "#ff2b75"}" stroke="#321a59" stroke-width="2.2" stroke-linejoin="round"/>`;
        })
        .join("");

    // 8 notched containment cage arcs
    const cageArcs = [0, 45, 90, 135, 180, 225, 270, 315]
        .map((deg) => `<path d="${arcPlatePath(0, 0, 108, 118, deg, deg + 24)}" fill="#7c4ac2" stroke="#4f2f7d" stroke-width="2.8" stroke-linejoin="round"/>`)
        .join("");

    // Forged iron chain links stretching from an anchor ring over the Ember Chasm (citadelLandmarks.ts chain())
    const chainLinks: string[] = [];
    for (let i = 0; i < 8; i++) {
        const t = i / 7;
        const lx = r2(648 + t * 136);
        const ly = r2(514 - t * 62 + Math.sin(t * Math.PI) * 14);
        const flat = i % 2 === 0;
        const hot = i >= 5;
        chainLinks.push(
            `<ellipse cx="${lx}" cy="${ly}" rx="12" ry="${flat ? 6.5 : 2.8}" transform="rotate(-24 ${lx} ${ly})" fill="none" stroke="${hot ? (flat ? "#b5502f" : "#c96a37") : flat ? "#79718a" : "#958ea7"}" stroke-width="3.6"/>`,
        );
    }

    return `<svg class="cw-art-svg" viewBox="0 0 840 600" preserveAspectRatio="xMaxYMid slice" aria-hidden="true" focusable="false">
  <!-- Citadel stone floor (#736b82) + subtle ashlar zone transitions (Crystal Caves west, Ember Chasm SE) -->
  <rect width="840" height="600" fill="#736b82"/>
  <polygon points="180,0 590,0 520,285 180,320" fill="#645c7d"/>
  <polygon points="590,340 840,290 840,600 490,600" fill="#665d73"/>
  ${warpedGridLines(840, 600, sx, sy, 44)}

  <!-- Throne Room Circular Dais & Cracked Golden Crown Floor Inlay (citadelLandmarks.ts throneRoom) -->
  <g transform="translate(${mx},${my})">
    <circle r="136" fill="#585169"/>
    <circle r="126" fill="#8a83a0"/>
    <circle r="114" fill="#645d77" stroke="#9c855a" stroke-width="3.5"/>
    <circle r="76" fill="#5b546d" stroke="#554e66" stroke-width="2.5"/>
    <!-- Weathered split royal crown inlay -->
    <g transform="rotate(-48)" opacity="0.55" fill="#9a8558">
      <polygon points="-44,24 -54,-18 -26,4 0,-36 10,-6 6,24"/>
      <polygon points="16,24 14,-8 32,6 50,-14 44,24"/>
      <rect x="-44" y="28" width="48" height="10" rx="2"/>
      <rect x="14" y="28" width="32" height="10" rx="2"/>
    </g>
  </g>

  <!-- Royal Wine & Gold Throne Carpet swept diagonally beneath Mauler (citadelLandmarks.ts carpet()) -->
  <g transform="translate(${mx},${my}) rotate(-48)">
    <rect x="-280" y="-44" width="224" height="88" fill="#7c475b"/>
    <line x1="-280" y1="-36" x2="-56" y2="-36" stroke="#b59a63" stroke-width="4.5"/>
    <line x1="-280" y1="36" x2="-56" y2="36" stroke="#b59a63" stroke-width="4.5"/>
    <line x1="-280" y1="-29" x2="-56" y2="-29" stroke="#b59a63" stroke-width="1.6"/>
    <line x1="-280" y1="29" x2="-56" y2="29" stroke="#b59a63" stroke-width="1.6"/>
    <polygon points="-196,0 -164,-22 -132,0 -164,22" fill="#6b3c4e" stroke="#b59a63" stroke-width="2.2"/>
    <polygon points="-118,0 -92,-18 -66,0 -92,18" fill="#6b3c4e" stroke="#b59a63" stroke-width="2.2"/>
  </g>

  <!-- Crystal Grove Multi-Faceted Prisms sprouting along the west-north flank (citadelLandmarks.ts crystalGrove) -->
  <g>
    <ellipse cx="458" cy="176" rx="76" ry="54" transform="rotate(-18 458 176)" fill="#4e4687" opacity="0.82"/>
    <ellipse cx="364" cy="238" rx="52" ry="38" transform="rotate(14 364 238)" fill="#4e4687" opacity="0.72"/>
    ${crystalPrism(436, 152, -32, 114, 15, VIOLET)}
    ${crystalPrism(472, 184, 24, 96, 13, ROSE)}
    ${crystalPrism(496, 134, -76, 86, 12, AZURE)}
    ${crystalPrism(422, 206, 52, 74, 11, VIOLET)}
    ${crystalPrism(360, 232, -16, 88, 12, AZURE)}
    ${crystalPrism(384, 260, 40, 68, 10, ROSE)}
    <!-- Crystal facet sparkles -->
    <polygon class="cw-svg-spark-twinkle" points="${starPoints(472, 122, 10, 0.34, 4, 0)}" fill="#d9d6fa"/>
    <polygon class="cw-svg-spark-twinkle" points="${starPoints(416, 182, 8, 0.34, 4, 0)}" fill="#d2a8dc"/>
  </g>

  <!-- Ember Chasm Lava Cracks + Forged Iron Anchor Chain (citadelLandmarks.ts emberChasm) -->
  <g>
    <path d="M636,442 L684,412 L724,424 L772,388 L828,366" fill="none" stroke="#3c2d30" stroke-width="20" stroke-linecap="round" stroke-linejoin="round"/>
    <path d="M636,442 L684,412 L724,424 L772,388 L828,366" fill="none" stroke="#9f4530" stroke-width="11" stroke-linecap="round" stroke-linejoin="round"/>
    <path class="cw-svg-lava-pulse" d="M642,438 L684,412 L724,424 L772,388 L822,369" fill="none" stroke="#f0a849" stroke-width="4.5" stroke-linecap="round" stroke-linejoin="round"/>
    <path d="M724,424 L742,464 L782,482" fill="none" stroke="#3c2d30" stroke-width="13" stroke-linecap="round" stroke-linejoin="round"/>
    <path d="M724,424 L742,464 L782,482" fill="none" stroke="#d9702f" stroke-width="5.5" stroke-linecap="round" stroke-linejoin="round"/>
    <!-- Octagonal iron anchor ring + forged chain -->
    <polygon points="${polyPoints(644, 516, 22, 8, 22.5)}" fill="#443e51"/>
    <polygon points="${polyPoints(644, 516, 17, 8, 22.5)}" fill="#5c556b"/>
    <circle cx="644" cy="516" r="9" fill="none" stroke="#79718a" stroke-width="4"/>
    ${chainLinks.join("")}
  </g>

  <!-- Citadel Fortress Corner Walls, Watchtower Drums & Draped Wall Banners -->
  <g>
    <polygon points="712,-10 850,-10 850,84 756,84 712,40" fill="#585169" stroke="#332c42" stroke-width="7" stroke-linejoin="round"/>
    <circle cx="792" cy="40" r="34" fill="#6a637b" stroke="#332c42" stroke-width="5"/>
    <circle cx="792" cy="40" r="22" fill="#8780a0" stroke="#585169" stroke-width="3"/>
    <circle cx="792" cy="40" r="9" fill="#443e51"/>
  </g>
  <g>
    <!-- Draped Wine & Gold Citadel Banner resting on courtyard floor before SE bastion -->
    <polygon points="770,452 770,492 692,492 710,472 692,452" fill="#b59a63"/>
    <polygon points="770,457 770,487 702,487 718,472 702,457" fill="#7c475b"/>
    <polygon points="694,610 850,610 850,482 752,482 694,540" fill="#585169" stroke="#332c42" stroke-width="7" stroke-linejoin="round"/>
    <circle cx="790" cy="542" r="38" fill="#6a637b" stroke="#332c42" stroke-width="5"/>
    <circle cx="790" cy="542" r="25" fill="#8780a0" stroke="#585169" stroke-width="3"/>
    <circle cx="790" cy="542" r="10" fill="#443e51"/>
  </g>

  <!-- Pulsing Dark-Light Dash Wake behind Mauler -->
  <g transform="translate(${mx},${my}) rotate(-48) translate(-54,0)">
    <g class="cw-svg-wake">
      <polygon points="-144,-32 0,-52 0,52 -144,32" fill="#7c4ac2" stroke="#59328f" stroke-width="4" stroke-linejoin="round" opacity="0.62"/>
      <polygon points="-102,-18 0,-32 0,32 -102,18" fill="#c278ff" opacity="0.54"/>
      <polygon points="-64,-7 0,-15 0,15 -64,7" fill="#ffe869" opacity="0.46"/>
    </g>
  </g>

  <!-- Flowing Dark-Light Gravity Tether -->
  <line x1="${mx}" y1="${my}" x2="${sx}" y2="${sy}" stroke="#4e2e7d" stroke-width="8" stroke-linecap="round"/>
  <line class="cw-svg-dash-flow" x1="${mx}" y1="${my}" x2="${sx}" y2="${sy}" stroke="#c278ff" stroke-width="4.2" stroke-dasharray="14 10" stroke-linecap="round"/>

  <!-- 5-Layer Animated Dark-Light Singularity Gravity Well -->
  <g transform="translate(${sx},${sy})">
    <circle class="cw-svg-pulse-ring" r="136" fill="none" stroke="#c278ff" stroke-width="3.2" stroke-dasharray="14 10"/>
    <g class="cw-svg-spin-slow">${cageArcs}</g>
    <circle r="102" fill="#4f3970" stroke="#3c2b57" stroke-width="5"/>
    <circle r="76" fill="#7c4ac2" stroke="#5c3594" stroke-width="4.4"/>
    <g class="cw-svg-spin-rev">${orbitBlades}</g>
    <g class="cw-svg-orbit">${accretionShards}</g>
    <circle r="44" fill="#2e1754" stroke="#ff2b75" stroke-width="4.4"/>
    <circle r="23" fill="#160b26" stroke="#0f071a" stroke-width="3.4"/>
    <g class="cw-svg-core-pulse">
      <polygon points="${starPoints(0, 0, 15, 0.34, 8, 22.5)}" fill="#ffe869"/>
      <circle r="5.5" fill="#ffffff"/>
    </g>
    <!-- Captured CoreTank Polygons & Crystal Shards orbiting event horizon -->
    <g class="cw-svg-orbit-slow">
      <polygon points="${polyPoints(-112, -38, 19, 5, 18)}" fill="#768dfc" stroke="#5869bd" stroke-width="4" stroke-linejoin="round"/>
      <polygon points="${polyPoints(80, 120, 16, 4, 34)}" fill="#ffe869" stroke="#bfae4e" stroke-width="3.8" stroke-linejoin="round"/>
      <polygon points="${polyPoints(-50, 134, 15, 3, -24)}" fill="#fc7677" stroke="#bd5859" stroke-width="3.8" stroke-linejoin="round"/>
      <polygon points="${polyPoints(106, -72, 11, 3, 72)}" fill="#b5a9e6" stroke="#6f5fb4" stroke-width="2.8" stroke-linejoin="round"/>
    </g>
  </g>

  <!-- Rising Ember Chasm Spark Motes -->
  <g class="cw-svg-ember-a">
    <rect x="698" y="426" width="8" height="8" rx="1.5" transform="rotate(24 702 430)" fill="#f0a849"/>
    <rect x="762" y="382" width="7" height="7" rx="1.5" transform="rotate(-15 765 385)" fill="#ffe07a"/>
  </g>
  <g class="cw-svg-ember-b">
    <rect x="738" y="458" width="7" height="7" rx="1.5" transform="rotate(40 741 461)" fill="#d9702f"/>
    <rect x="668" y="446" width="6" height="6" rx="1.5" transform="rotate(12 671 449)" fill="#f0a849"/>
  </g>

  <!-- Armed Hero Mauler Juggernaut -->
  <g transform="translate(${mx},${my})">
    <g class="cw-svg-hero-bob">
      <g class="cw-svg-spike-spin">
        <polygon points="${spikesOuter}" fill="#4c4c4c" stroke="#333333" stroke-width="4.4" stroke-linejoin="round"/>
        <polygon points="${spikesInner}" fill="#616161" stroke="#3d3d3d" stroke-width="3.4" stroke-linejoin="round"/>
      </g>
      <g transform="rotate(-48)">
        <g transform="rotate(150)">
          <rect x="42" y="-8" width="40" height="16" rx="2.5" fill="#999999" stroke="#6e6e6e" stroke-width="3.8"/>
          <circle cx="52" cy="0" r="15" fill="#a8a8a8" stroke="#6e6e6e" stroke-width="3.8"/>
          <circle cx="52" cy="0" r="5.5" fill="#c278ff"/>
        </g>
        <g transform="rotate(-150)">
          <rect x="42" y="-8" width="40" height="16" rx="2.5" fill="#999999" stroke="#6e6e6e" stroke-width="3.8"/>
          <circle cx="52" cy="0" r="15" fill="#a8a8a8" stroke="#6e6e6e" stroke-width="3.8"/>
          <circle cx="52" cy="0" r="5.5" fill="#c278ff"/>
        </g>
        <g transform="rotate(50)">
          <polygon points="35,-10.5 92,-17 92,17 35,10.5" fill="#999999" stroke="#6e6e6e" stroke-width="4.4" stroke-linejoin="round"/>
        </g>
        <g transform="rotate(-50)">
          <polygon points="35,-10.5 92,-17 92,17 35,10.5" fill="#999999" stroke="#6e6e6e" stroke-width="4.4" stroke-linejoin="round"/>
        </g>
        <g transform="rotate(26)">
          <polygon points="35,-13.5 95,-23 95,23 35,13.5" fill="#a8a8a8" stroke="#6e6e6e" stroke-width="4.6" stroke-linejoin="round"/>
          <rect x="64" y="-11" width="11" height="22" rx="2" fill="#828282" stroke="#5e5e5e" stroke-width="2.4"/>
        </g>
        <g transform="rotate(-26)">
          <polygon points="35,-13.5 95,-23 95,23 35,13.5" fill="#a8a8a8" stroke="#6e6e6e" stroke-width="4.6" stroke-linejoin="round"/>
          <rect x="64" y="-11" width="11" height="22" rx="2" fill="#828282" stroke="#5e5e5e" stroke-width="2.4"/>
        </g>
        <rect x="33" y="-23" width="80" height="46" rx="4" fill="#999999" stroke="#6e6e6e" stroke-width="5"/>
        <rect x="56" y="-14" width="23" height="28" rx="3" fill="#7c4ac2" stroke="#4f2f7d" stroke-width="3"/>
        <rect x="88" y="-24.5" width="15" height="49" rx="3" fill="#c278ff" stroke="#7c4ac2" stroke-width="3.8"/>
        <circle r="62" fill="#00b2e1" stroke="#0085a8" stroke-width="6.6"/>
        <circle r="52" fill="none" stroke="#36ccf2" stroke-width="2.6" opacity="0.65"/>
        ${coreEmblemSvg("mauler", 62)}
      </g>
    </g>
  </g>
</svg>`;
}

/** Recessed First Forge iron casting bay cradle (from firstforgeLandmarks.ts moldFlask + castingTable). */
function foundryMoldBay(
    x: number,
    y: number,
    rotDeg: number,
    accentRim: string,
    innerFloor: string,
    extra: string,
): string {
    return `<g transform="translate(${x},${y})">
    <g transform="rotate(${rotDeg})">
      <rect x="-64" y="-56" width="128" height="112" rx="10" fill="#2e2826" stroke="#241a16" stroke-width="3.5"/>
      <rect x="-56" y="-48" width="112" height="96" rx="7" fill="#514945"/>
      <rect x="-46" y="-38" width="92" height="76" rx="5" fill="${innerFloor}" stroke="${accentRim}" stroke-width="2.6"/>
      <!-- Corner alignment pins & clamping lugs -->
      <circle cx="-51" cy="-43" r="3.6" fill="#7c726c"/><circle cx="51" cy="-43" r="3.6" fill="#7c726c"/>
      <circle cx="-51" cy="43" r="3.6" fill="#7c726c"/><circle cx="51" cy="43" r="3.6" fill="#7c726c"/>
      <rect x="-68" y="-12" width="8" height="24" rx="2" fill="#665d58"/>
      <rect x="60" y="-12" width="8" height="24" rx="2" fill="#665d58"/>
    </g>
    ${extra}
  </g>`;
}

/**
 * Banner 3: Stellar Core Warp — Authentic First Forge Prototype Vault & Crucible Ring (原炉·原模库) Diorama.
 * Zero cheap UI org-chart diagrams or floating pill stickers!
 * Palette & landmarks directly match firstforgeLandmarks.ts, forgeHeart.ts & beaconArt.ts:
 * kiln-stone floor (#7c736d), cast-iron walls & brick courses (#443934/#5c534d), narrow-gauge gantry rails,
 * monumental 4-petal cracked bronze Crucible Hearth (#4e3e29..#b79b73), 4 animated molten pouring channels
 * (#d9602b/#ffa53a/#ffe07a), rotating Cold Furnace Lamp fan beams, swinging ladle-crane arm, rising embers,
 * and all 5 Standard 5★ Cores stationed organically as armed units inside physical foundry casting bays.
 */
function buildStandardBannerSvg(_labels?: BannerArtLabels): string {
    const cx = 636;
    const cy = 296;

    // Narrow-gauge iron gantry rails curving along the west foundry corridor (for desktop & mobile continuity)
    const railSleepers: string[] = [];
    for (let i = 0; i < 14; i++) {
        const y = 40 + i * 40;
        const x = 352 + Math.sin(i * 0.35) * 10;
        railSleepers.push(`<rect x="${r2(x - 24)}" y="${r2(y - 4)}" width="48" height="8" rx="1.5" fill="#3c2820"/>`);
    }

    // 4 Monumental Curved Cast-Bronze Furnace Petals (炉瓣外壳, from firstforgeLandmarks.ts bossFurnaceCore & crucibleRing)
    const furnacePetals = [0, 90, 180, 270]
        .map((base) => {
            const dDeep = arcPlatePath(0, 0, 76, 126, base - 37, base + 37);
            const dMid = arcPlatePath(0, 0, 84, 118, base - 33, base + 33);
            const dPale = arcPlatePath(0, 0, 94, 108, base - 27, base + 27);
            const ribs = [-18, 0, 18]
                .map((off) => {
                    const a = ((base + off) * Math.PI) / 180;
                    return `<line x1="${r2(Math.cos(a) * 80)}" y1="${r2(Math.sin(a) * 80)}" x2="${r2(Math.cos(a) * 122)}" y2="${r2(Math.sin(a) * 122)}" stroke="#4e3e29" stroke-width="5"/>`;
                })
                .join("");
            const rivets = [-24, 24]
                .map((off) => {
                    const a = ((base + off) * Math.PI) / 180;
                    return `<circle cx="${r2(Math.cos(a) * 101)}" cy="${r2(Math.sin(a) * 101)}" r="3.4" fill="#b79b73"/>`;
                })
                .join("");
            return (
                `<path d="${dDeep}" fill="#4e3e29" stroke="#2e2826" stroke-width="3.6" stroke-linejoin="round"/>` +
                `<path d="${dMid}" fill="#886f4d"/>` +
                `<path d="${dPale}" fill="#9f845e"/>` +
                ribs +
                rivets
            );
        })
        .join("");

    // 4 Cardinal Molten Pouring Channels (四条浇道) feeding the central Crucible Hearth
    const moltenChannels = [0, 90, 180, 270]
        .map(
            (deg) =>
                `<g transform="rotate(${deg})">` +
                `<rect x="116" y="-22" width="168" height="44" fill="#4e3e29" stroke="#2e2826" stroke-width="3.2"/>` +
                `<rect x="116" y="-15" width="168" height="30" fill="#6c573b"/>` +
                `<rect x="116" y="-9.5" width="168" height="19" fill="#d9602b"/>` +
                `<rect x="116" y="-5" width="168" height="10" fill="#ffa53a"/>` +
                `<line class="cw-svg-molten-flow" x1="278" y1="0" x2="118" y2="0" stroke="#ffe07a" stroke-width="4.2" stroke-dasharray="16 20" stroke-linecap="round"/>` +
                // Cross expansion ribs across the pouring runner
                `<rect x="166" y="-19" width="7" height="38" fill="#4e3e29"/>` +
                `<rect x="224" y="-19" width="7" height="38" fill="#4e3e29"/>` +
                `</g>`,
        )
        .join("");

    // 6 sluice-valve spokes on upper-right foundry wall island (northGate)
    const valveSpokes: string[] = [];
    for (let i = 0; i < 6; i++) {
        const a = (i * TAU) / 6;
        valveSpokes.push(`M0 0L${r2(Math.cos(a) * 28)} ${r2(Math.sin(a) * 28)}`);
    }

    // 12-tooth dark spike collar for Scorpion
    const scorpSpikes = starPoints(0, 0, 36, 0.78, 12, 15);

    return `<svg class="cw-art-svg" viewBox="0 0 840 600" preserveAspectRatio="xMaxYMid slice" aria-hidden="true" focusable="false">
  <!-- First Forge matte kiln-stone foundry floor (#7c736d) + weathered hearth slabs -->
  <rect width="840" height="600" fill="#7c736d"/>
  <polygon points="180,0 440,0 440,600 180,600" fill="#736a64"/>
  <rect x="442" y="14" width="386" height="572" rx="12" fill="#70665f" stroke="#5c534d" stroke-width="4"/>
  ${svgGridLines(840, 600, 44, "rgba(36,26,22,0.09)")}

  <!-- Narrow-Gauge Iron Gantry Rails & Cooled Casting Flask along west foundry floor (castHall / moldYard) -->
  <g>
    ${railSleepers.join("")}
    <path d="M338,16 Q350,296 338,586" fill="none" stroke="#2e2826" stroke-width="8"/>
    <path d="M338,16 Q350,296 338,586" fill="none" stroke="#7c726c" stroke-width="3.2"/>
    <path d="M368,16 Q380,296 368,586" fill="none" stroke="#2e2826" stroke-width="8"/>
    <path d="M368,16 Q380,296 368,586" fill="none" stroke="#7c726c" stroke-width="3.2"/>
    <!-- Recessed cooled spare mold flask beside the rail -->
    <g transform="translate(262,286) rotate(4)">
      <rect x="-42" y="-32" width="84" height="64" rx="4" fill="#2e2826"/>
      <rect x="-36" y="-26" width="72" height="52" rx="3" fill="#514945"/>
      <rect x="-27" y="-18" width="54" height="36" rx="2" fill="#453d38"/>
      <circle cx="0" cy="0" r="12" fill="#5c534d"/>
    </g>
  </g>

  <!-- Monumental 12-Sided Cast-Bronze Crucible Floor Deck & 4 Cardinal Molten Pouring Channels -->
  <g transform="translate(${cx},${cy})">
    <polygon points="${polyPoints(0, 0, 224, 12, 15)}" fill="#4e3e29" stroke="#2e2826" stroke-width="5" stroke-linejoin="round"/>
    <polygon points="${polyPoints(0, 0, 212, 12, 15)}" fill="#6c573b"/>
    <circle r="196" fill="#886f4d" stroke="#5c534d" stroke-width="3.5"/>
    <circle r="168" fill="#7c6546" stroke="#6c573b" stroke-width="3"/>

    <!-- Subtle rotating Cold Furnace Lamp Beacon Fan Light sweeping across the foundry floor (beaconArt.ts) -->
    <g class="cw-svg-spin-slow" opacity="0.16">
      <path d="M0,0 L-62,-196 A206,206 0 0,1 62,-196 Z" fill="#ffe28a"/>
      <path d="M0,0 L62,196 A206,206 0 0,1 -62,196 Z" fill="#ffe28a"/>
    </g>

    <!-- 4 Cardinal Molten Pouring Channels (N, E, S, W) -->
    ${moltenChannels}

    <!-- 4 Diagonal Glowing Fracture Fissures beneath the bronze petals -->
    <g class="cw-svg-lava-pulse" stroke="#ffa53a" stroke-width="4.2" stroke-linecap="round">
      <line x1="-108" y1="-108" x2="-48" y2="-48"/>
      <line x1="108" y1="-108" x2="48" y2="-48"/>
      <line x1="-108" y1="108" x2="-48" y2="48"/>
      <line x1="108" y1="108" x2="48" y2="48"/>
    </g>

    <!-- 4 Curved Cast-Bronze Crucible Furnace Petals (炉瓣外壳) -->
    ${furnacePetals}

    <!-- Central Sunken Bronze Hearth Turntable -->
    <circle r="76" fill="#2e2826" stroke="#4e3e29" stroke-width="4.5"/>
    <circle r="66" fill="#3e3734" stroke="#ffa53a" stroke-width="2.6" stroke-dasharray="14 8"/>
    <polygon points="${polyPoints(0, 0, 56, 8, 22.5)}" fill="#514945" stroke="#886f4d" stroke-width="2.8"/>
  </g>

  <!-- Flanking Prototype Vault Foundry Casting Bays (4 Diagonal Alcoves — Zero Cheap Text Pills!) -->
  <!-- 1. Upper-Left Bay: Siren (Cryo-Quenched Forge Cradle) -->
  ${foundryMoldBay(
      502,
      158,
      -8,
      "#7be0f2",
      "#3b4a57",
      `<g class="cw-svg-float-a">
        <g class="cw-svg-spin-slow" opacity="0.55">
          <polygon points="${starPoints(0, 0, 46, 0.72, 6, 0)}" fill="none" stroke="#c7dce8" stroke-width="2.2" stroke-dasharray="8 6"/>
        </g>
        <g transform="rotate(-24)">
          <rect x="14" y="-8" width="35" height="16" rx="2.5" fill="#8ed6ea" stroke="#538b9c" stroke-width="3.4"/>
          <rect x="10" y="-19.5" width="30" height="9.5" rx="2" fill="#8ed6ea" stroke="#538b9c" stroke-width="3"/>
          <rect x="10" y="10" width="30" height="9.5" rx="2" fill="#8ed6ea" stroke="#538b9c" stroke-width="3"/>
          <circle r="29" fill="#00b2e1" stroke="#0085a8" stroke-width="4.6"/>
          <circle r="23" fill="none" stroke="#36ccf2" stroke-width="1.8" opacity="0.6"/>
          ${coreEmblemSvg("siren", 29)}
        </g>
      </g>`,
  )}

  <!-- 2. Upper-Right Bay: Ravana (Tempered Bronze Assault Cradle + Subtle Phase Echo) -->
  ${foundryMoldBay(
      764,
      158,
      8,
      "#ff9f38",
      "#473d36",
      `<g class="cw-svg-float-b">
        <circle class="cw-svg-pulse-ring" r="44" fill="none" stroke="#ff9f38" stroke-width="2.4" stroke-dasharray="12 8"/>
        <g transform="rotate(-156)">
          <polygon points="12,-8.5 46,-15 46,15 12,8.5" fill="#999999" stroke="#6e6e6e" stroke-width="3.5" stroke-linejoin="round"/>
          <polygon points="10,-16 38,-23 38,-8.5 10,-9.5" fill="#a8a8a8" stroke="#6e6e6e" stroke-width="3" stroke-linejoin="round"/>
          <polygon points="10,9.5 38,8.5 38,23 10,16" fill="#a8a8a8" stroke="#6e6e6e" stroke-width="3" stroke-linejoin="round"/>
          <circle r="29" fill="#00b2e1" stroke="#0085a8" stroke-width="4.6"/>
          <circle r="23" fill="none" stroke="#36ccf2" stroke-width="1.8" opacity="0.6"/>
          ${coreEmblemSvg("ravana", 29)}
        </g>
      </g>`,
  )}

  <!-- 3. Lower-Left Bay: Scorpion (Shadowed Service Trench Cradle + Spiked Rim) -->
  ${foundryMoldBay(
      504,
      436,
      8,
      "#3ee68a",
      "#323d39",
      `<g class="cw-svg-float-b">
        <g transform="rotate(-22)">
          <polygon points="${scorpSpikes}" fill="#4c4c4c" stroke="#333333" stroke-width="3" stroke-linejoin="round"/>
          <polygon points="14,-10 46,-15 46,15 14,10" fill="#999999" stroke="#6e6e6e" stroke-width="3.4" stroke-linejoin="round"/>
          <rect x="11" y="-19.5" width="27" height="9" rx="2" fill="#76b864" stroke="#4f7d43" stroke-width="2.8"/>
          <rect x="11" y="10.5" width="27" height="9" rx="2" fill="#76b864" stroke="#4f7d43" stroke-width="2.8"/>
          <circle r="28" fill="#00b2e1" stroke="#0085a8" stroke-width="4.5"/>
          <circle r="22" fill="none" stroke="#36ccf2" stroke-width="1.8" opacity="0.6"/>
          ${coreEmblemSvg("scorpion", 28)}
        </g>
      </g>`,
  )}

  <!-- 4. Lower-Right Bay: Nuo (Brass Harmonic Cradle + Orbiting Companion Drone!) -->
  ${foundryMoldBay(
      760,
      436,
      -8,
      "#ffe869",
      "#454035",
      `<g class="cw-svg-float-a">
        <g class="cw-svg-orbit">
          <circle r="44" fill="none" stroke="#ffe869" stroke-width="2" stroke-dasharray="10 10" opacity="0.62"/>
          <!-- Orbiting Nuo Companion Drone (伴飞浮游炮) -->
          <g transform="translate(44,0)">
            <polygon points="${polyPoints(0, 0, 9.5, 4, 45)}" fill="#ffe869" stroke="#bf9f38" stroke-width="2.4" stroke-linejoin="round"/>
            <circle r="3.5" fill="#ffffff"/>
          </g>
        </g>
        <g transform="rotate(-158)">
          <rect x="12" y="-7.5" width="36" height="15" rx="2.5" fill="#999999" stroke="#6e6e6e" stroke-width="3.4"/>
          <rect x="10" y="-18.5" width="30" height="9" rx="2" fill="#7be0f2" stroke="#4f99a8" stroke-width="2.8"/>
          <rect x="10" y="9.5" width="30" height="9" rx="2" fill="#7be0f2" stroke="#4f99a8" stroke-width="2.8"/>
          <circle r="28" fill="#00b2e1" stroke="#0085a8" stroke-width="4.5"/>
          <circle r="22" fill="none" stroke="#36ccf2" stroke-width="1.8" opacity="0.6"/>
          ${coreEmblemSvg("nuo", 28)}
        </g>
      </g>`,
  )}

  <!-- Centerpiece Foreground Hero: Behemoth (Heavy Siege Artillery on Crucible Turntable) -->
  <g transform="translate(${cx},${cy})">
    <g class="cw-svg-hero-bob">
      <g transform="rotate(-32)">
        <rect x="-56" y="-8" width="24" height="16" rx="2.5" fill="#888888" stroke="#5e5e5e" stroke-width="3.5"/>
        <g transform="rotate(115)">
          <rect x="26" y="-6.5" width="29" height="13" rx="2" fill="#999999" stroke="#6b6b6b" stroke-width="3.4"/>
          <circle cx="35" cy="0" r="11" fill="#b0b0b0" stroke="#6b6b6b" stroke-width="3.4"/>
        </g>
        <g transform="rotate(-115)">
          <rect x="26" y="-6.5" width="29" height="13" rx="2" fill="#999999" stroke="#6b6b6b" stroke-width="3.4"/>
          <circle cx="35" cy="0" r="11" fill="#b0b0b0" stroke="#6b6b6b" stroke-width="3.4"/>
        </g>
        <rect x="22" y="-30" width="44" height="14.5" rx="2.5" fill="#999999" stroke="#6b6b6b" stroke-width="4"/>
        <rect x="22" y="15.5" width="44" height="14.5" rx="2.5" fill="#999999" stroke="#6b6b6b" stroke-width="4"/>
        <rect x="24" y="-17.5" width="54" height="35" rx="3.5" fill="#a8a8a8" stroke="#6b6b6b" stroke-width="4.6"/>
        <rect x="62" y="-19.5" width="12" height="39" rx="2.5" fill="#ffe869" stroke="#c6861c" stroke-width="3.6"/>
        <circle r="44" fill="#00b2e1" stroke="#0085a8" stroke-width="5.8"/>
        <circle r="36" fill="none" stroke="#36ccf2" stroke-width="2.4" opacity="0.65"/>
        ${coreEmblemSvg("behemoth", 44)}
      </g>
    </g>
  </g>

  <!-- First Forge Cast-Iron Walls + Sluice-Valve Wheel (top-right) & Swinging Ladle-Crane (bottom-right) -->
  <g>
    <polygon points="738,-10 850,-10 850,82 778,82 738,42" fill="#514945" stroke="#2e2826" stroke-width="7" stroke-linejoin="round"/>
    <g transform="translate(804,36)">
      <polygon points="${polyPoints(0, 0, 34, 8, 22.5)}" fill="#4e3e29" stroke="#2e2826" stroke-width="3.6" stroke-linejoin="round"/>
      <circle r="27" fill="#886f4d"/>
      <g class="cw-svg-spin-slow">
        <path d="${valveSpokes.join(" ")}" stroke="#3e3734" stroke-width="4.2" stroke-linecap="round"/>
      </g>
      <circle r="9" fill="#b79b73" stroke="#4e3e29" stroke-width="2.5"/>
    </g>
  </g>
  <g>
    <polygon points="732,610 850,610 850,502 774,502 732,544" fill="#514945" stroke="#2e2826" stroke-width="7" stroke-linejoin="round"/>
    <g transform="translate(802,554)">
      <polygon points="${polyPoints(0, 0, 36, 8, 22.5)}" fill="#2e2826"/>
      <circle r="28" fill="#514945" stroke="#3e3734" stroke-width="3"/>
      <g class="cw-svg-crane-sway">
        <rect x="-76" y="-7" width="84" height="14" rx="3" fill="#7a5646" stroke="#2e2826" stroke-width="3"/>
        <circle cx="-68" cy="0" r="9" fill="#886f4d" stroke="#2e2826" stroke-width="2.5"/>
      </g>
      <circle r="13" fill="#6c573b" stroke="#2e2826" stroke-width="3"/>
      <circle r="5.5" fill="#2e2826"/>
    </g>
  </g>

  <!-- Rising Warm First Forge Embers floating softly across the Crucible Hall -->
  <g class="cw-svg-ember-a">
    <rect x="572" y="216" width="7" height="7" rx="1.5" transform="rotate(20 575 219)" fill="#ffe07a"/>
    <rect x="698" y="368" width="7" height="7" rx="1.5" transform="rotate(-18 701 371)" fill="#ffa53a"/>
    <rect x="434" y="310" width="6" height="6" rx="1.5" transform="rotate(35 437 313)" fill="#ffe07a"/>
  </g>
  <g class="cw-svg-ember-b">
    <rect x="684" y="220" width="6" height="6" rx="1.5" transform="rotate(42 687 223)" fill="#ffa53a"/>
    <rect x="568" y="388" width="7" height="7" rx="1.5" transform="rotate(14 571 391)" fill="#ffe07a"/>
    <rect x="810" y="286" width="6" height="6" rx="1.5" transform="rotate(-28 813 289)" fill="#d9602b"/>
  </g>
</svg>`;
}

/** Returns a pure flat-vector CoreTank in-game map diorama SVG illustration for the given banner. */
export function buildWarpBannerSvg(banner: WarpBannerId, labels?: BannerArtLabels): string {
    if (banner === "condor") return buildCondorBannerSvg();
    if (banner === "mauler") return buildMaulerBannerSvg();
    return buildStandardBannerSvg(labels);
}

/** Pure flat-vector rotating sunburst crest + shockwave ripple behind Spotlight Reveal card. */
export function buildSpotlightCrestSvg(stars: 3 | 4 | 5): string {
    const rayCount = stars === 5 ? 16 : stars === 4 ? 10 : 6;
    const fill = stars === 5 ? "#ffe869" : stars === 4 ? "#ff2b75" : "#1fdbde";
    const stroke = stars === 5 ? "#c6861c" : stars === 4 ? "#cf235f" : "#19b1b4";
    const accent = stars === 5 ? "#f5a623" : stars === 4 ? "#9a65d8" : "#5a9fdb";

    const rays: string[] = [];
    for (let i = 0; i < rayCount; i++) {
        const a = (i * TAU) / rayCount;
        const spread = stars === 5 ? 0.095 : 0.13;
        const rIn = 80;
        const rOut = i % 2 === 0 ? 248 : 196;
        const x0 = r2(Math.cos(a - spread) * rIn);
        const y0 = r2(Math.sin(a - spread) * rIn);
        const x1 = r2(Math.cos(a) * rOut);
        const y1 = r2(Math.sin(a) * rOut);
        const x2 = r2(Math.cos(a + spread) * rIn);
        const y2 = r2(Math.sin(a + spread) * rIn);
        rays.push(
            `<polygon points="${x0},${y0} ${x1},${y1} ${x2},${y2}" fill="${i % 2 === 0 ? fill : accent}" stroke="${stroke}" stroke-width="3" stroke-linejoin="round" opacity="${i % 2 === 0 ? "0.46" : "0.28"}"/>`,
        );
    }

    const confetti =
        stars === 5
            ? [
                  `<polygon points="${polyPoints(-206, -140, 14, 4, 24)}" fill="#ffe869" stroke="#c6861c" stroke-width="3"/>`,
                  `<polygon points="${polyPoints(212, -118, 13, 3, -15)}" fill="#f5a623" stroke="#c6861c" stroke-width="3"/>`,
                  `<polygon points="${polyPoints(-218, 120, 13, 5, 12)}" fill="#7be0f2" stroke="#4f99a8" stroke-width="3"/>`,
                  `<polygon points="${polyPoints(204, 136, 15, 4, 42)}" fill="#ffe869" stroke="#c6861c" stroke-width="3"/>`,
                  `<polygon points="${starPoints(-168, -22, 12, 0.35, 4, 0)}" fill="#ffffff" stroke="#c6861c" stroke-width="2.2"/>`,
                  `<polygon points="${starPoints(178, 18, 13, 0.35, 4, 0)}" fill="#ffe869" stroke="#c6861c" stroke-width="2.2"/>`,
              ].join("")
            : stars === 4
              ? [
                    `<polygon points="${polyPoints(-198, -116, 12, 4, 18)}" fill="#ff2b75" stroke="#cf235f" stroke-width="3"/>`,
                    `<polygon points="${polyPoints(202, 118, 12, 5, 22)}" fill="#9a65d8" stroke="#7d52af" stroke-width="3"/>`,
                    `<polygon points="${starPoints(172, -104, 10, 0.35, 4, 0)}" fill="#ff8fb8" stroke="#cf235f" stroke-width="2"/>`,
                ].join("")
              : `<polygon points="${polyPoints(-192, -100, 10, 4, 20)}" fill="#1fdbde" stroke="#19b1b4" stroke-width="2.8"/>`;

    return `<svg class="cw-spot-crest" viewBox="-270 -270 540 540" aria-hidden="true" focusable="false">
  <circle class="cw-spot-ripple" r="175" fill="none" stroke="${fill}" stroke-width="8"/>
  <g class="cw-svg-spin-slow">
    ${rays.join("")}
    <circle r="168" fill="none" stroke="${fill}" stroke-width="3.6" stroke-dasharray="16 12" opacity="0.54"/>
  </g>
  <g class="cw-svg-spin-rev-slow">
    <polygon points="${polyPoints(0, 0, 138, 8, 22.5)}" fill="none" stroke="${stroke}" stroke-width="4.2" opacity="0.6"/>
  </g>
  <g class="cw-svg-float-a">${confetti}</g>
</svg>`;
}

function drawFlatStar(
    ctx: CanvasRenderingContext2D,
    cx: number,
    cy: number,
    r: number,
    rot: number,
    fill: string,
    stroke: string,
    lineW: number,
): void {
    ctx.save();
    ctx.lineJoin = "round";
    ctx.beginPath();
    for (let i = 0; i < 10; i++) {
        const a = rot + (i * Math.PI) / 5 - Math.PI / 2;
        const rad = i % 2 === 0 ? r : r * 0.44;
        const px = cx + Math.cos(a) * rad;
        const py = cy + Math.sin(a) * rad;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.fillStyle = fill;
    ctx.fill();
    ctx.strokeStyle = stroke;
    ctx.lineWidth = lineW;
    ctx.stroke();
    ctx.restore();
}

function drawOctagon(
    ctx: CanvasRenderingContext2D,
    cx: number,
    cy: number,
    r: number,
    rot: number,
    outerStroke: string,
    innerStroke: string,
    lineW: number,
): void {
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(rot);
    ctx.lineJoin = "round";
    ctx.beginPath();
    for (let i = 0; i < 8; i++) {
        const a = (i * Math.PI) / 4;
        const px = Math.cos(a) * r;
        const py = Math.sin(a) * r;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.strokeStyle = outerStroke;
    ctx.lineWidth = lineW + 4.5;
    ctx.stroke();
    ctx.strokeStyle = innerStroke;
    ctx.lineWidth = lineW;
    ctx.stroke();
    ctx.restore();
}

/**
 * Theatrical 4-phase flat-vector CoreTank Astral Warp Gate Ceremony (zero blur/gradients):
 * - 0.00..0.28: 4 beveled armored Warp Gate Iris Shutters slide open + Cyan lock-on reticle
 * - 0.28..0.62: Inward shard charge + Rarity Breakthrough Escalation (3★ Cyan -> 4★ Magenta -> 5★ Gold starburst & shake!)
 * - 0.62..0.88: High-speed 8-ring octagonal Warp Tunnel + 28 speed-streaks + flying CoreTank shapes
 * - 0.88..1.00: Expanding 8-point aperture flash into Spotlight Reveal
 */
export function paintWarpTunnelCeremony(
    ctx: CanvasRenderingContext2D,
    w: number,
    h: number,
    progress: number,
    maxStars: 3 | 4 | 5,
): void {
    ctx.save();
    const p = Math.max(0, Math.min(1, progress));
    const minDim = Math.min(w, h);
    const diag = Math.hypot(w, h) * 0.62;

    let activeTier: 3 | 4 | 5 = 3;
    if (maxStars >= 4 && p >= 0.34) activeTier = 4;
    if (maxStars === 5 && p >= 0.5) activeTier = 5;

    let shakeX = 0;
    let shakeY = 0;
    if (maxStars >= 4 && p >= 0.34 && p < 0.42) {
        const k = (1 - (p - 0.34) / 0.08) * 5;
        shakeX = Math.sin(p * 260) * k;
        shakeY = Math.cos(p * 210) * k;
    } else if (maxStars === 5 && p >= 0.5 && p < 0.62) {
        const k = (1 - (p - 0.5) / 0.12) * 9;
        shakeX = Math.sin(p * 320) * k;
        shakeY = Math.cos(p * 270) * k;
    }

    const cx = w * 0.5 + shakeX;
    const cy = h * 0.49 + shakeY;

    const palette =
        activeTier === 5
            ? { fill: "#ffe869", stroke: "#c6861c", accent: "#f5a623", bg: "#292f3a", lane: "#323947" }
            : activeTier === 4
              ? { fill: "#ff2b75", stroke: "#b81e54", accent: "#9a65d8", bg: "#272a36", lane: "#303444" }
              : { fill: "#1fdbde", stroke: "#19b1b4", accent: "#5a9fdb", bg: "#252c35", lane: "#2d3642" };

    // 1. Flat CoreTank backdrop + diagonal speed strata + world grid
    ctx.fillStyle = palette.bg;
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = palette.lane;
    ctx.beginPath();
    ctx.moveTo(0, h * 0.72);
    ctx.lineTo(w, h * 0.14);
    ctx.lineTo(w, h * 0.54);
    ctx.lineTo(0, h * 1.1);
    ctx.closePath();
    ctx.fill();

    ctx.strokeStyle = "rgba(0, 0, 0, 0.15)";
    ctx.lineWidth = 1.3;
    const step = 44;
    ctx.beginPath();
    for (let x = Math.round((w % step) * 0.5); x < w; x += step) {
        ctx.moveTo(x, 0);
        ctx.lineTo(x, h);
    }
    for (let y = Math.round((h % step) * 0.5); y < h; y += step) {
        ctx.moveTo(0, y);
        ctx.lineTo(w, y);
    }
    ctx.stroke();

    // 2. 5★ Breakthrough Radiant 16-Ray Prism Sunburst behind the tunnel
    if (activeTier === 5) {
        const burstAlpha = Math.min(0.28, ((p - 0.5) / 0.14) * 0.28);
        ctx.save();
        ctx.translate(cx, cy);
        ctx.rotate(p * 1.1);
        ctx.globalAlpha = burstAlpha;
        for (let i = 0; i < 16; i++) {
            const a = (i * TAU) / 16;
            ctx.beginPath();
            ctx.moveTo(0, 0);
            ctx.lineTo(Math.cos(a - 0.06) * diag, Math.sin(a - 0.06) * diag);
            ctx.lineTo(Math.cos(a + 0.06) * diag, Math.sin(a + 0.06) * diag);
            ctx.closePath();
            ctx.fillStyle = i % 2 === 0 ? "#ffe869" : "#f5a623";
            ctx.fill();
        }
        ctx.restore();
    }

    // 3. Radial flat speed-streaks rushing outward
    const streakCount = activeTier === 5 ? 28 : activeTier === 4 ? 20 : 14;
    for (let i = 0; i < streakCount; i++) {
        const a = (i * TAU) / streakCount + p * 0.52;
        const phase = (p * 2.5 + i * 0.13) % 1;
        const r0 = 26 + Math.pow(phase, 1.85) * diag * 0.74;
        const len = 30 + phase * minDim * 0.28;
        ctx.beginPath();
        ctx.moveTo(cx + Math.cos(a) * r0, cy + Math.sin(a) * r0);
        ctx.lineTo(cx + Math.cos(a) * (r0 + len), cy + Math.sin(a) * (r0 + len));
        ctx.strokeStyle = i % 3 === 0 ? "#ffffff" : i % 2 === 0 ? palette.fill : palette.accent;
        ctx.lineWidth = i % 2 === 0 ? 4.4 : 2.8;
        ctx.lineCap = "round";
        ctx.stroke();
    }

    // 4. Nested accelerating 8-Ring Octagonal Warp Gate Tunnel
    const ringCount = 8;
    for (let g = 0; g < ringCount; g++) {
        const gp = (p * 2.1 + g / ringCount) % 1;
        const rad = 16 + Math.pow(gp, 2.3) * diag;
        const dir = g % 2 === 0 ? 1 : -1;
        const col = gp > 0.3 ? (g % 2 === 0 ? palette.fill : palette.accent) : "#5d6570";
        drawOctagon(ctx, cx, cy, rad, p * 1.45 * dir + g * 0.2, "#1b1f24", col, 3.6 + gp * 2.6);
    }

    // 5. Inward Converging Energy Shards during Charge (0.05..0.55)
    if (p < 0.58) {
        const chargeProg = Math.min(1, p / 0.52);
        for (let i = 0; i < 12; i++) {
            const a = (i * TAU) / 12 + p * 2.2;
            const d = (1 - chargeProg) * minDim * 0.48 + 20;
            const px = cx + Math.cos(a) * d;
            const py = cy + Math.sin(a) * d;
            ctx.save();
            ctx.translate(px, py);
            ctx.rotate(a);
            ctx.fillStyle = i % 2 === 0 ? palette.fill : "#ffffff";
            ctx.strokeStyle = palette.stroke;
            ctx.lineWidth = 2.4;
            ctx.beginPath();
            ctx.moveTo(11, 0);
            ctx.lineTo(0, 5.5);
            ctx.lineTo(-11, 0);
            ctx.lineTo(0, -5.5);
            ctx.closePath();
            ctx.fill();
            ctx.stroke();
            ctx.restore();
        }
    }

    // 6. Rarity Breakthrough Chromatic Shockwave Rings (Cyan -> Magenta @0.34 -> Gold @0.50)
    const shocks: { t: number; cols: string[] }[] = [];
    if (maxStars >= 4) shocks.push({ t: 0.34, cols: ["#ff2b75", "#9a65d8"] });
    if (maxStars === 5) shocks.push({ t: 0.5, cols: ["#ffe869", "#f5a623", "#ff2b75"] });
    for (const sh of shocks) {
        if (p >= sh.t && p <= sh.t + 0.36) {
            const sp = (p - sh.t) / 0.36;
            const ease = 1 - Math.pow(1 - sp, 3);
            for (let cIdx = 0; cIdx < sh.cols.length; cIdx++) {
                const sr = Math.max(12, 22 + ease * diag * (0.98 - cIdx * 0.14));
                ctx.save();
                ctx.globalAlpha = Math.max(0, 1 - sp);
                ctx.beginPath();
                ctx.arc(cx, cy, sr, 0, TAU);
                ctx.strokeStyle = sh.cols[cIdx];
                ctx.lineWidth = (11 - cIdx * 2.5) * (1 - sp * 0.55);
                ctx.stroke();
                ctx.restore();
            }
        }
    }

    // 7. Streaming CoreTank Polygons & Breakthrough Sparks flying past in perspective
    const polyCount = activeTier === 5 ? 16 : 10;
    for (let k = 0; k < polyCount; k++) {
        const kp = (p * 1.85 + k / polyCount) % 1;
        const ka = k * (TAU / polyCount) + 0.35;
        const dist = 34 + Math.pow(kp, 2.05) * diag * 0.88;
        const px = cx + Math.cos(ka) * dist;
        const py = cy + Math.sin(ka) * dist;
        const sz = 6 + kp * 15;
        const sides = k % 4 === 0 ? 4 : k % 4 === 1 ? 3 : k % 4 === 2 ? 5 : 4;
        const fCol =
            activeTier === 5 && k % 2 === 0
                ? "#ffe869"
                : sides === 4
                  ? "#ffe869"
                  : sides === 3
                    ? "#fc7677"
                    : "#768dfc";
        const sCol =
            activeTier === 5 && k % 2 === 0
                ? "#c6861c"
                : sides === 4
                  ? "#bfae4e"
                  : sides === 3
                    ? "#bd5859"
                    : "#5869bd";
        ctx.save();
        ctx.translate(px, py);
        ctx.rotate(ka + p * 3.8);
        ctx.beginPath();
        for (let v = 0; v < sides; v++) {
            const va = (v * TAU) / sides;
            const vx = Math.cos(va) * sz;
            const vy = Math.sin(va) * sz;
            if (v === 0) ctx.moveTo(vx, vy);
            else ctx.lineTo(vx, vy);
        }
        ctx.closePath();
        ctx.fillStyle = fCol;
        ctx.fill();
        ctx.strokeStyle = sCol;
        ctx.lineWidth = 2.8;
        ctx.lineJoin = "round";
        ctx.stroke();
        ctx.restore();
    }

    // 8. Mechanical Warp Gate Aperture Brackets + Twin Counter-Rotating Core Star Prism
    const gateR = minDim * 0.36;
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(p * 0.55);
    ctx.lineCap = "round";
    for (let q = 0; q < 4; q++) {
        const a0 = q * (Math.PI / 2) + 0.24;
        const a1 = a0 + 0.48;
        ctx.beginPath();
        ctx.arc(0, 0, gateR, a0, a1);
        ctx.strokeStyle = "#1b1f24";
        ctx.lineWidth = 9;
        ctx.stroke();
        ctx.strokeStyle = palette.fill;
        ctx.lineWidth = 4;
        ctx.stroke();
    }
    ctx.restore();

    const ignite = Math.max(0, (p - 0.3) / 0.7);
    const pulse = 1 + Math.sin(p * Math.PI * 12) * 0.07;
    const starR = (26 + Math.pow(ignite, 2.3) * minDim * 0.42) * pulse;
    drawFlatStar(ctx, cx, cy, starR * 1.24, -p * 1.8, palette.accent, "#1b1f24", Math.max(3.5, starR * 0.07));
    drawFlatStar(ctx, cx, cy, starR, p * 2.6, palette.fill, palette.stroke, Math.max(3.5, starR * 0.08));
    drawFlatStar(ctx, cx, cy, starR * 0.46, -p * 3.2, "#ffffff", palette.stroke, Math.max(2.2, starR * 0.04));

    // 9. Opening 4 Armored Warp Gate Iris Shutters (0.00..0.30)
    if (p < 0.32) {
        const openEase = 1 - Math.pow(1 - Math.min(1, p / 0.28), 3);
        const slide = openEase * diag * 0.82;
        const dirs: readonly [number, number][] = [
            [-1, -1],
            [1, -1],
            [1, 1],
            [-1, 1],
        ];
        ctx.save();
        for (const [dx, dy] of dirs) {
            ctx.save();
            ctx.translate(cx + dx * slide, cy + dy * slide);
            ctx.beginPath();
            ctx.moveTo(0, 0);
            ctx.lineTo(dx * w * 0.65, 0);
            ctx.lineTo(dx * w * 0.65, dy * h * 0.65);
            ctx.lineTo(0, dy * h * 0.65);
            ctx.closePath();
            ctx.fillStyle = "#38404a";
            ctx.fill();
            ctx.strokeStyle = "#1b1f24";
            ctx.lineWidth = 6;
            ctx.stroke();
            ctx.beginPath();
            ctx.moveTo(dx * 22, dy * 10);
            ctx.lineTo(dx * 10, dy * 10);
            ctx.lineTo(dx * 10, dy * 22);
            ctx.strokeStyle = palette.fill;
            ctx.lineWidth = 4;
            ctx.stroke();
            ctx.restore();
        }
        ctx.restore();
    }

    // 10. Crisp 8-point aperture white-gold reveal flash (0.86..1.00)
    if (p > 0.85) {
        const flash = (p - 0.85) / 0.15;
        ctx.fillStyle =
            activeTier === 5
                ? `rgba(255, 248, 214, ${Math.min(1, flash)})`
                : `rgba(255, 255, 255, ${Math.min(1, flash)})`;
        ctx.fillRect(0, 0, w, h);
    }

    ctx.restore();
}

/** Crisp flat-vector bronze ordnance crate icon for Primal Arsenal Case I (42x42 .cw-rail-emblem). */
export function buildCaseRailIconSvg(): string {
    return [
        `<svg viewBox="0 0 42 42" width="34" height="34" aria-hidden="true">`,
        `<rect x="4" y="8" width="34" height="26" rx="4" fill="#6c573b" stroke="#2e2826" stroke-width="2.8" stroke-linejoin="round"/>`,
        `<rect x="7" y="11" width="28" height="20" rx="2.5" fill="#886f4d" stroke="#4e3e29" stroke-width="2"/>`,
        `<line x1="7" y1="21" x2="35" y2="21" stroke="#2e2826" stroke-width="2.6"/>`,
        `<rect x="15" y="16" width="12" height="10" rx="2" fill="#ffe869" stroke="#8f6b18" stroke-width="2.2"/>`,
        `<circle cx="21" cy="21" r="2.6" fill="#2e2826"/>`,
        `<rect x="10" y="7" width="5" height="5" rx="1" fill="#b79b73" stroke="#4e3e29" stroke-width="1.6"/>`,
        `<rect x="27" y="7" width="5" height="5" rx="1" fill="#b79b73" stroke="#4e3e29" stroke-width="1.6"/>`,
        `<rect x="10" y="30" width="5" height="5" rx="1" fill="#b79b73" stroke="#4e3e29" stroke-width="1.6"/>`,
        `<rect x="27" y="30" width="5" height="5" rx="1" fill="#b79b73" stroke="#4e3e29" stroke-width="1.6"/>`,
        `</svg>`,
    ].join("");
}

/** Miniature flat-vector elemental barrel silhouette resting inside the opened First Forge Ordnance Crate. */
function crateBarrelSvg(
    x: number,
    y: number,
    accent: string,
    accentInk: string,
    style: "ice" | "volt" | "fire" | "water" | "earth" | "grass" | "wind",
): string {
    const tip =
        style === "ice"
            ? `<polygon points="18,-8 31,-4 31,4 18,8" fill="${accent}" stroke="${accentInk}" stroke-width="2.4" stroke-linejoin="round"/>`
            : style === "volt"
              ? `<rect x="11" y="-8.5" width="16" height="4" rx="1.2" fill="${accent}" stroke="${accentInk}" stroke-width="1.8"/><rect x="11" y="4.5" width="16" height="4" rx="1.2" fill="${accent}" stroke="${accentInk}" stroke-width="1.8"/><circle cx="26" cy="0" r="5.2" fill="${accent}" stroke="${accentInk}" stroke-width="1.8"/><circle cx="26" cy="0" r="2.2" fill="#eafffc"/>`
              : style === "fire"
                ? `<rect x="12" y="-8" width="7" height="16" rx="1.2" fill="#ffd447" stroke="#6b4b08" stroke-width="1.8"/><polygon points="19,-8 28,-7 34,0 28,7 19,8" fill="${accent}" stroke="${accentInk}" stroke-width="2.2" stroke-linejoin="round"/><circle cx="24" cy="0" r="2.6" fill="#ffd447"/>`
                : style === "water"
                  ? `<rect x="12" y="-4.5" width="22" height="9" rx="2" fill="${accent}" stroke="${accentInk}" stroke-width="2.2"/><rect x="18" y="-8.5" width="6" height="17" rx="1.5" fill="#b9ecff" stroke="${accentInk}" stroke-width="1.8"/>`
                  : style === "earth"
                    ? `<rect x="15" y="-9.5" width="14" height="19" rx="2" fill="${accent}" stroke="${accentInk}" stroke-width="2.4"/><rect x="27" y="-6.5" width="5" height="13" rx="1" fill="#ffe869" stroke="#8f6b18" stroke-width="1.8"/>`
                    : style === "grass"
                      ? `<polygon points="16,-9 31,-5 22,0 31,5 16,9" fill="${accent}" stroke="${accentInk}" stroke-width="2.2" stroke-linejoin="round"/>`
                      : `<polygon points="14,-9 28,-10 33,0 28,10 14,9" fill="${accent}" stroke="${accentInk}" stroke-width="2.2" stroke-linejoin="round"/>`;
    return [
        `<g transform="translate(${x},${y})">`,
        `<rect x="-26" y="-12" width="62" height="24" rx="3" fill="#231e1c" stroke="#4e3e29" stroke-width="2"/>`,
        // Barrel breech & receiver with gilded FN trim strip
        `<rect x="-21" y="-6.5" width="40" height="13" rx="2" fill="#8b949e" stroke="#444b54" stroke-width="2.4"/>`,
        `<rect x="-15" y="-3.5" width="14" height="7" rx="1.5" fill="#ffe869" stroke="#9e7619" stroke-width="1.6"/>`,
        `<circle cx="-18" cy="0" r="3" fill="${accent}" stroke="${accentInk}" stroke-width="1.5"/>`,
        tip,
        `</g>`,
    ].join("");
}

/**
 * Full-bleed flat-vector in-game map diorama for Primal Arsenal Case I:
 * First Forge Ordnance Vault & Proof Range (原炉外廊 · 军械试射台).
 * Directly shares palette, line weights, architectural landmarks, and battlefield storytelling with
 * buildCondorBannerSvg / buildMaulerBannerSvg / buildStandardBannerSvg:
 * kiln-stone foundry floor (#776f6a), narrow-gauge rail tracks, molten quenching channel (#d9602b/#ffa53a),
 * riveted cast-iron corner bastions with swinging crane & sluice wheel, proof-range target polygons,
 * and an opened heavy bronze ordnance vault crate showcasing all 7 detailed elemental barrels + live test-fire!
 */
export function buildCaseBannerSvg(): string {
    const cx = 602;
    const cy = 342;
    const tx = 758;
    const ty = 152;

    const railSleepers: string[] = [];
    for (let i = 0; i < 12; i++) {
        const t = i / 11;
        const sx = r2(344 + t * 140);
        const sy = r2(560 - t * 520);
        railSleepers.push(
            `<rect x="${r2(sx - 20)}" y="${r2(sy - 4)}" width="40" height="8" rx="1.5" transform="rotate(-75 ${sx} ${sy})" fill="#3c2820"/>`,
        );
    }

    const dialTicks: string[] = [];
    for (let i = 0; i < 16; i++) {
        const a = (i * TAU) / 16;
        const r0 = i % 2 === 0 ? 124 : 130;
        const r1 = 142;
        dialTicks.push(
            `<line x1="${r2(Math.cos(a) * r0)}" y1="${r2(Math.sin(a) * r0)}" x2="${r2(Math.cos(a) * r1)}" y2="${r2(Math.sin(a) * r1)}" stroke="${i % 4 === 0 ? "#ffe869" : "#6c573b"}" stroke-width="${i % 4 === 0 ? 3.4 : 2.2}" stroke-linecap="round"/>`,
        );
    }

    const valveSpokes: string[] = [];
    for (let i = 0; i < 6; i++) {
        const a = (i * TAU) / 6;
        valveSpokes.push(`M0 0L${r2(Math.cos(a) * 26)} ${r2(Math.sin(a) * 26)}`);
    }

    return `<svg class="cw-art-svg" viewBox="0 0 840 600" preserveAspectRatio="xMaxYMid slice" aria-hidden="true" focusable="false">
  <!-- First Forge matte kiln-stone ordnance floor (#776f6a) + weathered proof-bay slabs -->
  <rect width="840" height="600" fill="#776f6a"/>
  <polygon points="180,0 530,0 430,600 180,600" fill="#6f6761"/>
  <polygon points="500,0 840,0 840,290 590,340" fill="#6b625c"/>
  ${svgGridLines(840, 600, 44, "rgba(36,26,22,0.09)")}

  <!-- Narrow-Gauge Ordnance Supply Railway running along the west foundry corridor -->
  <g>
    ${railSleepers.join("")}
    <line x1="330" y1="572" x2="476" y2="28" stroke="#2e2826" stroke-width="8"/>
    <line x1="330" y1="572" x2="476" y2="28" stroke="#857b74" stroke-width="3"/>
    <line x1="360" y1="580" x2="506" y2="36" stroke="#2e2826" stroke-width="8"/>
    <line x1="360" y1="580" x2="506" y2="36" stroke="#857b74" stroke-width="3"/>
  </g>

  <!-- Proof-Range Firing Lane Slab stretching diagonally from Ordnance Turntable to Target Pit -->
  <g transform="translate(680,248) rotate(-50.6)">
    <rect x="-152" y="-44" width="304" height="88" rx="6" fill="#514945" stroke="#2e2826" stroke-width="4.2"/>
    <rect x="-144" y="-36" width="288" height="72" rx="4" fill="#675e59"/>
    <line x1="-130" y1="0" x2="130" y2="0" stroke="#9f845e" stroke-width="3" stroke-dasharray="16 12"/>
    <rect x="-144" y="-42" width="288" height="6" fill="#886f4d"/>
    <rect x="-144" y="36" width="288" height="6" fill="#886f4d"/>
  </g>

  <!-- Molten Alloy Quenching Trough along SE edge (firstforgeLandmarks.ts pouring runner) -->
  <g>
    <path d="M510,590 L618,512 L714,512 L836,418" fill="none" stroke="#4e3e29" stroke-width="36" stroke-linecap="round" stroke-linejoin="round"/>
    <path d="M510,590 L618,512 L714,512 L836,418" fill="none" stroke="#6c573b" stroke-width="24" stroke-linecap="round" stroke-linejoin="round"/>
    <path d="M510,590 L618,512 L714,512 L836,418" fill="none" stroke="#d9602b" stroke-width="15" stroke-linecap="round" stroke-linejoin="round"/>
    <path d="M510,590 L618,512 L714,512 L836,418" fill="none" stroke="#ffa53a" stroke-width="8.5" stroke-linecap="round" stroke-linejoin="round"/>
    <path class="cw-svg-molten-flow" d="M510,590 L618,512 L714,512 L836,418" fill="none" stroke="#ffe07a" stroke-width="4" stroke-dasharray="18 22" stroke-linecap="round" stroke-linejoin="round"/>
  </g>

  <!-- Armored Proof-Range Target Pit & Authentic CoreTank Target Polygons (NE corner) -->
  <g transform="translate(${tx},${ty})">
    <polygon points="${polyPoints(0, 0, 68, 8, 22.5)}" fill="#443934" stroke="#2e2826" stroke-width="4.5" stroke-linejoin="round"/>
    <circle r="54" fill="#59504b" stroke="#886f4d" stroke-width="3"/>
    <circle class="cw-svg-impact" r="46" fill="none" stroke="#ffe869" stroke-width="3.6"/>
    <circle r="38" fill="none" stroke="#b79b73" stroke-width="2.5" stroke-dasharray="10 8"/>
    <!-- Authentic CoreTank Alpha Pentagon + flank Square & Triangle proof targets -->
    <polygon points="${polyPoints(0, 0, 26, 5, -18)}" fill="#768dfc" stroke="#5869bd" stroke-width="4.4" stroke-linejoin="round"/>
    <polygon points="${polyPoints(0, 0, 14, 5, -18)}" fill="#8fa3ff"/>
    <polygon points="${polyPoints(-44, -22, 13, 4, 24)}" fill="#ffe869" stroke="#bfae4e" stroke-width="3.4" stroke-linejoin="round"/>
    <polygon points="${polyPoints(40, 32, 12, 3, -15)}" fill="#fc7677" stroke="#bd5859" stroke-width="3.4" stroke-linejoin="round"/>
    <polygon class="cw-svg-spark-twinkle" points="${starPoints(-24, 18, 11, 0.34, 4, 0)}" fill="#ffe869" stroke="#bf9f38" stroke-width="2"/>
    <polygon class="cw-svg-spark-twinkle" points="${starPoints(26, -24, 9, 0.34, 4, 0)}" fill="#7be0f2" stroke="#4f99a8" stroke-width="1.8"/>
  </g>

  <!-- Cast-Bronze Calibration Turntable beneath the Opened Ordnance Crate -->
  <g transform="translate(${cx},${cy})">
    <polygon points="${polyPoints(0, 0, 162, 12, 15)}" fill="#4e3e29" stroke="#2e2826" stroke-width="5" stroke-linejoin="round"/>
    <polygon points="${polyPoints(0, 0, 152, 12, 15)}" fill="#6c573b"/>
    <circle r="144" fill="#514945" stroke="#886f4d" stroke-width="3.5"/>
    <g class="cw-svg-spin-slow">
      ${dialTicks.join("")}
      <path d="${arcPlatePath(0, 0, 146, 155, -28, 28)}" fill="#ffe869" stroke="#8f6b18" stroke-width="2.6" stroke-linejoin="round"/>
      <path d="${arcPlatePath(0, 0, 146, 155, 152, 208)}" fill="#ffe869" stroke="#8f6b18" stroke-width="2.6" stroke-linejoin="round"/>
    </g>
    <circle r="120" fill="#3e3734" stroke="#2e2826" stroke-width="3.5"/>
  </g>

  <!-- Calibration Laser Tracer & Pulse Rings shooting from Prototype Barrel toward Target Pit -->
  <line x1="${cx}" y1="${cy}" x2="${tx}" y2="${ty}" stroke="#8f6b18" stroke-width="7.5" stroke-linecap="round"/>
  <line class="cw-svg-dash-flow" x1="${cx}" y1="${cy}" x2="${tx}" y2="${ty}" stroke="#ffe869" stroke-width="3.8" stroke-dasharray="16 12" stroke-linecap="round"/>
  <g transform="translate(${cx},${cy}) rotate(-50.6)">
    <g transform="translate(116,0)">
      <g class="cw-svg-sonic-1">
        <path d="M-10,-26 Q14,0 -10,26" fill="none" stroke="#7be0f2" stroke-width="5" stroke-linecap="round"/>
      </g>
    </g>
    <g transform="translate(158,0)">
      <g class="cw-svg-sonic-2">
        <path d="M-8,-20 Q12,0 -8,20" fill="none" stroke="#ffe869" stroke-width="4.4" stroke-linecap="round"/>
      </g>
    </g>
  </g>

  <!-- CENTERPIECE: Opened Armored First Forge Ordnance Vault Crate displaying 7 Real Elemental Barrels -->
  <g transform="translate(${cx},${cy}) rotate(-22)">
    <!-- Twin Slid-Open Heavy Bronze Blast Doors on Hydraulic Rails -->
    <g>
      <!-- Upper Door Lid (slid back-up) -->
      <rect x="-112" y="-122" width="224" height="36" rx="5" fill="#6c573b" stroke="#2e2826" stroke-width="4.5"/>
      <rect x="-102" y="-114" width="204" height="20" rx="3" fill="#886f4d"/>
      <rect x="-62" y="-112" width="124" height="16" rx="2" fill="#4e3e29"/>
      <rect x="-24" y="-110" width="48" height="12" rx="2" fill="#ffe869" stroke="#8f6b18" stroke-width="2.2"/>
      <!-- Lower Door Lid (slid forward-down) -->
      <rect x="-112" y="86" width="224" height="36" rx="5" fill="#6c573b" stroke="#2e2826" stroke-width="4.5"/>
      <rect x="-102" y="94" width="204" height="20" rx="3" fill="#886f4d"/>
      <rect x="-62" y="96" width="124" height="16" rx="2" fill="#4e3e29"/>
      <rect x="-24" y="98" width="48" height="12" rx="2" fill="#ffe869" stroke="#8f6b18" stroke-width="2.2"/>
      <!-- Hydraulic Brass Guide Rods -->
      <rect x="-92" y="-92" width="12" height="184" rx="3" fill="#b79b73" stroke="#4e3e29" stroke-width="2.6"/>
      <rect x="80" y="-92" width="12" height="184" rx="3" fill="#b79b73" stroke="#4e3e29" stroke-width="2.6"/>
    </g>

    <!-- Main Armored Crate Chassis & Recessed Foam Vault Tray -->
    <rect x="-126" y="-88" width="252" height="176" rx="10" fill="#4e3e29" stroke="#2e2826" stroke-width="5.5"/>
    <rect x="-116" y="-78" width="232" height="156" rx="7" fill="#6c573b" stroke="#3c2f1f" stroke-width="3"/>
    <rect x="-106" y="-68" width="212" height="136" rx="5" fill="#2d2928" stroke="#886f4d" stroke-width="2.8"/>

    <!-- Corner Brass Bolted Gusset Plates -->
    <circle cx="-111" cy="-73" r="4.5" fill="#ffe869" stroke="#8f6b18" stroke-width="1.8"/>
    <circle cx="111" cy="-73" r="4.5" fill="#ffe869" stroke="#8f6b18" stroke-width="1.8"/>
    <circle cx="-111" cy="73" r="4.5" fill="#ffe869" stroke="#8f6b18" stroke-width="1.8"/>
    <circle cx="111" cy="73" r="4.5" fill="#ffe869" stroke="#8f6b18" stroke-width="1.8"/>

    <!-- 6 Flank Elemental Barrels Seated in Precision Cradles (3 Top Row + 3 Bottom Row) -->
    ${crateBarrelSvg(-68, -42, "#7be0f2", "#3a8999", "ice")}
    ${crateBarrelSvg(0, -42, "#20ebd2", "#0d6e64", "volt")}
    ${crateBarrelSvg(68, -42, "#ff6229", "#8a2816", "fire")}
    ${crateBarrelSvg(-68, 42, "#29b6ff", "#115e8a", "water")}
    ${crateBarrelSvg(0, 42, "#6ab845", "#34631e", "grass")}
    ${crateBarrelSvg(68, 42, "#48c9a9", "#1d6e5a", "wind")}

    <!-- Center Elevated Brass Inspection Cradle + Hero Factory-New Gilded Cannon -->
    <rect x="-98" y="-21" width="196" height="42" rx="5" fill="#3a322d" stroke="#ffe869" stroke-width="3"/>
    <g class="cw-svg-hero-bob">
      <!-- Oversized Hero Prototype Limited Barrel (Gilded FN Edition) -->
      <rect x="-78" y="-12" width="114" height="24" rx="3" fill="#9ea8b3" stroke="#3c434b" stroke-width="4"/>
      <rect x="-62" y="-7.5" width="44" height="15" rx="2" fill="#ffe869" stroke="#9e7619" stroke-width="2.6"/>
      <rect x="-10" y="-9.5" width="16" height="19" rx="2" fill="#7be0f2" stroke="#3a8999" stroke-width="2.6"/>
      <rect x="14" y="-9.5" width="14" height="19" rx="2" fill="#ff9f38" stroke="#9c5411" stroke-width="2.6"/>
      <!-- Flared Armored Gold-Trimmed Muzzle Brake -->
      <polygon points="34,-14 78,-19 88,0 78,19 34,14" fill="#d9a438" stroke="#755209" stroke-width="3.8" stroke-linejoin="round"/>
      <polygon points="48,-8 74,-10 80,0 74,10 48,8" fill="#ffe869"/>
      <circle cx="-68" cy="0" r="5" fill="#00b2e1" stroke="#006e8c" stroke-width="2.2"/>
    </g>
  </g>

  <!-- First Forge Cast-Iron Corner Bastions + Swinging Ordnance Crane (NE) & Sluice Wheel (SE) -->
  <g>
    <polygon points="736,-10 850,-10 850,82 778,82 736,40" fill="#514945" stroke="#2e2826" stroke-width="7" stroke-linejoin="round"/>
    <g transform="translate(804,36)">
      <polygon points="${polyPoints(0, 0, 32, 8, 22.5)}" fill="#4e3e29" stroke="#2e2826" stroke-width="3.6" stroke-linejoin="round"/>
      <circle r="24" fill="#886f4d"/>
      <g class="cw-svg-crane-sway">
        <rect x="-64" y="-6.5" width="72" height="13" rx="3" fill="#7a5646" stroke="#2e2826" stroke-width="3"/>
        <circle cx="-56" cy="0" r="8.5" fill="#ffe869" stroke="#8f6b18" stroke-width="2.4"/>
      </g>
      <circle r="10" fill="#b79b73" stroke="#4e3e29" stroke-width="2.5"/>
    </g>
  </g>
  <g>
    <polygon points="730,610 850,610 850,502 772,502 730,544" fill="#514945" stroke="#2e2826" stroke-width="7" stroke-linejoin="round"/>
    <g transform="translate(800,554)">
      <polygon points="${polyPoints(0, 0, 34, 8, 22.5)}" fill="#4e3e29" stroke="#2e2826" stroke-width="3.6" stroke-linejoin="round"/>
      <circle r="26" fill="#886f4d"/>
      <g class="cw-svg-spin-slow">
        <path d="${valveSpokes.join(" ")}" stroke="#3e3734" stroke-width="4" stroke-linecap="round"/>
      </g>
      <circle r="8.5" fill="#b79b73" stroke="#4e3e29" stroke-width="2.4"/>
    </g>
  </g>

  <!-- Floating CoreTank Forge Sparks & Ambient Embers -->
  <g class="cw-svg-ember-a">
    <rect x="520" y="218" width="7" height="7" rx="1.5" transform="rotate(20 523 221)" fill="#ffe07a"/>
    <rect x="708" y="458" width="7" height="7" rx="1.5" transform="rotate(-18 711 461)" fill="#ffa53a"/>
    <rect x="652" y="182" width="6" height="6" rx="1.5" transform="rotate(35 655 185)" fill="#7be0f2"/>
  </g>
  <g class="cw-svg-ember-b">
    <rect x="620" y="492" width="7" height="7" rx="1.5" transform="rotate(42 623 495)" fill="#ffa53a"/>
    <rect x="466" y="408" width="6" height="6" rx="1.5" transform="rotate(14 469 411)" fill="#ffe07a"/>
    <rect x="782" y="346" width="6" height="6" rx="1.5" transform="rotate(-28 785 349)" fill="#d9602b"/>
  </g>
</svg>`;
}

export interface CaseSpark {
    x: number;
    y: number;
    vx: number;
    vy: number;
    size: number;
    rot: number;
    vrot: number;
    life: number;
    maxLife: number;
    fill: string;
    stroke: string;
    sides: 3 | 4;
}

const CASE_TIER_PALETTE: Readonly<Record<CaseDropTier, { fill: string; stroke: string; accent: string }>> = {
    gold: { fill: "#ffe869", stroke: "#c6861c", accent: "#f5a623" },
    red: { fill: "#ff4d5a", stroke: "#b0232e", accent: "#ff9a9a" },
    purple: { fill: "#c278ff", stroke: "#7d3ec4", accent: "#ff2b75" },
    blue: { fill: "#5a9fdb", stroke: "#31699c", accent: "#7be0f2" },
};

/**
 * Act 1 of CS Case Opening (0..1): Armored First Forge Ordnance Vault unseals with
 * bronze clamp release, shock recoil, and dual steel blast shutters sliding apart to expose the reel.
 */
export function paintCaseUnsealCeremony(
    ctx: CanvasRenderingContext2D,
    w: number,
    h: number,
    progress: number,
    bestTier: CaseDropTier,
): void {
    const p = Math.max(0, Math.min(1, progress));
    const pal = CASE_TIER_PALETTE[bestTier];
    const shake = p > 0.32 && p < 0.48 ? (1 - (p - 0.32) / 0.16) * 7 : 0;
    const sx = shake ? Math.sin(p * 320) * shake : 0;
    const sy = shake ? Math.cos(p * 260) * shake : 0;
    const cx = w * 0.5 + sx;
    const cy = h * 0.5 + sy;

    ctx.save();
    // Neutral CoreTank workshop backdrop (#22262c / #2b313a)
    ctx.fillStyle = "#22262c";
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = "rgba(255, 255, 255, 0.045)";
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    for (let x = 24; x < w; x += 44) {
        ctx.moveTo(x, 0);
        ctx.lineTo(x, h);
    }
    for (let y = 24; y < h; y += 44) {
        ctx.moveTo(0, y);
        ctx.lineTo(w, y);
    }
    ctx.stroke();

    // Illuminated interior slit widening as blast shutters open
    const openT = Math.max(0, Math.min(1, (p - 0.36) / 0.64));
    const openEase = 1 - Math.pow(1 - openT, 3.2);
    const gapHalf = openEase * (h * 0.54);

    // Expanding horizontal bronze-gold energy bar behind opening shutters
    if (p > 0.25) {
        const beamH = 14 + openEase * 170;
        ctx.fillStyle = "#2e353f";
        ctx.fillRect(0, cy - beamH * 0.5, w, beamH);
        ctx.fillStyle = pal.fill;
        ctx.fillRect(0, cy - beamH * 0.5, w, 5);
        ctx.fillRect(0, cy + beamH * 0.5 - 5, w, 5);
    }

    // Upper & Lower Heavy Cast-Steel Blast Shutters
    const drawShutter = (isTop: boolean) => {
        const edgeY = isTop ? cy - gapHalf : cy + gapHalf;
        const shH = h * 0.65;
        const topY = isTop ? edgeY - shH : edgeY;
        ctx.save();
        ctx.fillStyle = "#38404a";
        ctx.fillRect(-16, topY, w + 32, shH);
        // Bronze industrial trim strip along meeting edge
        const trimY = isTop ? edgeY - 22 : edgeY;
        ctx.fillStyle = "#6c573b";
        ctx.fillRect(-16, trimY, w + 32, 22);
        // Crisp diagonal hazard stripes along the bronze lip
        ctx.fillStyle = "#4e3e29";
        for (let hx = -32; hx < w + 40; hx += 36) {
            ctx.beginPath();
            ctx.moveTo(hx, trimY);
            ctx.lineTo(hx + 16, trimY);
            ctx.lineTo(hx + 4, trimY + 22);
            ctx.lineTo(hx - 12, trimY + 22);
            ctx.closePath();
            ctx.fill();
        }
        ctx.fillStyle = "#1b1f24";
        ctx.fillRect(-16, isTop ? edgeY - 4 : edgeY, w + 32, 4);
        ctx.restore();
    };
    drawShutter(true);
    drawShutter(false);

    // Central Hexagonal Bronze Locking Clasp retracting outward before shutters part
    if (openT < 0.7) {
        const retract = Math.min(1, p / 0.36);
        const claspAlpha = 1 - Math.max(0, (openT - 0.15) / 0.55);
        const slideX = Math.pow(retract, 2.2) * 34 + openEase * 140;
        ctx.save();
        ctx.globalAlpha = Math.max(0, claspAlpha);
        // Left & right sliding steel clamp jaws
        for (const dir of [-1, 1] as const) {
            ctx.fillStyle = "#886f4d";
            ctx.strokeStyle = "#2e2826";
            ctx.lineWidth = 4;
            ctx.beginPath();
            ctx.roundRect(cx + dir * (20 + slideX) - (dir < 0 ? 64 : 0), cy - 22, 64, 44, 6);
            ctx.fill();
            ctx.stroke();
            ctx.fillStyle = "#ffe869";
            ctx.fillRect(cx + dir * (28 + slideX) - (dir < 0 ? 18 : 0), cy - 10, 18, 20);
        }
        // Central rotating key tumbler star
        drawFlatStar(ctx, cx, cy, 34 * (1 - openEase * 0.4), p * 4.5, "#ffe869", "#8f6b18", 4);
        ctx.restore();
    }

    // Release impact shockwave ring at clasp unlock (p = 0.34..0.75)
    if (p >= 0.34 && p <= 0.78) {
        const sp = (p - 0.34) / 0.44;
        const sr = 28 + (1 - Math.pow(1 - sp, 3)) * Math.min(w, h) * 0.52;
        ctx.save();
        ctx.globalAlpha = Math.max(0, 1 - sp);
        ctx.beginPath();
        ctx.arc(cx, cy, sr, 0, TAU);
        ctx.strokeStyle = pal.fill;
        ctx.lineWidth = 9 * (1 - sp * 0.6);
        ctx.stroke();
        ctx.restore();
    }

    ctx.restore();
}

/**
 * Act 2 live 60fps Canvas backdrop behind the CS Roulette viewport:
 * Velocity-synced conveyor grid, tension rails, metallic forge sparks emitted on tile ticks,
 * and winning lock-on shockwave + 16-ray sunburst impact before Spotlight Reveal.
 */
export function paintCaseReelBackdrop(
    ctx: CanvasRenderingContext2D,
    w: number,
    h: number,
    scrollPx: number,
    activeTier: CaseDropTier,
    lockProgress: number,
    sparks: readonly CaseSpark[],
): void {
    const pal = CASE_TIER_PALETTE[activeTier];
    const cx = w * 0.5;
    const cy = h * 0.5;

    ctx.save();
    ctx.fillStyle = "#22262c";
    ctx.fillRect(0, 0, w, h);

    // Velocity-synced foundry grid scrolling horizontally behind the reel
    const step = 48;
    const offX = -((scrollPx * 0.35) % step);
    ctx.strokeStyle = "rgba(255, 255, 255, 0.045)";
    ctx.lineWidth = 1.25;
    ctx.beginPath();
    for (let x = offX; x < w + step; x += step) {
        ctx.moveTo(x, 0);
        ctx.lineTo(x, h);
    }
    for (let y = 24; y < h; y += step) {
        ctx.moveTo(0, y);
        ctx.lineTo(w, y);
    }
    ctx.stroke();

    // Upper & lower riveted foundry chamber walls framing the conveyor bay
    const wallH = Math.max(44, cy - 152);
    ctx.fillStyle = "#2b313a";
    ctx.fillRect(0, 0, w, wallH);
    ctx.fillRect(0, h - wallH, w, wallH);
    ctx.fillStyle = "#38404a";
    ctx.fillRect(0, wallH - 14, w, 14);
    ctx.fillRect(0, h - wallH, w, 14);
    ctx.fillStyle = "#1b1f24";
    ctx.fillRect(0, wallH - 3, w, 3);
    ctx.fillRect(0, h - wallH, w, 3);

    // Subtle bronze calibration marks along chamber walls
    ctx.fillStyle = "#4e3e29";
    for (let x = 28; x < w - 20; x += 96) {
        ctx.fillRect(x, wallH - 10, 36, 5);
        ctx.fillRect(x, h - wallH + 5, 36, 5);
    }

    // Industrial horizontal conveyor structural girders framing the reel viewport cleanly (zero overlap with header/skip)
    const bandTop = cy - 92;
    const bandBot = cy + 92;
    ctx.fillStyle = "#2b313a";
    ctx.fillRect(0, bandTop, w, bandBot - bandTop);
    ctx.fillStyle = "#1b1f24";
    ctx.fillRect(0, bandTop - 4, w, 4);
    ctx.fillRect(0, bandBot, w, 4);

    // Moving bronze chevron ticks along top & bottom girders
    const chevStep = 64;
    const chevOff = -((scrollPx * 0.6) % chevStep);
    ctx.fillStyle = "#38404a";
    for (let x = chevOff - chevStep; x < w + chevStep; x += chevStep) {
        ctx.fillRect(x, bandTop + 4, 28, 5);
        ctx.fillRect(x, bandBot - 9, 28, 5);
    }

    // Active tier accent rails flanking the center needle
    ctx.fillStyle = pal.fill;
    ctx.fillRect(cx - 120, bandTop - 4, 240, 4);
    ctx.fillRect(cx - 120, bandBot, 240, 4);

    // Lock-on Climax: expanding flat sunburst + shockwave + crisp white-gold flash
    if (lockProgress > 0) {
        const lp = Math.min(1, lockProgress);
        const ease = 1 - Math.pow(1 - lp, 3);
        const diag = Math.hypot(w, h) * 0.58;

        ctx.save();
        ctx.translate(cx, cy);
        ctx.rotate(lp * 0.9);
        ctx.globalAlpha = Math.min(0.28, lp * 0.35);
        const rays = activeTier === "gold" ? 16 : 10;
        for (let i = 0; i < rays; i++) {
            const a = (i * TAU) / rays;
            ctx.beginPath();
            ctx.moveTo(0, 0);
            ctx.lineTo(Math.cos(a - 0.065) * diag, Math.sin(a - 0.065) * diag);
            ctx.lineTo(Math.cos(a + 0.065) * diag, Math.sin(a + 0.065) * diag);
            ctx.closePath();
            ctx.fillStyle = i % 2 === 0 ? pal.fill : pal.accent;
            ctx.fill();
        }
        ctx.restore();

        // Dual flat-vector shockwave rings
        for (let rIdx = 0; rIdx < 2; rIdx++) {
            const rp = Math.max(0, Math.min(1, lp * 1.15 - rIdx * 0.14));
            if (rp <= 0) continue;
            ctx.save();
            ctx.globalAlpha = Math.max(0, 1 - rp);
            ctx.beginPath();
            ctx.arc(cx, cy, 36 + ease * diag * (0.85 - rIdx * 0.16), 0, TAU);
            ctx.strokeStyle = rIdx === 0 ? pal.fill : "#ffffff";
            ctx.lineWidth = (10 - rIdx * 3) * (1 - rp * 0.5);
            ctx.stroke();
            ctx.restore();
        }
    }

    // Live flat-vector forge spark polygons emitted from needle crossings
    for (const sp of sparks) {
        const t = sp.life / sp.maxLife;
        if (t >= 1) continue;
        const alpha = Math.max(0, 1 - t * t);
        const sz = sp.size * (1 - t * 0.4);
        ctx.save();
        ctx.globalAlpha = alpha;
        ctx.translate(sp.x, sp.y);
        ctx.rotate(sp.rot);
        ctx.beginPath();
        for (let v = 0; v < sp.sides; v++) {
            const va = (v * TAU) / sp.sides;
            const px = Math.cos(va) * sz;
            const py = Math.sin(va) * sz;
            if (v === 0) ctx.moveTo(px, py);
            else ctx.lineTo(px, py);
        }
        ctx.closePath();
        ctx.fillStyle = sp.fill;
        ctx.fill();
        ctx.strokeStyle = sp.stroke;
        ctx.lineWidth = 2;
        ctx.lineJoin = "round";
        ctx.stroke();
        ctx.restore();
    }

    // Final crisp aperture flash right before Spotlight enters
    if (lockProgress > 0.78) {
        const fl = (lockProgress - 0.78) / 0.22;
        ctx.fillStyle =
            activeTier === "gold"
                ? `rgba(255, 248, 214, ${Math.min(0.92, fl)})`
                : `rgba(255, 255, 255, ${Math.min(0.85, fl)})`;
        ctx.fillRect(0, 0, w, h);
    }

    ctx.restore();
}

/**
 * 3->1 CS Trade-Up Forge Convergence Ceremony (0..1):
 * Three elemental contract prisms orbit and converge inward along bronze First Forge crucible
 * channels, colliding at p=0.60 with molten impact rings and a 16-ray gold reveal flash!
 */
export function paintTradeUpForgeCeremony(
    ctx: CanvasRenderingContext2D,
    w: number,
    h: number,
    progress: number,
): void {
    const p = Math.max(0, Math.min(1, progress));
    const shake = p > 0.56 && p < 0.74 ? (1 - (p - 0.56) / 0.18) * 9 : 0;
    const cx = w * 0.5 + (shake ? Math.sin(p * 360) * shake : 0);
    const cy = h * 0.5 + (shake ? Math.cos(p * 290) * shake : 0);
    const minDim = Math.min(w, h);
    const diag = Math.hypot(w, h) * 0.6;

    ctx.save();
    ctx.fillStyle = "#22262c";
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = "rgba(255, 255, 255, 0.045)";
    ctx.lineWidth = 1.25;
    ctx.beginPath();
    for (let x = 24; x < w; x += 44) {
        ctx.moveTo(x, 0);
        ctx.lineTo(x, h);
    }
    for (let y = 24; y < h; y += 44) {
        ctx.moveTo(0, y);
        ctx.lineTo(w, y);
    }
    ctx.stroke();

    // Central First Forge Bronze Anvil Ring
    drawOctagon(ctx, cx, cy, minDim * 0.34, p * 0.8, "#1b1f24", "#886f4d", 5);
    drawOctagon(ctx, cx, cy, minDim * 0.24, -p * 1.3, "#1b1f24", "#ffe869", 3.5);

    // Phase 1 (0..0.60): 3 Input Contract Prisms spiraling inward
    if (p < 0.64) {
        const conv = Math.min(1, p / 0.58);
        const rad = (1 - Math.pow(conv, 2.2)) * minDim * 0.36;
        const cols = ["#7be0f2", "#a970ff", "#ff9f38"];
        const inks = ["#3a8999", "#5c3499", "#9c5411"];
        for (let i = 0; i < 3; i++) {
            const a = (i * TAU) / 3 + p * 6.5;
            const px = cx + Math.cos(a) * rad;
            const py = cy + Math.sin(a) * rad;
            // Energy tether to forge heart
            ctx.beginPath();
            ctx.moveTo(cx, cy);
            ctx.lineTo(px, py);
            ctx.strokeStyle = cols[i];
            ctx.lineWidth = 4;
            ctx.stroke();

            ctx.save();
            ctx.translate(px, py);
            ctx.rotate(a);
            ctx.beginPath();
            for (let v = 0; v < 6; v++) {
                const va = (v * TAU) / 6;
                const vx = Math.cos(va) * 20;
                const vy = Math.sin(va) * 20;
                if (v === 0) ctx.moveTo(vx, vy);
                else ctx.lineTo(vx, vy);
            }
            ctx.closePath();
            ctx.fillStyle = cols[i];
            ctx.fill();
            ctx.strokeStyle = inks[i];
            ctx.lineWidth = 3.5;
            ctx.stroke();
            ctx.restore();
        }
    }

    // Phase 2 (0.58..1.00): Molten Forge Impact Burst + 16-Ray Gold Sunburst
    if (p >= 0.56) {
        const bp = (p - 0.56) / 0.44;
        const ease = 1 - Math.pow(1 - bp, 3);
        ctx.save();
        ctx.translate(cx, cy);
        ctx.rotate(bp * 1.1);
        ctx.globalAlpha = Math.min(0.35, bp * 0.6);
        for (let i = 0; i < 16; i++) {
            const a = (i * TAU) / 16;
            ctx.beginPath();
            ctx.moveTo(0, 0);
            ctx.lineTo(Math.cos(a - 0.065) * diag, Math.sin(a - 0.065) * diag);
            ctx.lineTo(Math.cos(a + 0.065) * diag, Math.sin(a + 0.065) * diag);
            ctx.closePath();
            ctx.fillStyle = i % 2 === 0 ? "#ffe869" : "#f5a623";
            ctx.fill();
        }
        ctx.restore();

        for (let k = 0; k < 2; k++) {
            const rp = Math.max(0, Math.min(1, bp * 1.2 - k * 0.14));
            ctx.save();
            ctx.globalAlpha = Math.max(0, 1 - rp);
            ctx.beginPath();
            ctx.arc(cx, cy, 24 + ease * diag * (0.9 - k * 0.18), 0, TAU);
            ctx.strokeStyle = k === 0 ? "#ffe869" : "#ffa53a";
            ctx.lineWidth = 10 * (1 - rp * 0.5);
            ctx.stroke();
            ctx.restore();
        }
    }

    const starScale = p < 0.58 ? 22 + (p / 0.58) * 26 : 48 + Math.pow((p - 0.58) / 0.42, 2) * minDim * 0.36;
    drawFlatStar(ctx, cx, cy, starScale, p * 3.5, "#ffe869", "#c6861c", 4);
    drawFlatStar(ctx, cx, cy, starScale * 0.48, -p * 4.2, "#ffffff", "#c6861c", 2.4);

    if (p > 0.84) {
        const fl = (p - 0.84) / 0.16;
        ctx.fillStyle = `rgba(255, 248, 214, ${Math.min(1, fl)})`;
        ctx.fillRect(0, 0, w, h);
    }
    ctx.restore();
}
