import type { CoreId } from "../../../shared/src";

/**
 * Geometric diep-styled SVG icons for all 12 CoreTank cores' active & passive skills.
 * ViewBox is always 0 0 24 24 so icons scale crisply inside both the 72px active button
 * and the 40px passive mini-circle.
 */
const ACTIVE_SKILL_SVG: Readonly<Record<CoreId, string>> = {
    // Mender · Support: medical cross + outward healing pulse ring
    mender: `<circle cx="12" cy="12" r="9.2" fill="none" stroke="currentColor" stroke-width="1.6" stroke-dasharray="3.2 2.2" opacity="0.88"/>
        <path d="M9.5 5.8h5v3.7h3.7v5h-3.7v3.7h-5v-3.7H5.8v-5h3.7z" fill="currentColor" stroke="#222" stroke-width="1.4" stroke-linejoin="round"/>`,
    // Phantom · Blink: beacon diamond + warp arrow
    phantom: `<polygon points="12,3.5 16.5,10 12,16.5 7.5,10" fill="currentColor" stroke="#222" stroke-width="1.4" stroke-linejoin="round"/>
        <path d="M5 19.5c2.2-1.8 4.6-2.5 7-2.5s4.8.7 7 2.5" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/>`,
    // Lynx · Ferocity: execution crosshair fang
    lynx: `<polygon points="12,3 14.5,9.5 21,12 14.5,14.5 12,21 9.5,14.5 3,12 9.5,9.5" fill="currentColor" stroke="#222" stroke-width="1.4" stroke-linejoin="round"/>`,
    // Crisis · Overpower: twin upward power chevrons
    crisis: `<path d="M5 16l7-7 7 7M5 11l7-7 7 7" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/>`,
    // Tick · Swarm: 3 hexagonal drone pods in triangle formation
    tick: `<circle cx="12" cy="6.2" r="2.8" fill="currentColor" stroke="#222" stroke-width="1.3"/>
        <circle cx="6.8" cy="16.2" r="2.8" fill="currentColor" stroke="#222" stroke-width="1.3"/>
        <circle cx="17.2" cy="16.2" r="2.8" fill="currentColor" stroke="#222" stroke-width="1.3"/>`,
    // Leech · Repulse: linked twin nodes with energy tether
    leech: `<line x1="6.5" y1="17.5" x2="17.5" y2="6.5" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/>
        <circle cx="6.5" cy="17.5" r="3" fill="currentColor" stroke="#222" stroke-width="1.3"/>
        <circle cx="17.5" cy="6.5" r="3" fill="currentColor" stroke="#222" stroke-width="1.3"/>`,
    // Mars · Remote Assault: deployed turret circle + twin barrel
    mars: `<rect x="10.2" y="3.5" width="3.6" height="8" rx="1" fill="currentColor" stroke="#222" stroke-width="1.3"/>
        <circle cx="12" cy="14.5" r="5.5" fill="currentColor" stroke="#222" stroke-width="1.4"/>`,
    // Typhon · Blackout: triple EMP energy orbs
    typhon: `<path d="M13 3L6.5 13h5l-1 8L18 11h-5z" fill="currentColor" stroke="#222" stroke-width="1.3" stroke-linejoin="round"/>`,
    // Pathfinder · Track: sniper lock reticle
    pathfinder: `<circle cx="12" cy="12" r="6.5" fill="none" stroke="currentColor" stroke-width="2.2"/>
        <path d="M12 2.5v4M12 17.5v4M2.5 12h4M17.5 12h4" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/>
        <circle cx="12" cy="12" r="2" fill="currentColor"/>`,
    // Shell · Atom: 8-point radial blast burst
    shell: `<polygon points="12,2.5 14.2,8.4 20.5,6.5 16.2,11.5 21.5,15.5 15,15.5 15.5,21.5 12,16.8 8.5,21.5 9,15.5 2.5,15.5 7.8,11.5 3.5,6.5 9.8,8.4" fill="currentColor" stroke="#222" stroke-width="1.2" stroke-linejoin="round"/>`,
    // Ammit · Absorber: wide curved frontal shield arc
    ammit: `<path d="M4.5 10.5A9 9 0 0 1 19.5 10.5L17 13.5A5.5 5.5 0 0 0 7 13.5Z" fill="currentColor" stroke="#222" stroke-width="1.3" stroke-linejoin="round"/>
        <circle cx="12" cy="16.5" r="3" fill="currentColor" stroke="#222" stroke-width="1.3"/>`,
    // Bagliore · Groundwork: teleport pylon + rising beam
    bagliore: `<polygon points="12,3 17,9 14,9 14,19 10,19 10,9 7,9" fill="currentColor" stroke="#222" stroke-width="1.4" stroke-linejoin="round"/>
        <line x1="6" y1="20.5" x2="18" y2="20.5" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/>`,
};

const PASSIVE_SKILL_SVG: Readonly<Record<CoreId, string>> = {
    // Mender · Revive: shield crest with bright heart/spark cross
    mender: `<path d="M12 3l7 3v5.5c0 4.5-3 7.8-7 9.5-4-1.7-7-5-7-9.5V6z" fill="currentColor" stroke="#222" stroke-width="1.5" stroke-linejoin="round"/>
        <path d="M10.6 8.2h2.8v2.4h2.4v2.8h-2.4v2.4h-2.8v-2.4H8.2v-2.8h2.4z" fill="#222"/>`,
    phantom: `<circle cx="9" cy="12" r="4.5" fill="none" stroke="currentColor" stroke-width="2" stroke-dasharray="2.5 2"/>
        <circle cx="15" cy="12" r="4.5" fill="currentColor" stroke="#222" stroke-width="1.4"/>`,
    lynx: `<circle cx="12" cy="12" r="8" fill="none" stroke="currentColor" stroke-width="2.6"/>
        <circle cx="12" cy="12" r="3.5" fill="currentColor"/>`,
    crisis: `<path d="M3.5 12s3.5-5.5 8.5-5.5S20.5 12 20.5 12s-3.5 5.5-8.5 5.5S3.5 12 3.5 12z" fill="none" stroke="currentColor" stroke-width="2.1"/>
        <circle cx="12" cy="12" r="2.5" fill="currentColor"/>`,
    tick: `<polygon points="12,4 19,8 19,16 12,20 5,16 5,8" fill="none" stroke="currentColor" stroke-width="2.1" stroke-dasharray="3.5 2"/>`,
    leech: `<path d="M12 3.5C9 8 6.5 11.2 6.5 14.5a5.5 5.5 0 0 0 11 0C17.5 11.2 15 8 12 3.5z" fill="currentColor" stroke="#222" stroke-width="1.4"/>`,
    mars: `<circle cx="12" cy="13.5" r="4.5" fill="currentColor" stroke="#222" stroke-width="1.4"/>
        <rect x="10.5" y="4" width="3" height="6" rx="1" fill="currentColor" stroke="#222" stroke-width="1.2"/>`,
    typhon: `<path d="M5 9.5A8.5 8.5 0 0 1 19 9.5" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round"/>
        <circle cx="12" cy="15.5" r="3" fill="currentColor"/>`,
    pathfinder: `<path d="M12 19l-6-6h3.5V5h5v8H18z" fill="currentColor" stroke="#222" stroke-width="1.4" stroke-linejoin="round"/>`,
    shell: `<circle cx="12" cy="12" r="3" fill="currentColor" stroke="#222" stroke-width="1.1"/>
        <path d="M9.6 3.4h4.8v2.2H9.6zM9.6 18.4h4.8v2.2H9.6zM3.4 9.6h2.2v4.8H3.4zM18.4 9.6h2.2v4.8h-2.2zM16.2 4.6l3.2 3.2-1.6 1.6-3.2-3.2zM6.2 14.6l3.2 3.2-1.6 1.6-3.2-3.2zM14.6 17.8l3.2-3.2 1.6 1.6-3.2 3.2zM4.6 7.8l3.2-3.2 1.6 1.6-3.2 3.2z" fill="currentColor" stroke="#222" stroke-width="1" stroke-linejoin="round"/>`,
    ammit: `<circle cx="12" cy="12" r="7.5" fill="none" stroke="currentColor" stroke-width="2"/>
        <path d="M8 10l4 4 4-4" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>`,
    bagliore: `<path d="M5 17h14M7 13h10M9 9h6M11 5h2" stroke="currentColor" stroke-width="2.3" stroke-linecap="round"/>`,
};

const FALLBACK_SVG = `<circle cx="12" cy="12" r="5" fill="currentColor" stroke="#222" stroke-width="1.5"/>`;

export function getActiveSkillIconSvg(coreId: CoreId | null): string {
    const inner = coreId ? ACTIVE_SKILL_SVG[coreId] : FALLBACK_SVG;
    return `<svg viewBox="0 0 24 24" aria-hidden="true">${inner}</svg>`;
}

export function getPassiveSkillIconSvg(coreId: CoreId | null): string {
    const inner = coreId ? PASSIVE_SKILL_SVG[coreId] : FALLBACK_SVG;
    return `<svg viewBox="0 0 24 24" aria-hidden="true">${inner}</svg>`;
}
