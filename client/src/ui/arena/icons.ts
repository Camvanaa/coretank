const svg = (body: string, viewBox = "0 0 24 24") =>
    `<svg viewBox="${viewBox}" aria-hidden="true" focusable="false">${body}</svg>`;

export const ICONS = {
    gear: svg('<path fill="#fff" fill-rule="evenodd" d="M10.2 1.5h3.6l.55 2.75a8 8 0 0 1 2.2 1.27l2.65-.9 1.8 3.12-2.1 1.85a8 8 0 0 1 0 2.52l2.1 1.85-1.8 3.12-2.65-.9a8 8 0 0 1-2.2 1.27l-.55 2.75h-3.6l-.55-2.75a8 8 0 0 1-2.2-1.27l-2.65.9-1.8-3.12 2.1-1.85a8 8 0 0 1 0-2.52L3 7.74l1.8-3.12 2.65.9a8 8 0 0 1 2.2-1.27zM12 8.4a3.6 3.6 0 1 0 0 7.2 3.6 3.6 0 0 0 0-7.2z"/>'),
    keys: svg('<rect x="1.5" y="5" width="21" height="14" rx="2.6" fill="#fff"/><g fill="#0090b6"><rect x="4.4" y="8" width="2.4" height="2.4" rx=".5"/><rect x="8.1" y="8" width="2.4" height="2.4" rx=".5"/><rect x="11.8" y="8" width="2.4" height="2.4" rx=".5"/><rect x="15.5" y="8" width="4.1" height="2.4" rx=".5"/><rect x="4.4" y="11.5" width="4.1" height="2.4" rx=".5"/><rect x="9.8" y="11.5" width="2.4" height="2.4" rx=".5"/><rect x="13.5" y="11.5" width="2.4" height="2.4" rx=".5"/><rect x="17.2" y="11.5" width="2.4" height="2.4" rx=".5"/><rect x="7" y="15" width="10" height="2" rx=".5"/></g>'),
    code: svg('<path fill="none" stroke="#fff" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" d="M8.5 6.5 3 12l5.5 5.5M15.5 6.5 21 12l-5.5 5.5M13.6 4.5l-3.2 15"/>'),
    close: svg('<path fill="none" stroke="#cccccc" stroke-width="4" stroke-linecap="round" d="M5 5l14 14M19 5 5 19"/>'),
    play: svg('<path fill="#00a352" d="M5 3.2v17.6c0 .8.9 1.3 1.6.9l14.1-8.8c.6-.4.6-1.4 0-1.8L6.6 2.3C5.9 1.9 5 2.4 5 3.2z"/>'),
    check: svg('<path fill="none" stroke="#fff" stroke-width="4" stroke-linecap="round" stroke-linejoin="round" d="M4.5 12.5l5 5 10-11"/>'),
    plus: svg('<path fill="none" stroke="#000" stroke-width="5" stroke-linecap="square" d="M12 3v18M3 12h18"/>'),
    arrow: svg('<path fill="#fff" d="M8 4.5v15c0 .8.9 1.2 1.5.7l8.6-7.5a.9.9 0 0 0 0-1.4L9.5 3.8C8.9 3.3 8 3.7 8 4.5z"/>'),
    alloy: svg('<polygon points="12,2 21,7 21,17 12,22 3,17 3,7" fill="#ffe869" stroke="#8a6508" stroke-width="2.2" stroke-linejoin="round"/><polygon points="12,5.6 17.5,8.8 17.5,15.2 12,18.4 6.5,15.2 6.5,8.8" fill="#ffb830" opacity=".7"/>'),
    more: svg('<circle cx="5.5" cy="12" r="2.2" fill="#fff"/><circle cx="12" cy="12" r="2.2" fill="#fff"/><circle cx="18.5" cy="12" r="2.2" fill="#fff"/>'),
    chat: svg('<path fill="#fff" stroke="#222" stroke-width="1.6" stroke-linejoin="round" d="M4 5.5A2.5 2.5 0 0 1 6.5 3h11A2.5 2.5 0 0 1 20 5.5v8A2.5 2.5 0 0 1 17.5 16H10l-4.5 4v-4H6.5A2.5 2.5 0 0 1 4 13.5z"/>'),
    phrases: svg('<path fill="#fff" stroke="#222" stroke-width="1.6" stroke-linejoin="round" d="M4 5.5A2.5 2.5 0 0 1 6.5 3h11A2.5 2.5 0 0 1 20 5.5v8A2.5 2.5 0 0 1 17.5 16H10l-4.5 4v-4H6.5A2.5 2.5 0 0 1 4 13.5z"/><path fill="#0090b6" d="M12.6 5.5 8.8 10.5h2.9l-.7 3.8 4.2-5.3h-2.9z"/>'),
    send: svg('<path fill="#fff" d="M3.5 4.2 21 12 3.5 19.8l2.2-6.2L14 12 5.7 10.4z"/>'),
    copy: svg('<rect x="9" y="9" width="11" height="11" rx="2" fill="#fff" stroke="#222" stroke-width="1.8"/><path fill="none" stroke="#fff" stroke-width="2.2" stroke-linecap="round" d="M6 15H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v1"/>'),
    warn: svg('<path fill="#ffe869" stroke="#2b2f34" stroke-width="2" stroke-linejoin="round" d="M12 3 22 20H2z"/><rect x="11" y="9" width="2" height="5.2" rx="1" fill="#2b2f34"/><circle cx="12" cy="17" r="1.2" fill="#2b2f34"/>'),
    checkIn: svg('<rect x="3" y="5" width="18" height="16" rx="2.5" fill="none" stroke="#fff" stroke-width="2.2"/><path fill="none" stroke="#fff" stroke-width="2.2" stroke-linecap="round" d="M8 3v4M16 3v4M3 10h18"/><path fill="none" stroke="#ffe869" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" d="M8.2 15.2 10.8 17.6 15.8 12.6"/>'),
};
