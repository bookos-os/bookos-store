import { resolverContraste } from './contraste.js';

const invoke = (cmd, args) => window.__TAURI__.core.invoke(cmd, args);
const tauriWin = () => window.__TAURI__.window.getCurrentWindow();
const $ = (s, r=document) => r.querySelector(s);

let allApps = [];
let carga = 'cargando';       // cargando | lista | error
let motivoCarga = '';         // lo que contestó el backend cuando carga === 'error'
let refrescando = false;
let ruta = 'discover';        // discover | installed | updates | settings | cat:<categoría>
let busqueda = '';
let pmInfo = { pm: 'pacman', exts: ['.pkg.tar.zst'] };
let currentApp = null;        // app object when in detail view, else null
let lightboxIdx = -1;         // open screenshot index, -1 closed
let origenCaptura;
let origenFicha;
let scrollLista = 0;          // para volver de una ficha al punto donde se estaba
let op = null;                // { text, pct (null = indeterminada), cancellable }
let fallo = null;             // { pkg, stage, file, msg, retry } — último error de operación
let canal = 'stable';         // stable | beta | dev — lo guarda el backend, se lee al arrancar

// ───── i18n ─────
// El idioma y el tema se eligen en Ajustes de BookOS, no por ventana.
const i18n = (k, v) => window.BookosI18n.t(k, v);
const lang = () => window.BookosI18n.getLang();

// Pick localized string from app: try `<field>_<lang>`, fall back to base field.
function pickL(obj, field) {
  const l = lang();
  if (l !== 'es') {
    const v = obj[field + '_' + l];
    if (v) return v;
  }
  return obj[field] || '';
}
const getLabel = a => pickL(a, 'label') || a.pkg;
const getDesc  = a => pickL(a, 'description');
const getNotes = r => pickL(r || {}, 'notes');
const verCorta = v => String(v).split('-')[0];

function assetCompat(asset, pm) {
  if (!asset || !asset.name) return false;
  const k = (asset.kind || '').toLowerCase();
  if (k) {
    if (pm === 'pacman' && k === 'pacman') return true;
    if (pm === 'dnf'    && (k === 'dnf' || k === 'rpm')) return true;
    if (pm === 'apt'    && (k === 'apt' || k === 'deb')) return true;
    if (k === 'appimage') return true;
    return false;
  }
  const n = asset.name.toLowerCase();
  if (pm === 'pacman') return n.endsWith('.pkg.tar.zst');
  if (pm === 'dnf')    return n.endsWith('.rpm');
  if (pm === 'apt')    return n.endsWith('.deb');
  return false;
}
const assetDe = a => (a.release_assets || []).find(x => assetCompat(x, pmInfo.pm || 'pacman'));

const iconCache = new Map();
window.addEventListener('contextmenu', e => e.preventDefault());

function trustedAssetUrl(u) {
  if (!u || typeof u !== 'string') return '';
  try {
    const p = new URL(u);
    if (p.protocol === 'https:' && p.hostname === 'bookos.es') return p.href;
  } catch {}
  return '';
}

const isCommunity = a => (a?.trust || 'official').toLowerCase() === 'community';
// Solo se marca lo que no es estable: la chip es una advertencia, no decoración.
const CANALES = ['stable', 'beta', 'dev'];
const esPrevia = a => a?.channel === 'beta' || a?.channel === 'dev';
const canalChip = ch => `<span class="trust-chip ${ch}">${escapeHtml(i18n('channel.' + ch))}</span>`;
const trustBadge = a => `<span class="trust-chip ${isCommunity(a) ? 'community' : 'official'}">${escapeHtml(i18n(isCommunity(a) ? 'trust.community' : 'trust.official'))}</span>`;

async function getIcon(name, iconUrl) {
  if (iconCache.has(name)) return;
  let data = await invoke('get_icon', { name }).catch(() => '');
  const safeIconUrl = trustedAssetUrl(iconUrl);
  if (!data && safeIconUrl) {
    // Sin icono no se rompe nada: la app sale con su inicial.
    data = await fetch(safeIconUrl, { cache: 'no-store' })
      .then(r => r.ok ? r.blob() : null)
      .then(blob => blob && new Promise(res => { const fr = new FileReader(); fr.onload = () => res(fr.result); fr.readAsDataURL(blob); }))
      .catch(() => '');
  }
  iconCache.set(name, data || '');
}

function iconHtml(app, cls='') {
  const data = iconCache.get(app.icon || app.pkg);
  return `<span class="app-ico ${cls}" aria-hidden="true">${data
    ? `<img src="${data}" alt="" draggable="false">`
    : `<span>${escapeHtml((getLabel(app) || '?')[0].toUpperCase())}</span>`}</span>`;
}

// ───── ICONOS ─────
// Sistema B: Heroicons 2.1.5 outline de BookOS-HIG, trazo 2. Licencia en heroicons.LICENSE.
const TRAZOS = {
  download: 'M3 16.5v2.25A2.25 2.25 0 0 0 5.25 21h13.5A2.25 2.25 0 0 0 21 18.75V16.5M16.5 12 12 16.5m0 0L7.5 12m4.5 4.5V3',
  refresh:  'M16.023 9.348h4.992v-.001M2.985 19.644v-4.992m0 0h4.992m-4.993 0 3.181 3.183a8.25 8.25 0 0 0 13.803-3.7M4.031 9.865a8.25 8.25 0 0 1 13.803-3.7l3.181 3.182m0-4.991v4.99',
  play:     'M5.25 5.653c0-.856.917-1.398 1.667-.986l11.54 6.347a1.125 1.125 0 0 1 0 1.972l-11.54 6.347a1.125 1.125 0 0 1-1.667-.986V5.653Z',
  check:    'm4.5 12.75 6 6 9-13.5',
  left:     'M15.75 19.5 8.25 12l7.5-7.5',
  right:    'm8.25 4.5 7.5 7.5-7.5 7.5',
  close:    'M6 18 18 6M6 6l12 12',
  warn:     'M12 9v3.75m-9.303 3.376c-.866 1.5.217 3.374 1.948 3.374h14.71c1.73 0 2.813-1.874 1.948-3.374L13.949 3.378c-.866-1.5-3.032-1.5-3.898 0L2.697 16.126ZM12 15.75h.007v.008H12v-.008Z',
  external: 'M13.5 6H5.25A2.25 2.25 0 0 0 3 8.25v10.5A2.25 2.25 0 0 0 5.25 21h10.5A2.25 2.25 0 0 0 18 18.75V10.5m-10.5 6L21 3m0 0h-5.25M21 3v5.25',
  search:   'm21 21-5.197-5.197m0 0A7.5 7.5 0 1 0 5.196 5.196a7.5 7.5 0 0 0 10.607 10.607Z',
  grid:     'M3.75 6A2.25 2.25 0 0 1 6 3.75h2.25A2.25 2.25 0 0 1 10.5 6v2.25a2.25 2.25 0 0 1-2.25 2.25H6a2.25 2.25 0 0 1-2.25-2.25V6ZM3.75 15.75A2.25 2.25 0 0 1 6 13.5h2.25a2.25 2.25 0 0 1 2.25 2.25V18a2.25 2.25 0 0 1-2.25 2.25H6A2.25 2.25 0 0 1 3.75 18v-2.25ZM13.5 6a2.25 2.25 0 0 1 2.25-2.25H18A2.25 2.25 0 0 1 20.25 6v2.25A2.25 2.25 0 0 1 18 10.5h-2.25a2.25 2.25 0 0 1-2.25-2.25V6ZM13.5 15.75a2.25 2.25 0 0 1 2.25-2.25H18a2.25 2.25 0 0 1 2.25 2.25V18A2.25 2.25 0 0 1 18 20.25h-2.25A2.25 2.25 0 0 1 13.5 18v-2.25Z',
};
const ico = (name, size=16, sw=2) =>
  `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round"><path d="${TRAZOS[name]}"/></svg>`;

// Sistema A: glifo relleno (Heroicons solid) sobre el color de la sección.
const RELLENOS = {
  star:    'M10.788 3.21c.448-1.077 1.976-1.077 2.424 0l2.082 5.006 5.404.434c1.164.093 1.636 1.545.749 2.305l-4.117 3.527 1.257 5.273c.271 1.136-.964 2.033-1.96 1.425L12 18.354 7.373 21.18c-.996.608-2.231-.29-1.96-1.425l1.257-5.273-4.117-3.527c-.887-.76-.415-2.212.749-2.305l5.404-.434 2.082-5.005Z',
  grid:    'M3 6a3 3 0 0 1 3-3h2.25a3 3 0 0 1 3 3v2.25a3 3 0 0 1-3 3H6a3 3 0 0 1-3-3V6Zm9.75 0a3 3 0 0 1 3-3H18a3 3 0 0 1 3 3v2.25a3 3 0 0 1-3 3h-2.25a3 3 0 0 1-3-3V6ZM3 15.75a3 3 0 0 1 3-3h2.25a3 3 0 0 1 3 3V18a3 3 0 0 1-3 3H6a3 3 0 0 1-3-3v-2.25Zm9.75 0a3 3 0 0 1 3-3H18a3 3 0 0 1 3 3V18a3 3 0 0 1-3 3h-2.25a3 3 0 0 1-3-3v-2.25Z',
  down:    'M12 2.25c-5.385 0-9.75 4.365-9.75 9.75s4.365 9.75 9.75 9.75 9.75-4.365 9.75-9.75S17.385 2.25 12 2.25Zm-.53 14.03a.75.75 0 0 0 1.06 0l3-3a.75.75 0 1 0-1.06-1.06l-1.72 1.72V8.25a.75.75 0 0 0-1.5 0v5.69l-1.72-1.72a.75.75 0 0 0-1.06 1.06l3 3Z',
  cog:     'M11.078 2.25c-.917 0-1.699.663-1.85 1.567L9.05 4.889c-.02.12-.115.26-.297.348a7.493 7.493 0 0 0-.986.57c-.166.115-.334.126-.45.083L6.3 5.508a1.875 1.875 0 0 0-2.282.819l-.922 1.597a1.875 1.875 0 0 0 .432 2.385l.84.692c.095.078.17.229.154.43a7.598 7.598 0 0 0 0 1.139c.015.2-.059.352-.153.43l-.841.692a1.875 1.875 0 0 0-.432 2.385l.922 1.597a1.875 1.875 0 0 0 2.282.818l1.019-.382c.115-.043.283-.031.45.082.312.214.641.405.985.57.182.088.277.228.297.35l.178 1.071c.151.904.933 1.567 1.85 1.567h1.844c.916 0 1.699-.663 1.85-1.567l.178-1.072c.02-.12.114-.26.297-.349.344-.165.673-.356.985-.57.167-.114.335-.125.45-.082l1.02.382a1.875 1.875 0 0 0 2.28-.819l.923-1.597a1.875 1.875 0 0 0-.432-2.385l-.84-.692c-.095-.078-.17-.229-.154-.43a7.614 7.614 0 0 0 0-1.139c-.016-.2.059-.352.153-.43l.84-.692c.708-.582.891-1.59.433-2.385l-.922-1.597a1.875 1.875 0 0 0-2.282-.818l-1.02.382c-.114.043-.282.031-.449-.083a7.49 7.49 0 0 0-.985-.57c-.183-.087-.277-.227-.297-.348l-.179-1.072a1.875 1.875 0 0 0-1.85-1.567h-1.843ZM12 15.75a3.75 3.75 0 1 0 0-7.5 3.75 3.75 0 0 0 0 7.5Z',
  refresh: 'M4.755 10.059a7.5 7.5 0 0 1 12.548-3.364l1.903 1.903h-3.183a.75.75 0 1 0 0 1.5h4.992a.75.75 0 0 0 .75-.75V4.356a.75.75 0 0 0-1.5 0v3.18l-1.9-1.9A9 9 0 0 0 3.306 9.67a.75.75 0 1 0 1.45.388Zm15.408 3.352a.75.75 0 0 0-.919.53 7.5 7.5 0 0 1-12.548 3.364l-1.902-1.903h3.183a.75.75 0 0 0 0-1.5H2.984a.75.75 0 0 0-.75.75v4.992a.75.75 0 0 0 1.5 0v-3.18l1.9 1.9a9 9 0 0 0 15.059-4.035.75.75 0 0 0-.53-.918Z',
  'briefcase': 'M7.5 5.25a3 3 0 0 1 3-3h3a3 3 0 0 1 3 3v.205c.933.085 1.857.197 2.774.334 1.454.218 2.476 1.483 2.476 2.917v3.033c0 1.211-.734 2.352-1.936 2.752A24.726 24.726 0 0 1 12 15.75c-2.73 0-5.357-.442-7.814-1.259-1.202-.4-1.936-1.541-1.936-2.752V8.706c0-1.434 1.022-2.7 2.476-2.917A48.814 48.814 0 0 1 7.5 5.455V5.25Zm7.5 0v.09a49.488 49.488 0 0 0-6 0v-.09a1.5 1.5 0 0 1 1.5-1.5h3a1.5 1.5 0 0 1 1.5 1.5Zm-3 8.25a.75.75 0 1 0 0-1.5.75.75 0 0 0 0 1.5Z M3 18.4v-2.796a4.3 4.3 0 0 0 .713.31A26.226 26.226 0 0 0 12 17.25c2.892 0 5.68-.468 8.287-1.335.252-.084.49-.189.713-.311V18.4c0 1.452-1.047 2.728-2.523 2.923-2.12.282-4.282.427-6.477.427a49.19 49.19 0 0 1-6.477-.427C4.047 21.128 3 19.852 3 18.4Z',
  'wrench-screwdriver': 'M12 6.75a5.25 5.25 0 0 1 6.775-5.025.75.75 0 0 1 .313 1.248l-3.32 3.319c.063.475.276.934.641 1.299.365.365.824.578 1.3.64l3.318-3.319a.75.75 0 0 1 1.248.313 5.25 5.25 0 0 1-5.472 6.756c-1.018-.086-1.87.1-2.309.634L7.344 21.3A3.298 3.298 0 1 1 2.7 16.657l8.684-7.151c.533-.44.72-1.291.634-2.309A5.342 5.342 0 0 1 12 6.75ZM4.117 19.125a.75.75 0 0 1 .75-.75h.008a.75.75 0 0 1 .75.75v.008a.75.75 0 0 1-.75.75h-.008a.75.75 0 0 1-.75-.75v-.008Z m10.076 8.64-2.201-2.2V4.874a.75.75 0 0 0-.364-.643l-3.75-2.25a.75.75 0 0 0-.916.113l-.75.75a.75.75 0 0 0-.113.916l2.25 3.75a.75.75 0 0 0 .643.364h1.564l2.062 2.062 1.575-1.297Z m12.556 17.329 4.183 4.182a3.375 3.375 0 0 0 4.773-4.773l-3.306-3.305a6.803 6.803 0 0 1-1.53.043c-.394-.034-.682-.006-.867.042a.589.589 0 0 0-.167.063l-3.086 3.748Zm3.414-1.36a.75.75 0 0 1 1.06 0l1.875 1.876a.75.75 0 1 1-1.06 1.06L15.97 17.03a.75.75 0 0 1 0-1.06Z',
  'globe-alt': 'M21.721 12.752a9.711 9.711 0 0 0-.945-5.003 12.754 12.754 0 0 1-4.339 2.708 18.991 18.991 0 0 1-.214 4.772 17.165 17.165 0 0 0 5.498-2.477ZM14.634 15.55a17.324 17.324 0 0 0 .332-4.647c-.952.227-1.945.347-2.966.347-1.021 0-2.014-.12-2.966-.347a17.515 17.515 0 0 0 .332 4.647 17.385 17.385 0 0 0 5.268 0ZM9.772 17.119a18.963 18.963 0 0 0 4.456 0A17.182 17.182 0 0 1 12 21.724a17.18 17.18 0 0 1-2.228-4.605ZM7.777 15.23a18.87 18.87 0 0 1-.214-4.774 12.753 12.753 0 0 1-4.34-2.708 9.711 9.711 0 0 0-.944 5.004 17.165 17.165 0 0 0 5.498 2.477ZM21.356 14.752a9.765 9.765 0 0 1-7.478 6.817 18.64 18.64 0 0 0 1.988-4.718 18.627 18.627 0 0 0 5.49-2.098ZM2.644 14.752c1.682.971 3.53 1.688 5.49 2.099a18.64 18.64 0 0 0 1.988 4.718 9.765 9.765 0 0 1-7.478-6.816ZM13.878 2.43a9.755 9.755 0 0 1 6.116 3.986 11.267 11.267 0 0 1-3.746 2.504 18.63 18.63 0 0 0-2.37-6.49ZM12 2.276a17.152 17.152 0 0 1 2.805 7.121c-.897.23-1.837.353-2.805.353-.968 0-1.908-.122-2.805-.353A17.151 17.151 0 0 1 12 2.276ZM10.122 2.43a18.629 18.629 0 0 0-2.37 6.49 11.266 11.266 0 0 1-3.746-2.504 9.754 9.754 0 0 1 6.116-3.985Z',
  'film': 'M1.5 5.625c0-1.036.84-1.875 1.875-1.875h17.25c1.035 0 1.875.84 1.875 1.875v12.75c0 1.035-.84 1.875-1.875 1.875H3.375A1.875 1.875 0 0 1 1.5 18.375V5.625Zm1.5 0v1.5c0 .207.168.375.375.375h1.5a.375.375 0 0 0 .375-.375v-1.5a.375.375 0 0 0-.375-.375h-1.5A.375.375 0 0 0 3 5.625Zm16.125-.375a.375.375 0 0 0-.375.375v1.5c0 .207.168.375.375.375h1.5A.375.375 0 0 0 21 7.125v-1.5a.375.375 0 0 0-.375-.375h-1.5ZM21 9.375A.375.375 0 0 0 20.625 9h-1.5a.375.375 0 0 0-.375.375v1.5c0 .207.168.375.375.375h1.5a.375.375 0 0 0 .375-.375v-1.5Zm0 3.75a.375.375 0 0 0-.375-.375h-1.5a.375.375 0 0 0-.375.375v1.5c0 .207.168.375.375.375h1.5a.375.375 0 0 0 .375-.375v-1.5Zm0 3.75a.375.375 0 0 0-.375-.375h-1.5a.375.375 0 0 0-.375.375v1.5c0 .207.168.375.375.375h1.5a.375.375 0 0 0 .375-.375v-1.5ZM4.875 18.75a.375.375 0 0 0 .375-.375v-1.5a.375.375 0 0 0-.375-.375h-1.5a.375.375 0 0 0-.375.375v1.5c0 .207.168.375.375.375h1.5ZM3.375 15h1.5a.375.375 0 0 0 .375-.375v-1.5a.375.375 0 0 0-.375-.375h-1.5a.375.375 0 0 0-.375.375v1.5c0 .207.168.375.375.375Zm0-3.75h1.5a.375.375 0 0 0 .375-.375v-1.5A.375.375 0 0 0 4.875 9h-1.5A.375.375 0 0 0 3 9.375v1.5c0 .207.168.375.375.375Zm4.125 0a.75.75 0 0 0 0 1.5h9a.75.75 0 0 0 0-1.5h-9Z',
  'document-text': 'M5.625 1.5c-1.036 0-1.875.84-1.875 1.875v17.25c0 1.035.84 1.875 1.875 1.875h12.75c1.035 0 1.875-.84 1.875-1.875V12.75A3.75 3.75 0 0 0 16.5 9h-1.875a1.875 1.875 0 0 1-1.875-1.875V5.25A3.75 3.75 0 0 0 9 1.5H5.625ZM7.5 15a.75.75 0 0 1 .75-.75h7.5a.75.75 0 0 1 0 1.5h-7.5A.75.75 0 0 1 7.5 15Zm.75 2.25a.75.75 0 0 0 0 1.5H12a.75.75 0 0 0 0-1.5H8.25Z M12.971 1.816A5.23 5.23 0 0 1 14.25 5.25v1.875c0 .207.168.375.375.375H16.5a5.23 5.23 0 0 1 3.434 1.279 9.768 9.768 0 0 0-6.963-6.963Z',
  'paint-brush': 'M20.599 1.5c-.376 0-.743.111-1.055.32l-5.08 3.385a18.747 18.747 0 0 0-3.471 2.987 10.04 10.04 0 0 1 4.815 4.815 18.748 18.748 0 0 0 2.987-3.472l3.386-5.079A1.902 1.902 0 0 0 20.599 1.5Zm-8.3 14.025a18.76 18.76 0 0 0 1.896-1.207 8.026 8.026 0 0 0-4.513-4.513A18.75 18.75 0 0 0 8.475 11.7l-.278.5a5.26 5.26 0 0 1 3.601 3.602l.502-.278ZM6.75 13.5A3.75 3.75 0 0 0 3 17.25a1.5 1.5 0 0 1-1.601 1.497.75.75 0 0 0-.7 1.123 5.25 5.25 0 0 0 9.8-2.62 3.75 3.75 0 0 0-3.75-3.75Z',
  'code-bracket': 'M14.447 3.026a.75.75 0 0 1 .527.921l-4.5 16.5a.75.75 0 0 1-1.448-.394l4.5-16.5a.75.75 0 0 1 .921-.527ZM16.72 6.22a.75.75 0 0 1 1.06 0l5.25 5.25a.75.75 0 0 1 0 1.06l-5.25 5.25a.75.75 0 1 1-1.06-1.06L21.44 12l-4.72-4.72a.75.75 0 0 1 0-1.06Zm-9.44 0a.75.75 0 0 1 0 1.06L2.56 12l4.72 4.72a.75.75 0 0 1-1.06 1.06L.97 12.53a.75.75 0 0 1 0-1.06l5.25-5.25a.75.75 0 0 1 1.06 0Z',
  'academic-cap': 'M11.7 2.805a.75.75 0 0 1 .6 0A60.65 60.65 0 0 1 22.83 8.72a.75.75 0 0 1-.231 1.337 49.948 49.948 0 0 0-9.902 3.912l-.003.002c-.114.06-.227.119-.34.18a.75.75 0 0 1-.707 0A50.88 50.88 0 0 0 7.5 12.173v-.224c0-.131.067-.248.172-.311a54.615 54.615 0 0 1 4.653-2.52.75.75 0 0 0-.65-1.352 56.123 56.123 0 0 0-4.78 2.589 1.858 1.858 0 0 0-.859 1.228 49.803 49.803 0 0 0-4.634-1.527.75.75 0 0 1-.231-1.337A60.653 60.653 0 0 1 11.7 2.805Z M13.06 15.473a48.45 48.45 0 0 1 7.666-3.282c.134 1.414.22 2.843.255 4.284a.75.75 0 0 1-.46.711 47.87 47.87 0 0 0-8.105 4.342.75.75 0 0 1-.832 0 47.87 47.87 0 0 0-8.104-4.342.75.75 0 0 1-.461-.71c.035-1.442.121-2.87.255-4.286.921.304 1.83.634 2.726.99v1.27a1.5 1.5 0 0 0-.14 2.508c-.09.38-.222.753-.397 1.11.452.213.901.434 1.346.66a6.727 6.727 0 0 0 .551-1.607 1.5 1.5 0 0 0 .14-2.67v-.645a48.549 48.549 0 0 1 3.44 1.667 2.25 2.25 0 0 0 2.12 0Z M4.462 19.462c.42-.419.753-.89 1-1.395.453.214.902.435 1.347.662a6.742 6.742 0 0 1-1.286 1.794.75.75 0 0 1-1.06-1.06Z',
  'puzzle-piece': 'M11.25 5.337c0-.355-.186-.676-.401-.959a1.647 1.647 0 0 1-.349-1.003c0-1.036 1.007-1.875 2.25-1.875S15 2.34 15 3.375c0 .369-.128.713-.349 1.003-.215.283-.401.604-.401.959 0 .332.278.598.61.578 1.91-.114 3.79-.342 5.632-.676a.75.75 0 0 1 .878.645 49.17 49.17 0 0 1 .376 5.452.657.657 0 0 1-.66.664c-.354 0-.675-.186-.958-.401a1.647 1.647 0 0 0-1.003-.349c-1.035 0-1.875 1.007-1.875 2.25s.84 2.25 1.875 2.25c.369 0 .713-.128 1.003-.349.283-.215.604-.401.959-.401.31 0 .557.262.534.571a48.774 48.774 0 0 1-.595 4.845.75.75 0 0 1-.61.61c-1.82.317-3.673.533-5.555.642a.58.58 0 0 1-.611-.581c0-.355.186-.676.401-.959.221-.29.349-.634.349-1.003 0-1.035-1.007-1.875-2.25-1.875s-2.25.84-2.25 1.875c0 .369.128.713.349 1.003.215.283.401.604.401.959a.641.641 0 0 1-.658.643 49.118 49.118 0 0 1-4.708-.36.75.75 0 0 1-.645-.878c.293-1.614.504-3.257.629-4.924A.53.53 0 0 0 5.337 15c-.355 0-.676.186-.959.401-.29.221-.634.349-1.003.349-1.036 0-1.875-1.007-1.875-2.25s.84-2.25 1.875-2.25c.369 0 .713.128 1.003.349.283.215.604.401.959.401a.656.656 0 0 0 .659-.663 47.703 47.703 0 0 0-.31-4.82.75.75 0 0 1 .83-.832c1.343.155 2.703.254 4.077.294a.64.64 0 0 0 .657-.642Z',
  'beaker': 'M10.5 3.798v5.02a3 3 0 0 1-.879 2.121l-2.377 2.377a9.845 9.845 0 0 1 5.091 1.013 8.315 8.315 0 0 0 5.713.636l.285-.071-3.954-3.955a3 3 0 0 1-.879-2.121v-5.02a23.614 23.614 0 0 0-3 0Zm4.5.138a.75.75 0 0 0 .093-1.495A24.837 24.837 0 0 0 12 2.25a25.048 25.048 0 0 0-3.093.191A.75.75 0 0 0 9 3.936v4.882a1.5 1.5 0 0 1-.44 1.06l-6.293 6.294c-1.62 1.621-.903 4.475 1.471 4.88 2.686.46 5.447.698 8.262.698 2.816 0 5.576-.239 8.262-.697 2.373-.406 3.092-3.26 1.47-4.881L15.44 9.879A1.5 1.5 0 0 1 15 8.818V3.936Z',
  'computer-desktop': 'M2.25 5.25a3 3 0 0 1 3-3h13.5a3 3 0 0 1 3 3V15a3 3 0 0 1-3 3h-3v.257c0 .597.237 1.17.659 1.591l.621.622a.75.75 0 0 1-.53 1.28h-9a.75.75 0 0 1-.53-1.28l.621-.622a2.25 2.25 0 0 0 .659-1.59V18h-3a3 3 0 0 1-3-3V5.25Zm1.5 0v7.5a1.5 1.5 0 0 0 1.5 1.5h13.5a1.5 1.5 0 0 0 1.5-1.5v-7.5a1.5 1.5 0 0 0-1.5-1.5H5.25a1.5 1.5 0 0 0-1.5 1.5Z',
};
const navIco = (name, color) =>
  `<span class="nav-ico" aria-hidden="true" style="background:var(--icono-${color})"><svg viewBox="0 0 24 24"><path fill-rule="evenodd" clip-rule="evenodd" d="${RELLENOS[name]}"/></svg></span>`;
// La categoría del catálogo también identifica la ruta, incluso al cambiar de idioma.
const CATEGORIAS = new Map([
  ['Productividad', ['briefcase', 'purple']],
  ['Utilidades', ['wrench-screwdriver', 'indigo']],
  ['Internet', ['globe-alt', 'teal']],
  ['Multimedia', ['film', 'pink']],
  ['Oficina', ['document-text', 'indigo']],
  ['Gráficos', ['paint-brush', 'purple']],
  ['Desarrollo', ['code-bracket', 'teal']],
  ['Educación', ['academic-cap', 'green']],
  ['Juegos', ['puzzle-piece', 'orange']],
  ['Ciencia', ['beaker', 'green']],
  ['Sistema', ['computer-desktop', 'gray']],
]);
const nombreCategoria = c => lang() === 'en' && CATEGORIAS.has(c) ? i18n('category.' + c) : c;
const iconoCategoria = c => navIco(...(CATEGORIAS.get(c) || ['grid', 'gray']));

// ───── TEMA ─────
async function applyTheme() {
  const sys = await invoke('detect_system_theme').catch(() => 'auto');
  const root = document.documentElement;
  root.classList.toggle('dark-mode', sys === 'dark');
  root.classList.toggle('light-mode', sys === 'light');
  resolverContraste();
}

// ───── TOAST ─────
let toastTimer;
function toast(msg){const t=$('#toast');t.textContent=msg;t.classList.add('show');clearTimeout(toastTimer);toastTimer=setTimeout(()=>t.classList.remove('show'),3000);}

const errMsg = e => typeof e === 'string' ? e : (e.message || JSON.stringify(e));

// ───── LOAD APPS ─────
async function loadApps() {
  pmInfo = await invoke('pm_info').catch(() => pmInfo);
  let apps;
  try {
    apps = await invoke('list_apps');
  } catch (e) {
    // Con apps ya en pantalla no se tira la vista por un refresco fallido.
    if (allApps.length) { toast(i18n('errCatalog', { m: errMsg(e).slice(0, 140) })); return; }
    carga = 'error';
    motivoCarga = errMsg(e);
    render();
    return;
  }
  for (const a of apps) {
    a.release_assets = a.assets || [];
    a.manual = a.installed === 'manual';  // binary present, not tracked by pm
    a.has_update = !!(a.installed && a.available && !a.manual) && (cmpVer(a.available, verCorta(a.installed)) > 0 || a.changed);
  }
  await Promise.all(apps.map(a => getIcon(a.icon || a.pkg, a.icon_url)));
  if (currentApp) {
    // El listado no trae el historial: se conserva el que ya se había pedido.
    const nueva = apps.find(x => x.pkg === currentApp.pkg) || null;
    if (nueva) nueva.releases = currentApp.releases;
    currentApp = nueva;
  }
  allApps = apps;
  carga = 'lista';
  if (ruta.startsWith('cat:') && !apps.some(a => 'cat:' + a.category === ruta)) ruta = 'discover';
  render();
}

async function cambiarCanal(nuevo) {
  if (nuevo === canal) return;
  try { await invoke('set_channel', { channel: nuevo }); }
  catch (e) { toast(i18n('err', { m: errMsg(e) })); return; }
  canal = nuevo;
  render();
  toast(i18n('channelSet', { c: i18n('channel.' + nuevo) }));
  // El catálogo en caché trae todos los canales: basta con volver a resolverlo.
  await loadApps();
}

async function refrescar() {
  if (refrescando) return;
  refrescando = true;
  $('#page [data-act="refresh"]')?.classList.add('girando');
  await invoke('clear_catalog_cache');
  iconCache.clear();
  if (carga === 'error') { carga = 'cargando'; render(); }
  await loadApps();
  refrescando = false;
  $('#page [data-act="refresh"]')?.classList.remove('girando');
}

function cmpVer(a,b){
  const pa=a.split(/[.\-+]/).map(s=>parseInt(s,10)||0);
  const pb=b.split(/[.\-+]/).map(s=>parseInt(s,10)||0);
  for (let i=0;i<Math.max(pa.length,pb.length);i++){const x=pa[i]||0,y=pb[i]||0;if(x!==y) return x-y;}
  return 0;
}

function escapeHtml(s){return (s||'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');}

// ───── NAVEGACIÓN ─────
function ir(nueva) {
  ruta = nueva;
  currentApp = null;
  fallo = null;
  busqueda = '';
  $('#search').value = '';
  $('#search-x').classList.add('hidden');
  abrirNavegacion(false);
  render(true);
  enfocarCabecera();
}

function abrirNavegacion(abierta) {
  $('#nav-toggle').setAttribute('aria-expanded', String(abierta));
  $('#sb').classList.toggle('nav-abierta', abierta);
}

function enfocarCabecera() {
  ($('#page h2') || $('#page')).focus({ preventScroll: true });
}

const CONTROLES_REPINTADOS = '#sb [data-ruta], #page [data-act], #page [data-abrir]';

function recuperarFoco(origen) {
  if (origen?.isConnected && !origen.disabled) {
    origen.focus({ preventScroll: true });
    return;
  }
  if (origen && Object.keys(origen.dataset).length) {
    const candidatos = [...document.querySelectorAll(CONTROLES_REPINTADOS)].filter(el =>
      !el.disabled && Object.entries(origen.dataset).every(([clave, valor]) => el.dataset[clave] === valor));
    const reemplazo = candidatos.find(el => el.className === origen.className) || candidatos[0];
    if (reemplazo) {
      reemplazo.focus({ preventScroll: true });
      return;
    }
  }
  enfocarCabecera();
}

function render(entrada=false) {
  const foco = document.activeElement;
  const conservarFoco = foco.matches(CONTROLES_REPINTADOS + ', #page h2');
  renderSidebar();
  const page = $('#page');
  page.innerHTML = paginaHtml();
  if (entrada) {
    // Solo al navegar: un repintado por datos nuevos no repite la entrada.
    page.classList.remove('page-enter');
    void page.offsetWidth;
    page.classList.add('page-enter');
    page.parentElement.scrollTop = 0;
  }
  paintProgress();
  if (!entrada && conservarFoco) recuperarFoco(foco);
}

function renderSidebar() {
  const cats = [...new Set(allApps.map(a => a.category))];
  const nUpd = allApps.filter(a => a.has_update).length;
  const item = (r, icono, texto, extra='') =>
    `<button class="item" data-ruta="${escapeHtml(r)}"${!busqueda && ruta === r ? ' aria-current="page"' : ''}>${icono}<span class="item-text">${escapeHtml(texto)}</span>${extra}</button>`;
  $('#sb').innerHTML = `
    <div class="card">${item('discover', navIco('star', 'orange'), i18n('nav.discover'))}</div>
    ${cats.length ? `<div class="card">${cats.map(c => item('cat:' + c, iconoCategoria(c), nombreCategoria(c))).join('')}</div>` : ''}
    <div class="card">
      ${item('installed', navIco('down', 'green'), i18n('nav.installed'))}
      ${item('updates', navIco('refresh', 'teal'), i18n('nav.updates'), nUpd ? `<span class="badge">${nUpd}</span>` : '')}
    </div>
    <div class="card">${item('settings', navIco('cog', 'gray'), i18n('nav.settings'))}</div>`;
}

const cabecera = (titulo, acciones='') => `
  <div class="page-header">
    <h2 class="page-title" tabindex="-1">${escapeHtml(titulo)}</h2>
    <div class="header-actions">${acciones}<button class="icon-btn${refrescando ? ' girando' : ''}" data-act="refresh" title="${escapeHtml(i18n('refresh'))}" aria-label="${escapeHtml(i18n('refresh'))}">${ico('refresh', 18)}</button></div>
  </div>`;

const estado = (icono, titulo, msg, extra='', cls='') => `
  <div class="detail-card state ${cls}">
    ${ico(icono, 40, 1.8)}
    <div class="state-title">${escapeHtml(titulo)}</div>
    <div class="state-msg">${escapeHtml(msg)}</div>
    ${extra}
  </div>`;

function paginaHtml() {
  // Ajustes no depende del catálogo: se abre aunque no haya cargado.
  if (ruta === 'settings' && !busqueda && !currentApp) return paginaAjustes();
  if (carga === 'cargando') return `
    <div class="skel">
      <div class="page-header"></div>
      <div class="skel-b" style="height:264px"></div>
      <div class="features"><div class="skel-b" style="height:128px;margin:0"></div><div class="skel-b" style="height:128px;margin:0"></div></div>
      <div class="skel-b" style="height:150px"></div>
    </div>`;
  if (carga === 'error') return cabecera(i18n('nav.discover')) + estado('warn', i18n('err.catalogTitle'), i18n('err.catalogMsg'),
    `<div class="state-motivo">${escapeHtml(motivoCarga)}</div><button class="btn primary" data-act="refresh">${i18n('retry')}</button>`, 'aviso');
  if (currentApp) return fichaHtml(currentApp);
  if (busqueda) return paginaBusqueda();
  if (ruta === 'installed') return paginaInstaladas();
  if (ruta === 'updates') return paginaActualizaciones();
  if (ruta.startsWith('cat:')) {
    const cat = ruta.slice(4);
    return cabecera(nombreCategoria(cat)) + listaHtml(allApps.filter(a => a.category === cat));
  }
  return paginaDescubrir();
}

// ───── LISTAS ─────
// Qué ofrece una app en una fila: como mucho una acción.
function accionDe(a) {
  const compat = !!assetDe(a);
  if (a.has_update && compat) return { act: 'update', label: i18n('update'), cls: 'primary' };
  if (!a.installed) return compat ? { act: 'install', label: i18n('install'), cls: 'suave' } : null;
  if (!a.self) return { act: 'launch', label: i18n('open'), cls: 'suave' };
  return null;
}

function botonAccion(a, extra='') {
  const acc = accionDe(a);
  if (acc) return `<button class="btn ${acc.cls} ${extra} op-lock" data-act="${acc.act}" data-pkg="${escapeHtml(a.pkg)}" aria-label="${escapeHtml(acc.label + ' ' + getLabel(a))}">${acc.label}</button>`;
  if (a.installed) return `<span class="row-state ok">${ico('check', 14, 2.5)}${i18n('detail.upToDate')}</span>`;
  return `<span class="row-state" title="${escapeHtml(i18n('detail.noCompat', { pm: pmInfo.pm }))}">—</span>`;
}

const abrirFicha = (app, clase) =>
  `class="${clase}" data-abrir="${escapeHtml(app.pkg)}" aria-label="${escapeHtml(i18n('detail.view', { app: getLabel(app) }))}"`;

const filaHtml = (a, sub) => `
  <div class="row nav">
    <button ${abrirFicha(a, 'row-open')} aria-describedby="estado-${escapeHtml(a.pkg)} fila-${escapeHtml(a.pkg)}">
      ${iconHtml(a)}
      <span class="row-text">
        <span class="row-title">${escapeHtml(getLabel(a))}<span id="estado-${escapeHtml(a.pkg)}">${isCommunity(a) ? ` <span class="trust-chip community">${escapeHtml(i18n('trust.community'))}</span>` : ''}${esPrevia(a) ? ' ' + canalChip(a.channel) : ''}</span></span>
        <span class="row-sub" id="fila-${escapeHtml(a.pkg)}">${escapeHtml(sub ?? getDesc(a))}</span>
      </span>
    </button>
    ${botonAccion(a, 'small')}
  </div>`;

const listaHtml = (apps, sub) => `<div class="detail-card">${apps.map(a => filaHtml(a, sub?.(a))).join('')}</div>`;

function paginaDescubrir() {
  if (!allApps.length) return cabecera(i18n('nav.discover')) + estado('grid', i18n('empty.catalog'), i18n('empty.catalogMsg'),
    `<button class="btn" data-act="refresh">${i18n('recheck')}</button>`);
  // El catálogo no marca destacados: va delante lo publicado más recientemente.
  const recientes = [...allApps].sort((a, b) => (b.released || '').localeCompare(a.released || ''));
  const [d, ...resto] = recientes;
  const shot = (d.screenshots || []).map(trustedAssetUrl).find(Boolean);
  const cats = [...new Set(allApps.map(a => a.category))];
  return cabecera(i18n('nav.discover')) + `
    <div class="hero">
      <div class="hero-text">
        <div class="eyebrow">${i18n(d.has_update ? 'hero.update' : 'hero.latest')}${d.available ? ' · ' + escapeHtml(d.available) : ''}${esPrevia(d) ? ' · ' + escapeHtml(i18n('channel.' + d.channel)) : ''}</div>
        <button ${abrirFicha(d, 'hero-title')} aria-describedby="destacado-resumen">${escapeHtml(getLabel(d))}</button>
        <div class="hero-desc" id="destacado-resumen">${escapeHtml(getDesc(d))}</div>
        ${accionDe(d) ? botonAccion(d) : ''}
      </div>
      <div class="hero-art${shot ? ' con-captura' : ''}">${shot ? `<img src="${escapeHtml(shot)}" alt="" draggable="false">` : iconHtml(d, 'xl')}</div>
    </div>
    <div class="features">${resto.slice(0, 2).map(a => `
      <button ${abrirFicha(a, 'feature')} aria-describedby="novedad-${escapeHtml(a.pkg)}">
        <span class="feature-text">
          <span class="eyebrow">${escapeHtml(nombreCategoria(a.category))}</span>
          <span class="feature-title">${escapeHtml(getLabel(a))}</span>
          <span class="feature-desc" id="novedad-${escapeHtml(a.pkg)}">${escapeHtml(getDesc(a))}</span>
        </span>
        ${iconHtml(a, 'l')}
      </button>`).join('')}
    </div>
    ${cats.map(c => `<div class="section-header">${escapeHtml(nombreCategoria(c))}</div>` + listaHtml(allApps.filter(a => a.category === c))).join('')}`;
}

function paginaBusqueda() {
  const q = busqueda.toLowerCase();
  const list = allApps.filter(a =>
    getLabel(a).toLowerCase().includes(q) ||
    a.pkg.toLowerCase().includes(q) ||
    getDesc(a).toLowerCase().includes(q) ||
    nombreCategoria(a.category || '').toLowerCase().includes(q));
  return cabecera(i18n('search.title', { q: busqueda })) + (list.length
    ? listaHtml(list)
    : estado('search', i18n('empty'), i18n('empty.searchMsg', { q: busqueda })));
}

function paginaInstaladas() {
  const list = allApps.filter(a => a.installed);
  return cabecera(i18n('nav.installed')) + (list.length
    ? listaHtml(list, a => a.manual ? i18n('detail.installedManual') : verCorta(a.installed))
    : estado('download', i18n('empty.installed'), i18n('empty.installedMsg')));
}

function paginaActualizaciones() {
  const list = allApps.filter(a => a.has_update);
  if (!list.length) return cabecera(i18n('nav.updates')) + operacionHtml() + estado('check', i18n('empty.updates'), i18n('empty.updatesMsg'));
  return cabecera(i18n('nav.updates'), `<button class="btn primary op-lock" data-act="update-all">${i18n('updateAll')}</button>`)
    + operacionHtml()
    + listaHtml(list, a => `${verCorta(a.installed)} → ${a.available}${esPrevia(a) ? ' · ' + i18n('channel.' + a.channel) : ''}`);
}

// Aquí solo vive lo que es de la tienda. Idioma y tema son de todo el
// sistema: su único dueño es Ajustes de BookOS, y esta página lleva hasta allí.
const paginaAjustes = () => `
  <div class="page-header"><h2 class="page-title" tabindex="-1">${i18n('nav.settings')}</h2></div>
  <div class="detail-card">
    <div class="row">
      <div class="row-text">
        <div class="row-title">${i18n('settings.channel')}</div>
        <div class="row-sub${canal === 'stable' ? '' : ' canal-aviso'}">${i18n('settings.channelSub.' + canal)}</div>
      </div>
      <div class="seg" role="radiogroup" aria-label="${escapeHtml(i18n('settings.channel'))}">${CANALES.map(c =>
        `<button role="radio" aria-checked="${c === canal}" data-act="canal" data-canal="${c}">${i18n('channel.' + c)}</button>`).join('')}
      </div>
    </div>
  </div>
  <div class="settings-note">${i18n('settings.channelNote')}</div>
  <div class="detail-card">
    <div class="row">
      <div class="row-text">
        <div class="row-title">${i18n('settings.palette')}</div>
        <div class="row-sub">${i18n('settings.paletteSub')}</div>
      </div>
      <button class="toggle" role="switch" aria-checked="${window.bookosPalette.enabled()}" aria-label="${escapeHtml(i18n('settings.palette'))}" data-act="paleta"></button>
    </div>
  </div>
  <div class="detail-card">
    <div class="row nav" role="button" tabindex="0" data-act="ajustes-sistema">
      <div class="row-text">
        <div class="row-title">${i18n('settings.system')}</div>
        <div class="row-sub">${i18n('settings.systemSub')}</div>
      </div>
      ${ico('external', 16)}
    </div>
  </div>
  <div class="detail-card">
    <div class="row nav" role="button" tabindex="0" data-act="ext" data-url="https://developer.bookos.es/submit/">
      <div class="row-text">
        <div class="row-title">${i18n('settings.submitApp')}</div>
        <div class="row-sub">${i18n('settings.submitAppSub')}</div>
      </div>
      ${ico('external', 16)}
    </div>
  </div>`;

// ───── FICHA ─────
async function openDetail(app, origen) {
  if (!currentApp) {
    scrollLista = $('.detail-view').scrollTop;
    origenFicha = origen;
  }
  currentApp = app;
  fallo = null;
  render(true);
  enfocarCabecera();

  // Fetch full per-app detail (with releases history) from catalog endpoint.
  // Tauri client already cached catalog; here we hit the per-app endpoint
  // for the `releases[]` array which the grid response omits. Si falla, la
  // ficha se queda sin historial: lo demás ya viene en el listado.
  const full = await fetch('https://bookos.es/api/store.json?app=' + encodeURIComponent(app.pkg), { cache: 'no-store' })
    .then(r => r.ok ? r.json() : null)
    .catch(() => null);
  if (!full || currentApp?.pkg !== app.pkg) return;
  currentApp.releases = full.releases;
  render();
}

function closeDetail() {
  currentApp = null;
  fallo = null;
  closeLightbox();
  render(true);
  $('.detail-view').scrollTop = scrollLista;
  recuperarFoco(origenFicha);
}

const datoHtml = (titulo, valor) => valor ? `<div class="row"><div class="row-text"><div class="row-title">${titulo}</div></div><div class="row-val">${valor}</div></div>` : '';

function fichaHtml(a) {
  const pkg = escapeHtml(a.pkg);
  const compat = !!assetDe(a);
  const boton = (act, cls, icono, texto, title='') =>
    `<button class="btn ${cls} op-lock" data-act="${act}" data-pkg="${pkg}"${title ? ` title="${escapeHtml(title)}"` : ''}>${ico(icono, 14)}${texto}</button>`;

  let acciones = '';
  if (!a.installed) {
    acciones = compat
      ? boton('install', 'primary', 'download', i18n('install'))
      : `<button class="btn" disabled>${i18n('detail.noPkg', { pm: pmInfo.pm })}</button>`;
  } else if (a.manual) {
    // Binary present but not tracked by pm. Offer to register it (install via
    // the package manager so future updates work), plus launch.
    if (compat) acciones += boton('install', 'primary', 'download', i18n('detail.register'), i18n('detail.registerHint'));
    if (!a.self) acciones += boton('launch', '', 'play', i18n('open'));
  } else {
    if (a.has_update && compat) acciones += boton('update', 'primary', 'refresh', i18n('update'));
    if (!a.self) acciones += boton('launch', a.has_update ? '' : 'primary', 'play', i18n('open'));
    // Secundario, no rojo: el rojo va en el diálogo, que es donde se decide.
    if (!a.self) acciones += `<button class="btn op-lock" data-act="uninstall" data-pkg="${pkg}">${i18n('uninstall')}</button>`;
    if (a.self && !a.has_update) acciones += `<span class="row-state ok">${ico('check', 14, 2.5)}${i18n('detail.upToDate')}</span>`;
  }

  const shots = (a.screenshots || []).map(trustedAssetUrl).filter(Boolean);
  const rels = a.releases || [];
  const notas = getNotes(rels[0] || a);
  const desc = getDesc(a) || i18n('detail.noDesc');

  return `
    <div class="page-header">
      <button class="back-btn" data-act="back" title="${escapeHtml(i18n('back'))}" aria-label="${escapeHtml(i18n('back'))}">${ico('left', 20, 2.5)}</button>
    </div>
    <div class="app-head">
      ${iconHtml(a, 'xl')}
      <div class="app-head-text">
        <h2 class="app-name" tabindex="-1">${escapeHtml(getLabel(a))}</h2>
        <div class="app-line">${trustBadge(a)}${esPrevia(a) ? canalChip(a.channel) : ''}${[nombreCategoria(a.category), a.author].filter(Boolean).map(escapeHtml).join(' · ')}</div>
        <div class="app-actions">${acciones}</div>
      </div>
    </div>
    ${operacionHtml()}
    ${esPrevia(a) && (!a.installed || a.has_update) ? `
    <div class="detail-card fallo">
      <div class="row">${ico('warn', 22)}<div class="row-text"><div class="row-sub">${escapeHtml(i18n('detail.channelWarn', { c: i18n('channel.' + a.channel) }))}</div></div></div>
    </div>` : ''}
    ${fallo && fallo.pkg === a.pkg ? `
    <div class="detail-card fallo">
      <div class="row">
        ${ico('warn', 22)}
        <div class="row-text">
          <div class="row-title">${escapeHtml(i18n('errIn', { stage: fallo.stage }))}</div>
          <div class="row-sub">${escapeHtml(fallo.file)}</div>
        </div>
        <button class="btn small op-lock" data-act="retry-op">${i18n('retry')}</button>
      </div>
      <pre class="fallo-log">${escapeHtml(fallo.msg)}</pre>
    </div>` : ''}
    ${shots.length ? `<div class="shots">${shots.map((s, i) => `
      <button class="shot" data-act="shot" data-i="${i}" aria-label="${escapeHtml(i18n('detail.screenshot', { n: i + 1 }))}"><img src="${escapeHtml(s)}" alt="" loading="lazy" draggable="false"></button>`).join('')}</div>` : ''}
    <div class="section-header">${i18n('detail.about')}</div>
    <div class="detail-card prose">${formatMd(desc)}</div>
    ${notas ? `
    <div class="section-header">${i18n('detail.whatsNew')}${a.available ? ' · ' + escapeHtml(a.available) : ''}</div>
    <div class="detail-card prose">${formatMd(notas)}</div>` : ''}
    ${privacyHtml(a)}
    <div class="section-header">${i18n('detail.info')}</div>
    <div class="detail-card">
      ${datoHtml(i18n('detail.origin'), escapeHtml(i18n(isCommunity(a) ? 'detail.originCommunity' : 'detail.originOfficial')))}
      ${datoHtml(i18n('detail.installedVer'), a.manual ? i18n('detail.installedManual') : a.installed ? escapeHtml(verCorta(a.installed)) : '')}
      ${datoHtml(i18n('detail.latestVer'), escapeHtml(a.available || '—'))}
      ${a.channel ? datoHtml(i18n('detail.channel'), escapeHtml(i18n('channel.' + a.channel))) : ''}
      ${datoHtml(i18n('detail.released'), escapeHtml(a.released || ''))}
      ${datoHtml(i18n('detail.installedAt'), a.installed_at ? escapeHtml(new Date(a.installed_at * 1000).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })) : '')}
      ${datoHtml(i18n('detail.license'), escapeHtml(a.license || ''))}
      ${datoHtml(i18n('detail.package'), `<code>${pkg}</code>`)}
      ${a.source_url && a.source_url.startsWith('https://') ? `<div class="row nav" role="button" tabindex="0" data-act="ext" data-url="${escapeHtml(a.source_url)}"><div class="row-text"><div class="row-title">${i18n('detail.sourceCode')}</div></div>${ico('external', 16)}</div>` : ''}
      ${a.support_url && a.support_url.startsWith('https://') ? `<div class="row nav" role="button" tabindex="0" data-act="ext" data-url="${escapeHtml(a.support_url)}"><div class="row-text"><div class="row-title">${i18n('detail.support')}</div></div>${ico('external', 16)}</div>` : ''}
      ${a.html_url ? `<div class="row nav" role="button" tabindex="0" data-act="web" data-pkg="${pkg}"><div class="row-text"><div class="row-title">${i18n('detail.openHomepage')}</div></div>${ico('external', 16)}</div>` : ''}
    </div>
    ${rels.length > 1 ? `
    <div class="section-header">${i18n('detail.history')}</div>
    <div class="detail-card">${rels.map(r => {
      const n = getNotes(r);
      return `
      <div class="row rel">
        <div class="rel-head">
          <span class="row-title">${escapeHtml(r.version)}</span>
          ${CANALES.includes(r.channel) && r.channel !== 'stable' ? `<span class="chip ${r.channel}">${escapeHtml(i18n('channel.' + r.channel))}</span>` : ''}
          <span class="rel-date">${escapeHtml(r.released || '')}</span>
        </div>
        <div class="rel-notes">${n ? formatMd(n) : i18n('detail.noNotes')}</div>
      </div>`;
    }).join('')}</div>` : ''}`;
}

function privacyHtml(a) {
  const p = a.privacy;
  const policyUrl = (p && p.policy_url) || a.privacy_url || '';
  if (!p && !policyUrl) return '';
  const types = Array.isArray(p?.data_types) ? p.data_types.filter(Boolean) : [];
  const collects = !!(p?.collects_data || types.length);
  const tracking = !!p?.tracking;
  const network = !!p?.network;
  const rows = [];
  if (p) {
    rows.push(`<div class="row"><div class="row-text"><div class="row-title">${i18n('privacy.data')}</div></div><div class="row-val ${collects ? 'priv-warn' : 'priv-ok'}">${escapeHtml(collects ? i18n('privacy.collects', { d: types.join(', ') || i18n('privacy.unspecified') }) : i18n('privacy.none'))}</div></div>`);
    rows.push(`<div class="row"><div class="row-text"><div class="row-title">${i18n('privacy.tracking')}</div></div><div class="row-val ${tracking ? 'priv-warn' : 'priv-ok'}">${escapeHtml(i18n(tracking ? 'privacy.trackingYes' : 'privacy.trackingNo'))}</div></div>`);
    rows.push(`<div class="row"><div class="row-text"><div class="row-title">${i18n('privacy.network')}</div></div><div class="row-val">${escapeHtml(i18n(network ? 'privacy.networkYes' : 'privacy.networkNo'))}</div></div>`);
  }
  if (policyUrl && policyUrl.startsWith('https://')) {
    rows.push(`<div class="row nav" role="button" tabindex="0" data-act="ext" data-url="${escapeHtml(policyUrl)}"><div class="row-text"><div class="row-title">${i18n('privacy.policy')}</div></div>${ico('external', 16)}</div>`);
  }
  if (!rows.length) return '';
  return `<div class="section-header">${i18n('detail.privacy')}</div><div class="detail-card">${rows.join('')}</div>`;
}

// Tiny markdown: bold **x**, links, line breaks. Safer than dropping innerHTML raw.
function formatMd(s) {
  if (!s) return '';
  // Escape first, then re-apply safe tags.
  let out = escapeHtml(s);
  out = out.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
  out = out.replace(/`([^`]+)`/g, '<code>$1</code>');
  // Bullet lines starting with "- "
  out = out.replace(/^- (.+)$/gm, '• $1');
  // Paragraphs from double newline, <br> from single
  out = out.split(/\n{2,}/).map(p => '<p>' + p.replace(/\n/g, '<br>') + '</p>').join('');
  return out;
}

// ───── LIGHTBOX ─────
function openLightbox(idx) {
  lightboxIdx = idx;
  origenCaptura = document.activeElement;
  let lb = $('#lightbox');
  if (!lb) {
    lb = document.createElement('dialog');
    lb.id = 'lightbox';
    lb.className = 'lightbox';
    lb.innerHTML = `
      <button class="lb-btn" id="lb-close" autofocus data-i18n-title="close">${ico('close', 20)}</button>
      <button class="lb-btn" id="lb-prev" data-i18n-title="lb.prev">${ico('left', 20)}</button>
      <img id="lb-img" alt="">
      <button class="lb-btn" id="lb-next" data-i18n-title="lb.next">${ico('right', 20)}</button>
      <div class="lb-counter" id="lb-counter" role="status"></div>
    `;
    document.body.appendChild(lb);
    BookosI18n.apply();
    lb.querySelector('#lb-close').addEventListener('click', closeLightbox);
    lb.querySelector('#lb-prev').addEventListener('click', () => stepLightbox(-1));
    lb.querySelector('#lb-next').addEventListener('click', () => stepLightbox(+1));
    lb.addEventListener('click', e => { if (e.target === lb) closeLightbox(); });
    lb.addEventListener('cancel', e => { e.preventDefault(); closeLightbox(); });
  }
  lb.setAttribute('aria-label', i18n('detail.screenshots'));
  updateLightbox();
  lb.showModal();
}
function updateLightbox() {
  const lb = $('#lightbox');
  const shots = (currentApp.screenshots || []).map(trustedAssetUrl).filter(Boolean);
  lb.querySelector('#lb-img').src = shots[lightboxIdx] || '';
  lb.querySelector('#lb-counter').textContent = `${lightboxIdx+1} / ${shots.length}`;
  const prev = $('#lb-prev', lb), next = $('#lb-next', lb);
  prev.hidden = lightboxIdx === 0;
  next.hidden = lightboxIdx === shots.length - 1;
  if (document.activeElement === prev && prev.hidden) (next.hidden ? $('#lb-close', lb) : next).focus();
  if (document.activeElement === next && next.hidden) (prev.hidden ? $('#lb-close', lb) : prev).focus();
}
function stepLightbox(d) {
  const shots = (currentApp.screenshots || []).map(trustedAssetUrl).filter(Boolean);
  lightboxIdx = Math.max(0, Math.min(shots.length-1, lightboxIdx + d));
  updateLightbox();
}
function closeLightbox() {
  if (lightboxIdx < 0) return;
  lightboxIdx = -1;
  $('#lightbox').close();
  recuperarFoco(origenCaptura);
}

// ───── ACTIONS ─────
async function doLaunch(app) {
  try { await invoke('launch_app', { pkg: app.pkg }); toast(i18n('launching', { app: getLabel(app) })); }
  catch (e) { toast(i18n('err', { m: errMsg(e) })); }
}

let currentOpId = null;
let progressTimer = null;
function newOpId() { return 'op-' + Math.random().toString(36).slice(2,10) + '-' + Date.now(); }

function startProgressPoll(opId) {
  stopProgressPoll();
  progressTimer = setInterval(async () => {
    const p = await invoke('progress', { opId }).catch(() => null);
    if (!p || !p.active) { stopProgressPoll(); return; }
    if (!op) return;
    op.pct = Math.max(0, Math.min(100, p.pct || 0));
    if (p.total > 0) op.text = i18n('downloadingPct', { pct: op.pct.toFixed(0), dn: fmtBytes(p.downloaded), total: fmtBytes(p.total) });
    paintProgress();
  }, 250);
}
function stopProgressPoll() { if (progressTimer) { clearInterval(progressTimer); progressTimer = null; } }
function fmtBytes(b) {
  if (!b) return '0 B';
  const u = ['B','KB','MB','GB']; let i = 0;
  while (b >= 1024 && i < u.length-1) { b /= 1024; i++; }
  return b.toFixed(b<10?1:0) + ' ' + u[i];
}

async function doInstall(app, isUpdate=false) {
  const asset = assetDe(app);
  if (!asset) {
    toast(i18n('noPkg', { exts: (pmInfo.exts||['.pkg.tar.zst']).join('/') }));
    return;
  }
  const descKey = isUpdate
    ? 'auth.descUpdate'
    : (isCommunity(app) ? 'auth.descInstallCommunity' : 'auth.descInstall');
  const pwd = await promptAuth(
    isUpdate ? i18n('auth.titleUpdate') : i18n('auth.titleInstall'),
    i18n(descKey, { app: getLabel(app), author: app.author || i18n('trust.community') }));
  if (pwd === null) return;
  const opId = newOpId();
  currentOpId = opId;
  fallo = null;
  render();
  setProgress(true, i18n('downloadingFile', { f: asset.name }), true);
  startProgressPoll(opId);
  let stage = i18n('stage.download');
  try {
    const localPath = await invoke('download_pkg', { url: asset.browser_download_url, filename: asset.name, sha256: asset.sha256 || null, opId });
    stopProgressPoll();
    setProgress(true, i18n('installingWith', { pm: pmInfo.pm || 'pm' }), false);
    stage = i18n('stage.install');
    await invoke('install_pkg_file', { path: localPath, pkg: app.pkg, password: pwd, opId });
    currentOpId = null;
    if (app.self && isUpdate) {
      toast(i18n('selfUpdate'));
      setTimeout(() => tauriWin().close(), 1400);
      return;
    }
    op = null;
    toast(i18n(isUpdate?'updatedToast':'installedToast', { app: getLabel(app) }));
    await loadApps();
  } catch (e) {
    stopProgressPoll();
    currentOpId = null;
    op = null;
    const msg = errMsg(e);
    if (msg.includes('__cancelled__')) toast(i18n('cancelledOp'));
    else fallo = { pkg: app.pkg, stage, file: asset.name, msg, retry: () => doInstall(app, isUpdate) };
    render();
  }
}

async function doUninstall(app) {
  const pwd = await promptAuth(i18n('auth.titleUninstall'),
    i18n('auth.descUninstall', { app: getLabel(app), pkg: app.pkg }),
    { ok: i18n('uninstall'), danger: true });
  if (pwd === null) return;
  const opId = newOpId();
  currentOpId = opId;
  fallo = null;
  render();
  setProgress(true, i18n('uninstalling'), false);
  try {
    await invoke('uninstall_pkg', { pkg: app.pkg, password: pwd, opId });
    currentOpId = null;
    op = null;
    toast(i18n('uninstalledToast', { app: getLabel(app) }));
    await loadApps();
  } catch (e) {
    currentOpId = null;
    op = null;
    const msg = errMsg(e);
    if (msg.includes('__cancelled__')) toast(i18n('cancelledOp'));
    else fallo = { pkg: app.pkg, stage: i18n('stage.uninstall'), file: app.pkg, msg, retry: () => doUninstall(app) };
    render();
  }
}

async function cancelCurrentOp() {
  if (!currentOpId) return;
  await invoke('cancel_op', { opId: currentOpId });
}

async function doUpdateAll() {
  const list = allApps.filter(a => a.has_update);
  if (list.length === 0) return;
  const pwd = await promptAuth(i18n('auth.titleUpdateAll'),
    i18n('auth.descUpdateAll', { n: list.length }));
  if (pwd === null) return;
  let needsRestart = false;
  for (const app of list) {
    const asset = assetDe(app);
    if (!asset) { toast(i18n('skipNoPkg', { app: getLabel(app) })); continue; }
    const opId = newOpId();
    currentOpId = opId;
    setProgress(true, i18n('downloadingFile', { f: asset.name }), true);
    startProgressPoll(opId);
    try {
      const localPath = await invoke('download_pkg', { url: asset.browser_download_url, filename: asset.name, sha256: asset.sha256 || null, opId });
      stopProgressPoll();
      setProgress(true, i18n('installingApp', { app: getLabel(app) }), false);
      await invoke('install_pkg_file', { path: localPath, pkg: app.pkg, password: pwd, opId });
      toast(i18n('updatedToast', { app: getLabel(app) }));
      if (app.self) needsRestart = true;
    } catch (e) {
      stopProgressPoll();
      const msg = errMsg(e);
      if (msg.includes('__cancelled__')) { toast(i18n('cancelled')); break; }
      toast(i18n('err', { m: getLabel(app) + ': ' + msg.slice(0,100) }));
    }
  }
  currentOpId = null;
  setProgress(false);
  if (needsRestart) {
    toast(i18n('selfUpdate'));
    setTimeout(() => tauriWin().close(), 1400);
    return;
  }
  await loadApps();
}

// ───── AUTH DIALOG ─────
function promptAuth(title, desc, { ok = i18n('auth.ok'), danger = false } = {}) {
  return new Promise(resolve => {
    const ov = $('#auth-overlay');
    const input = $('#auth-input');
    const err = $('#auth-err');
    const okBtn = $('#auth-ok'), cancelBtn = $('#auth-cancel'), eyeBtn = $('#auth-eye');
    $('#auth-title').textContent = title;
    $('#auth-desc').textContent = desc;
    okBtn.textContent = ok;
    okBtn.className = 'bk-btn ' + (danger ? 'danger' : 'primary');
    input.value = ''; input.type = 'password';
    err.textContent = '';
    const origen = document.activeElement;
    ov.showModal();
    let vigente = true;

    const cleanup = (val) => {
      vigente = false;
      okBtn.disabled = false;
      ov.close();
      recuperarFoco(origen);
      okBtn.removeEventListener('click', onOk);
      cancelBtn.removeEventListener('click', onCancel);
      input.removeEventListener('keydown', onKey);
      eyeBtn.removeEventListener('click', onEye);
      ov.removeEventListener('click', onBg);
      ov.removeEventListener('cancel', onEsc);
      resolve(val);
    };
    const onOk = async () => {
      const p = input.value;
      if (okBtn.disabled) return;
      if (!p) { err.textContent = i18n('auth.emptyPass'); input.focus(); return; }
      okBtn.disabled = true;
      const valida = await invoke('verify_password', { password: p })
        .catch(e => ({ error: errMsg(e) }));
      if (!vigente) return;
      okBtn.disabled = false;
      if (valida?.error) { err.textContent = i18n('err', { m: valida.error }); input.focus(); return; }
      if (!valida) { err.textContent = i18n('auth.err'); input.focus(); input.select(); return; }
      cleanup(p);
    };
    const onCancel = () => cleanup(null);
    const onKey = (e) => { if (e.key === 'Enter') onOk(); };
    const onEsc = (e) => { e.preventDefault(); onCancel(); };
    const onEye = () => { input.type = input.type==='password'?'text':'password'; };
    const onBg = (e) => { if (e.target.id==='auth-overlay') onCancel(); };
    okBtn.addEventListener('click', onOk);
    cancelBtn.addEventListener('click', onCancel);
    input.addEventListener('keydown', onKey);
    eyeBtn.addEventListener('click', onEye);
    ov.addEventListener('click', onBg);
    ov.addEventListener('cancel', onEsc);
  });
}

// ───── PROGRESO ─────
// El estado vive en `op` y no en el DOM: la página se repinta mientras dura
// una operación (llega el historial, se navega) y la barra tiene que seguir ahí.
const operacionHtml = () => `
  <div class="detail-card op hidden" id="op-progress">
    <div class="op-bar"><div class="op-fill" id="op-fill"></div></div>
    <div class="op-row">
      <div class="op-text" id="op-text"></div>
      <button class="btn small hidden" data-act="cancel" id="op-cancel">${i18n('cancel')}</button>
    </div>
  </div>`;

function setProgress(on, text, cancellable=false) {
  op = on ? { text, pct: cancellable ? 0 : null, cancellable } : null;
  paintProgress();
}

function paintProgress() {
  document.querySelectorAll('#page .op-lock').forEach(b => b.disabled = !!op);
  const p = $('#op-progress');
  if (!p) return;
  p.classList.toggle('hidden', !op);
  if (!op) return;
  $('#op-text').textContent = op.text;
  const fill = $('#op-fill');
  fill.classList.toggle('indet', op.pct === null);
  fill.style.transform = op.pct === null ? '' : `scaleX(${op.pct / 100})`;
  $('#op-cancel').classList.toggle('hidden', !op.cancellable);
}

// ───── WIRE ─────
function accion(act, el) {
  const app = allApps.find(a => a.pkg === el.dataset.pkg);
  switch (act) {
    case 'back':       closeDetail(); break;
    case 'refresh':    refrescar(); break;
    case 'update-all': doUpdateAll(); break;
    case 'cancel':     cancelCurrentOp(); break;
    case 'retry-op':   fallo.retry(); break;
    case 'paleta': {
      const on = el.getAttribute('aria-checked') !== 'true';
      window.bookosPalette.setEnabled(on);
      el.setAttribute('aria-checked', on);
      break;
    }
    case 'canal':      cambiarCanal(el.dataset.canal); break;
    case 'ajustes-sistema': invoke('launch_app', { pkg: 'bookos-settings' }).catch(e => toast(i18n('err', { m: errMsg(e) }))); break;
    case 'shot':       openLightbox(+el.dataset.i); break;
    case 'web':        invoke('open_release_page').catch(e => toast(i18n('err', { m: errMsg(e) }))); break;
    case 'ext':        if (el.dataset.url) invoke('open_external_url', { url: el.dataset.url }).catch(e => toast(i18n('err', { m: errMsg(e) }))); break;
    case 'launch':     doLaunch(app); break;
    case 'uninstall':  doUninstall(app); break;
    // La barra de progreso vive en la ficha: instalar desde una fila la abre.
    case 'install':
    case 'update':
      if (currentApp?.pkg !== app.pkg) openDetail(app, el);
      doInstall(app, act === 'update');
      break;
  }
}

function wire() {
  $('#minimize').addEventListener('click', () => tauriWin().minimize());
  $('#maximize').addEventListener('click', () => tauriWin().toggleMaximize());
  $('#close').addEventListener('click', () => tauriWin().close());

  const nav = $('#nav-toggle');
  nav.addEventListener('click', () => abrirNavegacion(nav.getAttribute('aria-expanded') === 'false'));
  matchMedia('(max-width:42rem)').addEventListener('change', e => {
    if (e.matches && $('#sb').contains(document.activeElement)) abrirNavegacion(true);
  });
  $('#sb').addEventListener('click', e => {
    const it = e.target.closest('[data-ruta]');
    if (it) ir(it.dataset.ruta);
  });

  const pulsar = e => {
    const b = e.target.closest('[data-act]');
    if (b) { if (!b.disabled) accion(b.dataset.act, b); return; }
    const fila = e.target.closest('[data-abrir]');
    if (fila) openDetail(allApps.find(a => a.pkg === fila.dataset.abrir), fila);
  };
  $('#page').addEventListener('click', pulsar);
  // Los controles restantes con rol de botón necesitan la activación del teclado.
  $('#page').addEventListener('keydown', e => {
    if ((e.key === 'Enter' || e.key === ' ') && e.target.matches('[role="button"]')) {
      e.preventDefault();
      if (!e.repeat) pulsar(e);
    }
  });

  const search = $('#search');
  const limpiar = () => { search.value = ''; search.dispatchEvent(new Event('input')); };
  search.addEventListener('input', () => {
    const antes = busqueda;
    busqueda = search.value.trim();
    $('#search-x').classList.toggle('hidden', !search.value);
    if (busqueda) currentApp = null;
    // Entrar o salir de la búsqueda es navegar; afinar lo escrito, no.
    render(!antes !== !busqueda);
  });
  search.addEventListener('keydown', e => { if (e.key === 'Escape' && search.value) { e.stopPropagation(); limpiar(); } });
  $('#search-x').addEventListener('click', () => { limpiar(); search.focus(); });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (lightboxIdx >= 0 || $('#auth-overlay').open) return;
      if (currentApp) closeDetail();
    }
    if ((e.ctrlKey||e.metaKey) && e.key === 'f') { e.preventDefault(); search.focus(); }
    if (lightboxIdx >= 0 && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
      stepLightbox(e.key === 'ArrowLeft' ? -1 : +1);
    }
  });

  // Ajustes puede cambiar idioma o tema con la tienda abierta. Se relee al
  // recuperar el foco, igual que hace bookos-palette.js con la paleta.
  window.addEventListener('focus', async () => {
    applyTheme();
    const l = await invoke('bookos_language').catch(() => lang());
    if (l !== lang()) { BookosI18n.setLang(l); render(); }
  });
}

(async function init(){
  window.addEventListener('bookos-palette-changed', resolverContraste);
  BookosI18n.setLang(await invoke('bookos_language').catch(() => 'es'));
  canal = await invoke('get_channel').catch(() => 'stable');
  await applyTheme();
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', applyTheme);
  wire();
  render();
  await loadApps();
})();
