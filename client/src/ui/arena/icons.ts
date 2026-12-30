const svg = (body: string, viewBox = "0 0 24 24") =>
    `<svg viewBox="${viewBox}" aria-hidden="true" focusable="false">${body}</svg>`;

export const ICONS = {
    gear: svg('<path fill="#fff" fill-rule="evenodd" d="M10.2 1.5h3.6l.55 2.75a8 8 0 0 1 2.2 1.27l2.65-.9 1.8 3.12-2.1 1.85a8 8 0 0 1 0 2.52l2.1 1.85-1.8 3.12-2.65-.9a8 8 0 0 1-2.2 1.27l-.55 2.75h-3.6l-.55-2.75a8 8 0 0 1-2.2-1.27l-2.65.9-1.8-3.12 2.1-1.85a8 8 0 0 1 0-2.52L3 7.74l1.8-3.12 2.65.9a8 8 0 0 1 2.2-1.27zM12 8.4a3.6 3.6 0 1 0 0 7.2 3.6 3.6 0 0 0 0-7.2z"/>'),
    keys: svg('<rect x="1.5" y="5" width="21" height="14" rx="2.6" fill="#fff"/><g fill="#0090b6"><rect x="4.4" y="8" width="2.4" height="2.4" rx=".5"/><rect x="8.1" y="8" width="2.4" height="2.4" rx=".5"/><rect x="11.8" y="8" width="2.4" height="2.4" rx=".5"/><rect x="15.5" y="8" width="4.1" height="2.4" rx=".5"/><rect x="4.4" y="11.5" width="4.1" height="2.4" rx=".5"/><rect x="9.8" y="11.5" width="2.4" height="2.4" rx=".5"/><rect x="13.5" y="11.5" width="2.4" height="2.4" rx=".5"/><rect x="17.2" y="11.5" width="2.4" height="2.4" rx=".5"/><rect x="7" y="15" width="10" height="2" rx=".5"/></g>'),
    code: svg('<path fill="none" stroke="#fff" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" d="M8.5 6.5 3 12l5.5 5.5M15.5 6.5 21 12l-5.5 5.5M13.6 4.5l-3.2 15"/>'),
    close: svg('<path fill="none" stroke="#ffffff" stroke-width="4" stroke-linecap="round" d="M5 5l14 14M19 5 5 19"/>'),
    check: svg('<path fill="none" stroke="#fff" stroke-width="4" stroke-linecap="round" stroke-linejoin="round" d="M4.5 12.5l5 5 10-11"/>'),
    plus: svg('<path fill="none" stroke="#000" stroke-width="5" stroke-linecap="square" d="M12 3v18M3 12h18"/>'),
    arrow: svg('<path fill="#fff" d="M8 4.5v15c0 .8.9 1.2 1.5.7l8.6-7.5a.9.9 0 0 0 0-1.4L9.5 3.8C8.9 3.3 8 3.7 8 4.5z"/>'),
    alloy: svg('<polygon points="12,2 21,7 21,17 12,22 3,17 3,7" fill="#ffe869" stroke="#8a6508" stroke-width="2.2" stroke-linejoin="round"/><polygon points="12,5.6 17.5,8.8 17.5,15.2 12,18.4 6.5,15.2 6.5,8.8" fill="#ffb830" opacity=".7"/>'),
    essence: svg('<polygon points="12,1.6 20.6,6.4 22.4,12 20.6,17.6 12,22.4 3.4,17.6 1.6,12 3.4,6.4" fill="#2bffa3" stroke="#0b5e3c" stroke-width="2.1" stroke-linejoin="round"/><polygon points="12,5.2 18,12 12,18.8 6,12" fill="#00c978" opacity=".88"/><polygon points="12,8.4 15.2,12 12,15.6 8.8,12" fill="#d9fff0"/>'),
    power: svg('<path fill="#ffb24d" stroke="#5a2f04" stroke-width="2" stroke-linejoin="round" d="M21.5 2.5 20.8 8 11.6 17.2l2 2-2 2-3-3-3.6 3.6-2.8-2.8L5.8 15.4l-3-3 2-2 2 2L16 3.2z"/>'),
    chat: svg('<path fill="#fff" stroke="#222" stroke-width="1.6" stroke-linejoin="round" d="M4 5.5A2.5 2.5 0 0 1 6.5 3h11A2.5 2.5 0 0 1 20 5.5v8A2.5 2.5 0 0 1 17.5 16H10l-4.5 4v-4H6.5A2.5 2.5 0 0 1 4 13.5z"/>'),
    phrases: svg('<path fill="#fff" stroke="#222" stroke-width="1.6" stroke-linejoin="round" d="M4 5.5A2.5 2.5 0 0 1 6.5 3h11A2.5 2.5 0 0 1 20 5.5v8A2.5 2.5 0 0 1 17.5 16H10l-4.5 4v-4H6.5A2.5 2.5 0 0 1 4 13.5z"/><path fill="#0090b6" d="M12.6 5.5 8.8 10.5h2.9l-.7 3.8 4.2-5.3h-2.9z"/>'),
    send: svg('<path fill="#fff" d="M3.5 4.2 21 12 3.5 19.8l2.2-6.2L14 12 5.7 10.4z"/>'),
    copy: svg('<rect x="9" y="9" width="11" height="11" rx="2" fill="#fff" stroke="#222" stroke-width="1.8"/><path fill="none" stroke="#fff" stroke-width="2.2" stroke-linecap="round" d="M6 15H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v1"/>'),
    // Expedition icons (flat diep vector style, no emojis)
    book: svg('<path fill="#fff" stroke="#222" stroke-width="1.6" stroke-linejoin="round" d="M4 4.5A2.5 2.5 0 0 1 6.5 2H19a1 1 0 0 1 1 1v17a1 1 0 0 1-1 1H6.5A2.5 2.5 0 0 1 4 18.5z"/><path fill="none" stroke="#4a5562" stroke-width="1.8" stroke-linecap="round" d="M8 7h8M8 11h6M6.5 17H19"/>'),
    crown: svg('<path fill="#ffe869" stroke="#6b4e06" stroke-width="1.8" stroke-linejoin="round" d="M3 18h18l1-10-5 4-5-7-5 7-5-4z"/><rect x="4" y="18" width="16" height="2.6" rx="1" fill="#ffb830" stroke="#6b4e06" stroke-width="1.4"/>'),
    wrench: svg('<path fill="#fff" stroke="#222" stroke-width="1.5" stroke-linejoin="round" d="M14.7 6.3a4.5 4.5 0 0 0-5.8 5.8L4 17a2 2 0 1 0 2.8 2.8l4.9-4.9a4.5 4.5 0 0 0 5.8-5.8l-2.4 2.4-2.8-2.8z"/>'),
    compass: svg('<polygon points="12,3 19,20 12,16.2 5,20" fill="#ffe869" stroke="#1c222a" stroke-width="1.8" stroke-linejoin="round"/>'),
    boss: svg('<polygon points="12,2.5 21,12 12,21.5 3,12" fill="#f14e54" stroke="#521215" stroke-width="2" stroke-linejoin="round"/><circle cx="12" cy="12" r="3.6" fill="#ffe869" stroke="#521215" stroke-width="1.6"/>'),
    flag: svg('<path fill="none" stroke="#fff" stroke-width="2.4" stroke-linecap="round" d="M6 3.5v17"/><path fill="#00e16e" stroke="#185934" stroke-width="1.6" stroke-linejoin="round" d="M6 4.5 19 8.5 6 13z"/>'),
};

const flat = (body: string, size = 32) => `<svg viewBox="0 0 ${size} ${size}" aria-hidden="true" focusable="false">${body}</svg>`;

/** Flat silhouettes without an outline, for solid colour buttons on the home page and in a match (#112). */
export const SILHOUETTES = {
    bag: flat('<path fill="#fff" fill-rule="evenodd" d="M11 9V6.8a5 5 0 0 1 10 0V9h-2.8V6.8a2.2 2.2 0 0 0-4.4 0V9Z"/><path fill="#fff" d="M6 14.5C6 10.7 8.9 8.5 12.5 8.5h7c3.6 0 6.5 2.2 6.5 6v2c0 1.4-1.1 2.5-2.5 2.5h-4.7v-1.7a1.5 1.5 0 0 0-1.5-1.5h-2.6a1.5 1.5 0 0 0-1.5 1.5V19H8.5C7.1 19 6 17.9 6 16.5Z"/><rect x="14.2" y="17" width="3.6" height="5.2" rx="1.2" fill="#fff"/><path fill="#fff" d="M6.5 20.6h6.1v1.4a2.8 2.8 0 0 0 2.8 2.8h1.2a2.8 2.8 0 0 0 2.8-2.8v-1.4h6.1v5.2c0 2-1.6 3.7-3.6 3.7H10.1c-2 0-3.6-1.7-3.6-3.7Z"/>'),
    // Five in a ring become one
    craft: flat('<g fill="#fff"><rect x="11.3" y="12.4" width="9.4" height="9.4" rx="2.2"/><rect x="12.7" y="2.4" width="6.6" height="6.6" rx="1.9"/><rect x="23.2" y="10" width="6.6" height="6.6" rx="1.9"/><rect x="19.2" y="23.4" width="6.6" height="6.6" rx="1.9"/><rect x="6.2" y="23.4" width="6.6" height="6.6" rx="1.9"/><rect x="2.2" y="10" width="6.6" height="6.6" rx="1.9"/></g>'),
    turn: flat('<path fill="#fff" d="M20.5 3.8a1.6 1.6 0 0 1 2.7-1.1l5.2 5.2a1.6 1.6 0 0 1 0 2.2l-5.2 5.2a1.6 1.6 0 0 1-2.7-1.1V11H5.6a2 2 0 0 1 0-4h14.9ZM11.5 28.2a1.6 1.6 0 0 1-2.7 1.1l-5.2-5.2a1.6 1.6 0 0 1 0-2.2l5.2-5.2a1.6 1.6 0 0 1 2.7 1.1V21h14.9a2 2 0 0 1 0 4H11.5Z"/>'),
    wrench: flat('<g transform="rotate(45 16 16)"><path fill="#fff" fill-rule="evenodd" d="M12.9 3.6A6.5 6.5 0 0 0 13 15.2V26a3 3 0 0 0 6 0V15.2a6.5 6.5 0 0 0 .1-11.6V9.2a1.7 1.7 0 0 1-1.7 1.7h-2.8a1.7 1.7 0 0 1-1.7-1.7ZM16 24.4a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3Z"/>'),
    stats: flat('<rect x="4.5" y="17.5" width="6" height="10.5" rx="2" fill="#fff"/><rect x="13" y="11" width="6" height="17" rx="2" fill="#fff"/><rect x="21.5" y="4.5" width="6" height="23.5" rx="2" fill="#fff"/>'),
    book: flat('<path fill="#fff" d="M6 6.8A3.3 3.3 0 0 1 9.3 3.5h1.5v25H9.3A3.3 3.3 0 0 1 6 25.2Z"/><path fill="#fff" fill-rule="evenodd" d="M12.6 3.5h11A2.4 2.4 0 0 1 26 5.9v16.4a2.4 2.4 0 0 1-2.4 2.4h-11ZM19.3 8.8l1.6 3.4 3.4 1.6-3.4 1.6-1.6 3.4-1.6-3.4-3.4-1.6 3.4-1.6Z"/><path fill="#fff" d="M12.6 26.3h12.2a1.1 1.1 0 0 1 0 2.2H12.6Z"/>'),
    shop: flat('<path fill="#fff" d="M6 5h20l2 6.2a3 3 0 0 1-6 0 3 3 0 0 1-6 0 3 3 0 0 1-6 0 3 3 0 0 1-6 0Z"/><path fill="#fff" fill-rule="evenodd" d="M6.5 16h19v9.2a2.3 2.3 0 0 1-2.3 2.3H8.8a2.3 2.3 0 0 1-2.3-2.3Zm6.5 4.2v7.3h6v-7.3a1.5 1.5 0 0 0-1.5-1.5h-3a1.5 1.5 0 0 0-1.5 1.5Z"/>'),
    squad: flat('<circle cx="12.2" cy="9.8" r="4.4" fill="#fff"/><path fill="#fff" d="M4.2 25.4c0-4.6 3.5-7.6 8-7.6s8 3 8 7.6a1.6 1.6 0 0 1-1.6 1.6H5.8a1.6 1.6 0 0 1-1.6-1.6Z"/><circle cx="22.4" cy="11.2" r="3.4" fill="#fff"/><path fill="#fff" d="M21.4 17.8c3.6.2 6.4 2.7 6.4 6.7a1.5 1.5 0 0 1-1.5 1.5h-4.3c.2-3.2-.6-5.9-2.5-7.7.6-.3 1.2-.5 1.9-.5Z"/>'),
    gear: flat('<path fill="#fff" fill-rule="evenodd" d="M10.2 1.5h3.6l.55 2.75a8 8 0 0 1 2.2 1.27l2.65-.9 1.8 3.12-2.1 1.85a8 8 0 0 1 0 2.52l2.1 1.85-1.8 3.12-2.65-.9a8 8 0 0 1-2.2 1.27l-.55 2.75h-3.6l-.55-2.75a8 8 0 0 1-2.2-1.27l-2.65.9-1.8-3.12 2.1-1.85a8 8 0 0 1 0-2.52L3 7.74l1.8-3.12 2.65.9a8 8 0 0 1 2.2-1.27zM12 8.4a3.6 3.6 0 1 0 0 7.2 3.6 3.6 0 0 0 0-7.2z"/>', 24),
    chevLeft: flat('<path fill="#fff" d="M20.4 6.2a2.2 2.2 0 0 1 0 3.1L13.7 16l6.7 6.7a2.2 2.2 0 1 1-3.1 3.1l-8.2-8.2a2.2 2.2 0 0 1 0-3.2l8.2-8.2a2.2 2.2 0 0 1 3.1 0Z"/>'),
    chevRight: flat('<path fill="#fff" d="M11.6 6.2a2.2 2.2 0 0 0 0 3.1l6.7 6.7-6.7 6.7a2.2 2.2 0 1 0 3.1 3.1l8.2-8.2a2.2 2.2 0 0 0 0-3.2l-8.2-8.2a2.2 2.2 0 0 0-3.1 0Z"/>'),
    close: flat('<path fill="#fff" d="M8.2 6a2.2 2.2 0 0 0-2.2 2.2c0 .6.2 1.1.6 1.5L12.9 16l-6.3 6.3a2.2 2.2 0 0 0 3.1 3.1l6.3-6.3 6.3 6.3a2.2 2.2 0 0 0 3.1-3.1L19.1 16l6.3-6.3a2.2 2.2 0 0 0-3.1-3.1L16 12.9 9.7 6.6A2.2 2.2 0 0 0 8.2 6Z"/>'),
    check: flat('<path fill="#fff" d="M26.6 8.4a2.2 2.2 0 0 1 0 3.1L14.2 23.9a2.2 2.2 0 0 1-3.1 0l-5.7-5.7a2.2 2.2 0 0 1 3.1-3.1l4.1 4.1 10.9-10.8a2.2 2.2 0 0 1 3.1 0Z"/>'),
    crown: flat('<path fill="#ffe869" d="M4.5 23h23l1.5-12-6.5 4.8L16 7l-6.5 8.8L3 11Zm1 2h21v2.6a1.2 1.2 0 0 1-1.2 1.2H6.7a1.2 1.2 0 0 1-1.2-1.2Z"/>'),
    alloy: flat('<polygon points="16,3 27.5,9.5 27.5,22.5 16,29 4.5,22.5 4.5,9.5" fill="#ffe869"/><polygon points="16,8 23,12 23,20 16,24 9,20 9,12" fill="#e5b732"/>'),
    essence: flat('<polygon points="16,2.4 27,8.8 29.6,16 27,23.2 16,29.6 5,23.2 2.4,16 5,8.8" fill="#2bffa3"/><polygon points="16,7.2 23.8,16 16,24.8 8.2,16" fill="#00c476"/><polygon points="16,11.2 19.8,16 16,20.8 12.2,16" fill="#d9fff0"/>'),
    warn: flat('<path fill="#ffe869" fill-rule="evenodd" d="M16 4.2 28.5 26.5H3.5ZM14.6 12h2.8v6.8h-2.8Zm0 9h2.8v2.8h-2.8Z"/>'),
    copy: flat('<rect x="12" y="12" width="14" height="14" rx="2.6" fill="#fff"/><path fill="#fff" d="M9 19H7.6A2.6 2.6 0 0 1 5 16.4V7.6A2.6 2.6 0 0 1 7.6 5h8.8A2.6 2.6 0 0 1 19 7.6V9h-3V8H8v8h1Z"/>'),
    back: flat('<path fill="#fff" d="M15.6 6.4a2.1 2.1 0 0 0-3 0L4.7 14.3a2.4 2.4 0 0 0 0 3.4l7.9 7.9a2.1 2.1 0 1 0 3-3l-4.5-4.5H25a2.1 2.1 0 1 0 0-4.2H11.1l4.5-4.5a2.1 2.1 0 0 0 0-3Z"/>'),
    chevDown: flat('<path fill="#fff" d="M6.2 11.6a2.2 2.2 0 0 1 3.1 0l6.7 6.7 6.7-6.7a2.2 2.2 0 1 1 3.1 3.1l-8.2 8.2a2.2 2.2 0 0 1-3.2 0l-8.2-8.2a2.2 2.2 0 0 1 0-3.1Z"/>'),
    undo: flat('<path fill="#fff" d="M13.5 7.2a2 2 0 0 0-3.4-1.4L4.2 11.7a2 2 0 0 0 0 2.8l5.9 5.9a2 2 0 0 0 3.4-1.4v-3.5h5.2a5.3 5.3 0 0 1 0 10.6h-3a2 2 0 1 0 0 4h3a9.3 9.3 0 0 0 0-18.6h-5.2Z"/>'),
    redo: flat('<path fill="#fff" d="M18.5 7.2a2 2 0 0 1 3.4-1.4l5.9 5.9a2 2 0 0 1 0 2.8l-5.9 5.9a2 2 0 0 1-3.4-1.4v-3.5h-5.2a5.3 5.3 0 0 0 0 10.6h3a2 2 0 1 1 0 4h-3a9.3 9.3 0 0 1 0-18.6h5.2Z"/>'),
    symmetry: flat('<path fill="#fff" d="M4.2 16 12 8.2v15.6ZM27.8 16 20 8.2v15.6Z"/><rect x="14.7" y="4" width="2.6" height="5" rx="1.2" fill="#fff"/><rect x="14.7" y="11" width="2.6" height="4.5" rx="1.2" fill="#fff"/><rect x="14.7" y="17.5" width="2.6" height="4.5" rx="1.2" fill="#fff"/><rect x="14.7" y="24" width="2.6" height="4.5" rx="1.2" fill="#fff"/>'),
    more: flat('<circle cx="7" cy="16" r="2.8" fill="#fff"/><circle cx="16" cy="16" r="2.8" fill="#fff"/><circle cx="25" cy="16" r="2.8" fill="#fff"/>'),
    plus: flat('<path fill="#fff" d="M16 5a2.3 2.3 0 0 1 2.3 2.3v6.4h6.4a2.3 2.3 0 1 1 0 4.6h-6.4v6.4a2.3 2.3 0 1 1-4.6 0v-6.4H7.3a2.3 2.3 0 1 1 0-4.6h6.4V7.3A2.3 2.3 0 0 1 16 5Z"/>'),
    lock: flat('<path fill="#fff" fill-rule="evenodd" d="M10.5 13v-2.2a5.5 5.5 0 0 1 11 0V13h1.3A2.7 2.7 0 0 1 25.5 15.7v9.6a2.7 2.7 0 0 1-2.7 2.7H9.2a2.7 2.7 0 0 1-2.7-2.7v-9.6A2.7 2.7 0 0 1 9.2 13Zm3 0h5v-2.2a2.5 2.5 0 0 0-5 0Zm2.5 4.4a2.1 2.1 0 0 0-1.1 3.9V24h2.2v-2.7a2.1 2.1 0 0 0-1.1-3.9Z"/>'),
    filterAll: flat('<g fill="#fff"><rect x="4.5" y="4.5" width="9.8" height="9.8" rx="2.2"/><rect x="17.7" y="4.5" width="9.8" height="9.8" rx="2.2"/><rect x="4.5" y="17.7" width="9.8" height="9.8" rx="2.2"/><rect x="17.7" y="17.7" width="9.8" height="9.8" rx="2.2"/></g>'),
    filterGun: flat('<g transform="rotate(-35 16 16)" fill="#fff"><rect x="4" y="11" width="24" height="10" rx="2.2"/></g>'),
    filterAuto: flat('<circle cx="12" cy="18" r="6.5" fill="#fff"/><path fill="#fff" d="M18.5 7.5 28 11.5l-9.5 4.5Z"/>'),
    filterFunc: flat('<path fill="#fff" d="M16 4 27 8.4v7.1c0 6.5-4.5 10.9-11 12.8C9.5 26.4 5 22 5 15.5V8.4Z"/>'),
    pin: flat('<path fill="#fff" fill-rule="evenodd" d="M16 3.5c-5.5 0-9.8 4.2-9.8 9.6 0 6.5 7.4 13.7 8.9 15.1a1.3 1.3 0 0 0 1.8 0c1.5-1.4 8.9-8.6 8.9-15.1 0-5.4-4.3-9.6-9.8-9.6Zm0 5.6a4 4 0 1 1 0 8 4 4 0 0 1 0-8Z"/>'),
    spark: flat('<path fill="#ffe869" d="M18.8 3.2 7.4 17.2h7.1l-1.9 11.6 12.2-14.4h-7.1Z"/>'),
};
