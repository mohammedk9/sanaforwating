/**
 * أيقونات SVG خطية صغيرة (بديل الإيموجي في الواجهة كلها).
 */
export type IconName =
  | 'home' | 'coffee' | 'gamepad' | 'spark' | 'user' | 'gear'
  | 'brain' | 'bulb' | 'cards' | 'palette' | 'bean' | 'cup' | 'tower' | 'merge' | 'knife'
  | 'check' | 'close' | 'arrow' | 'play' | 'restart' | 'sound' | 'mute' | 'bell'
  | 'heart' | 'heartOff' | 'medal' | 'trophy' | 'star' | 'gift' | 'tag' | 'cart' | 'pin'
  | 'search' | 'download' | 'upload' | 'plus' | 'door' | 'copy' | 'lock' | 'warn'
  | 'target' | 'snow' | 'flame' | 'bolt' | 'faceSmile' | 'faceNeutral' | 'faceSad' | 'faceAngry';

const PATHS: Record<IconName, string> = {
  home: '<path d="M4 11.5 12 4l8 7.5"/><path d="M6 10v9h12v-9"/><path d="M10 19v-5h4v5"/>',
  coffee: '<path d="M5 9h11v6a5 5 0 0 1-5 5H10a5 5 0 0 1-5-5z"/><path d="M16 10h1.5a2.5 2.5 0 0 1 0 5H16"/><path d="M8.5 3c-.8 1 .8 2 0 3M12 3c-.8 1 .8 2 0 3"/>',
  gamepad: '<rect x="3" y="7" width="18" height="11" rx="5"/><path d="M8 11v4M6 13h4"/><circle cx="15.5" cy="11.5" r="1" fill="currentColor" stroke="none"/><circle cx="18" cy="14" r="1" fill="currentColor" stroke="none"/>',
  spark: '<path d="M12 3l1.7 5.3L19 10l-5.3 1.7L12 17l-1.7-5.3L5 10l5.3-1.7z"/><path d="M19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8z"/>',
  user: '<circle cx="12" cy="8" r="3.6"/><path d="M5 20c1.2-3.6 3.9-5.4 7-5.4s5.8 1.8 7 5.4"/>',
  gear: '<circle cx="12" cy="12" r="3.2"/><path d="M12 3v3M12 18v3M3 12h3M18 12h3M5.6 5.6l2.1 2.1M16.3 16.3l2.1 2.1M18.4 5.6l-2.1 2.1M7.7 16.3l-2.1 2.1"/>',
  brain: '<path d="M9 4a3.5 3.5 0 0 0-3.5 3.5c-1.4.7-2.5 2-2.5 3.7 0 1 .4 1.9 1 2.6A3.5 3.5 0 0 0 7.5 20c.4 0 .8-.1 1.5-.5z"/><path d="M15 4a3.5 3.5 0 0 1 3.5 3.5c1.4.7 2.5 2 2.5 3.7 0 1-.4 1.9-1 2.6A3.5 3.5 0 0 1 16.5 20c-.4 0-.8-.1-1.5-.5z"/><path d="M12 4v16"/>',
  bulb: '<path d="M9.5 18h5M10.5 21h3"/><path d="M12 3a6 6 0 0 0-3.6 10.8c.7.6 1.1 1.3 1.3 2.2h4.6c.2-.9.6-1.6 1.3-2.2A6 6 0 0 0 12 3z"/>',
  cards: '<rect x="4" y="6" width="12" height="14" rx="2" transform="rotate(-6 10 13)"/><rect x="9" y="4" width="12" height="14" rx="2" transform="rotate(6 15 11)"/><path d="M14.5 8.5l1 2.2 2.3.9-2.3.9-1 2.2-1-2.2-2.3-.9 2.3-.9z"/>',
  palette: '<path d="M12 3a9 9 0 1 0 0 18c1.2 0 1.8-.9 1.8-1.8 0-.5-.2-.9-.5-1.2-.3-.4-.5-.8-.5-1.3 0-1 .8-1.8 1.8-1.8H17a4 4 0 0 0 4-4c0-4.4-4-7.9-9-7.9z"/><circle cx="7.5" cy="10.5" r="1.1" fill="currentColor" stroke="none"/><circle cx="12" cy="7.5" r="1.1" fill="currentColor" stroke="none"/><circle cx="16.5" cy="10.5" r="1.1" fill="currentColor" stroke="none"/>',
  bean: '<ellipse cx="12" cy="12" rx="6.5" ry="8.5"/><path d="M12 3.8c-3 2.6 3 5.4 0 8.2-3 2.8 3 5.6 0 8.2"/>',
  cup: '<path d="M5 10h11v5a5 5 0 0 1-5 5H10a5 5 0 0 1-5-5z"/><path d="M16 11h1.5a2.5 2.5 0 0 1 0 5H16"/><ellipse cx="10.5" cy="10" rx="5.5" ry="1.6"/>',
  tower: '<path d="M6 20h12M7.5 20v-3.5M16.5 20v-3.5M8.5 16.5h7M9.5 16.5V13M14.5 16.5V13M10.5 13h3M11 13V9.5M13 9.5h2M12 9.5V6"/>',
  merge: '<circle cx="7" cy="6" r="2.6"/><circle cx="17" cy="6" r="2.6"/><circle cx="12" cy="18" r="2.6"/><path d="M9.3 7.6 10.8 16M14.7 7.6 13.2 16M9.6 6h4.8"/>',
  knife: '<path d="M4 20c6 0 11-4.5 12.5-11L18 4c-5 .5-9.5 3-12 7.5C4.8 13.8 4 17 4 20z"/><path d="M4 20l-1 1M7.5 15.5 4 20"/>',
  check: '<path d="M4.5 12.5 9.5 17.5 19.5 6.5"/>',
  close: '<path d="M6 6l12 12M18 6 6 18"/>',
  arrow: '<path d="M4 12h15M14 6l6 6-6 6"/>',
  play: '<path d="M8 5.5v13l11-6.5z" fill="currentColor" stroke="none"/>',
  restart: '<path d="M4.5 8a8 8 0 1 1-.5 5"/><path d="M4 3.5V8h4.5"/>',
  sound: '<path d="M4 9.5v5h3.5L12 19V5L7.5 9.5z"/><path d="M15.5 9a4.5 4.5 0 0 1 0 6M18 6.5a8 8 0 0 1 0 11"/>',
  mute: '<path d="M4 9.5v5h3.5L12 19V5L7.5 9.5z"/><path d="M16 9.5l5 5M21 9.5l-5 5"/>',
  bell: '<path d="M6 16v-5a6 6 0 0 1 12 0v5l1.5 3h-15z"/><path d="M10 21a2.2 2.2 0 0 0 4 0"/>',
  heart: '<path d="M12 20s-7.5-4.6-9.3-9A5.2 5.2 0 0 1 12 6.2 5.2 5.2 0 0 1 21.3 11C19.5 15.4 12 20 12 20z"/>',
  heartOff: '<path d="M12 20s-7.5-4.6-9.3-9A5.2 5.2 0 0 1 12 6.2 5.2 5.2 0 0 1 21.3 11C19.5 15.4 12 20 12 20z"/><path d="M4 4l16 16"/>',
  medal: '<circle cx="12" cy="14" r="4.5"/><path d="M9.5 10 7 3.5h4L12 7l1-3.5h4L14.5 10"/>',
  trophy: '<path d="M7 4h10v5a5 5 0 0 1-10 0z"/><path d="M7 5H4a3 3 0 0 0 3 4M17 5h3a3 3 0 0 1-3 4M12 14v3M8.5 20.5h7M12 17v3.5"/>',
  star: '<path d="M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8L3.5 9.7l5.9-.9z"/>',
  gift: '<rect x="4" y="10" width="16" height="10" rx="1.5"/><path d="M12 10v10M3.5 7.5h17V10h-17z"/><path d="M12 7.5C10 7.5 8.5 6.4 8.5 5 8.5 3.6 9.6 2.7 10.8 3c1 .3 1.2 1.5 1.2 4.5zM12 7.5c2 0 3.5-1.1 3.5-2.5 0-1.4-1.1-2.3-2.3-2-1 .3-1.2 1.5-1.2 4.5z"/>',
  tag: '<path d="M3.5 12.5v-8a1 1 0 0 1 1-1h8L21 12a2 2 0 0 1 0 2.8l-7.2 7.2a2 2 0 0 1-2.8 0L3.5 14.5z"/><circle cx="8" cy="8" r="1.3" fill="currentColor" stroke="none"/>',
  cart: '<circle cx="9.5" cy="20" r="1.4"/><circle cx="17.5" cy="20" r="1.4"/><path d="M3 4h2.5l2.2 11h10.6L20.5 8H6"/>',
  pin: '<path d="M12 21s-6.5-5.6-6.5-10.5a6.5 6.5 0 0 1 13 0C18.5 15.4 12 21 12 21z"/><circle cx="12" cy="10.5" r="2.3"/>',
  search: '<circle cx="11" cy="11" r="6.5"/><path d="M16 16l4.5 4.5"/>',
  download: '<path d="M12 4v11M7 10.5l5 5 5-5M5 20h14"/>',
  upload: '<path d="M12 15V4M7 8.5l5-5 5 5M5 20h14"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  door: '<path d="M14 4h6v16h-6"/><path d="M3 12h11M10 8.5 13.5 12 10 15.5"/>',
  copy: '<rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>',
  lock: '<rect x="5.5" y="11" width="13" height="9" rx="2"/><path d="M8.5 11V8a3.5 3.5 0 0 1 7 0v3"/>',
  warn: '<path d="M12 4 2.8 20h18.4z"/><path d="M12 10v4.5"/><circle cx="12" cy="17.2" r="1" fill="currentColor" stroke="none"/>',
  target: '<circle cx="12" cy="12" r="8.5"/><circle cx="12" cy="12" r="4.8"/><circle cx="12" cy="12" r="1.4" fill="currentColor" stroke="none"/>',
  snow: '<path d="M12 3v18M4.5 7.5l15 9M19.5 7.5l-15 9M12 3l-2 2.5M12 3l2 2.5M12 21l-2-2.5M12 21l2-2.5"/>',
  flame: '<path d="M12 3s5.5 4.8 5.5 9.5a5.5 5.5 0 0 1-11 0c0-2 1-3.8 2.2-5.2.3 1.4 1 2.4 2.1 3C10.3 7.6 11 5 12 3z"/>',
  bolt: '<path d="M13 2.5 4.5 13.5H11L9.5 21.5 19 10h-6.5z"/>',
  faceSmile: '<circle cx="12" cy="12" r="8.5"/><circle cx="9" cy="10" r="1" fill="currentColor" stroke="none"/><circle cx="15" cy="10" r="1" fill="currentColor" stroke="none"/><path d="M8.5 15a4.5 4.5 0 0 0 7 0"/>',
  faceNeutral: '<circle cx="12" cy="12" r="8.5"/><circle cx="9" cy="10" r="1" fill="currentColor" stroke="none"/><circle cx="15" cy="10" r="1" fill="currentColor" stroke="none"/><path d="M8.5 15.2h7"/>',
  faceSad: '<circle cx="12" cy="12" r="8.5"/><circle cx="9" cy="10" r="1" fill="currentColor" stroke="none"/><circle cx="15" cy="10" r="1" fill="currentColor" stroke="none"/><path d="M8.5 16.2a4.5 4.5 0 0 1 7 0"/>',
  faceAngry: '<circle cx="12" cy="12" r="8.5"/><circle cx="9" cy="10.5" r="1" fill="currentColor" stroke="none"/><circle cx="15" cy="10.5" r="1" fill="currentColor" stroke="none"/><path d="M8 7.5l2.4 1.8M16 7.5l-2.4 1.8M8.5 16.5a4.5 4.5 0 0 0 7 0"/>',
};

/** أيقونة SVG موحّدة (الحجم يُضبط من CSS بـ ‎.ico‎). */
export function icon(name: IconName, cls = 'ico'): string {
  return `<svg class="${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${PATHS[name]}</svg>`;
}
