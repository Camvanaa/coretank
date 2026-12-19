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
};
