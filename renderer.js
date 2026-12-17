const { ipcRenderer } = require('electron');

const $ = (id) => document.getElementById(id);
const on = (id, ev, fn) => { const el = $(id); if (el) el.addEventListener(ev, fn); };

const TOOLCHAIN_HINTS = {
  cpp: 'g++ required', python: 'python required', js: 'node required',
  ts: 'tsx required', html: 'browser renderer', go: 'go required',
  rust: 'rustc required', java: 'jdk required', bash: 'bash required'
};
const LANG_LABELS = {
  cpp: 'C++ (g++)', python: 'Python', js: 'JavaScript', ts: 'TypeScript',
  html: 'HTML / Web', go: 'Go', rust: 'Rust', java: 'Java', bash: 'Bash'
};
let sandboxBusy = false;
let omniIndex = -1;
let omniItems = [];
let commandIndex = 0;
let commandItems = [];
let loadingTimer = null;

function setSandboxStatus(state, text) {
  const el = $('sandboxStatusText');
  if (!el) return;
  el.textContent = text;
  el.dataset.state = state;
}
function updateSandboxMeta() {
  if ($('sandboxLangText')) $('sandboxLangText').textContent = LANG_LABELS[currentLang] || currentLang;
  if ($('sandboxToolchainText')) $('sandboxToolchainText').textContent = TOOLCHAIN_HINTS[currentLang] || 'Toolchain required';
}
function updateCursorStatus() {
  const ed = $('codeEditor');
  if (!ed || !$('sandboxCursorText')) return;
  const pos = typeof ed.selectionStart === 'number' ? ed.selectionStart : 0;
  const before = ed.value.slice(0, pos).split('\n');
  const line = before.length;
  const col = before[before.length - 1].length + 1;
  $('sandboxCursorText').textContent = 'Ln ' + line + ', Col ' + col;
}
function setSandboxBusy(busy) {
  sandboxBusy = busy;
  ['runCodeBtn', 'buildExeBtn'].forEach(id => { const b = $(id); if (b) b.disabled = busy; });
  const panel = $('devPanel');
  if (panel) panel.classList.toggle('is-running', busy);
}


const tabs = new Array();
let activeTabId = null;
let tabCounter = 0;
let currentLang = 'cpp';
let capturingShortcut = null;

const DEFAULT_SHORTCUTS = {
  newTab: 'Ctrl+T', closeTab: 'Ctrl+W', focusUrl: 'Ctrl+L', back: 'Alt+Left',
  forward: 'Alt+Right', reload: 'Ctrl+R', hardReload: 'Ctrl+Shift+R', home: 'Alt+Home',
  find: 'Ctrl+F', downloads: 'Ctrl+J', settings: 'Ctrl+,', commandPalette: 'Ctrl+K',
  sandbox: 'Ctrl+Shift+B', runCode: 'Ctrl+Enter', saveCode: 'Ctrl+S',
  devTools: 'Ctrl+Shift+I', fullscreen: 'F11', print: 'Ctrl+P',
  zoomIn: 'Ctrl+=', zoomOut: 'Ctrl+-', resetZoom: 'Ctrl+0'
};
const SHORTCUT_LABELS = {
  newTab: 'New tab', closeTab: 'Close tab', focusUrl: 'Focus address bar',
  back: 'Back', forward: 'Forward', reload: 'Reload', hardReload: 'Hard reload',
  home: 'Home', find: 'Find in page', downloads: 'Downloads', settings: 'Settings',
  commandPalette: 'Command palette', sandbox: 'Toggle sandbox', runCode: 'Run code',
  saveCode: 'Save code', devTools: 'Page DevTools', fullscreen: 'Fullscreen',
  print: 'Print page', zoomIn: 'Zoom in', zoomOut: 'Zoom out', resetZoom: 'Reset zoom'
};
let shortcuts = { ...DEFAULT_SHORTCUTS, ...getStore('ds_shortcuts', {}) };

const defaultTiles = new Array(
  { tag: 'GH', name: 'GitHub', url: 'https://github.com' },
  { tag: 'YT', name: 'YouTube', url: 'https://youtube.com' },
  { tag: 'SO', name: 'StackOverflow', url: 'https://stackoverflow.com' },
  { tag: 'MDN', name: 'MDN Docs', url: 'https://mozilla.org' },
  { tag: '3000', name: 'Localhost', url: 'http://localhost:3000' }
);

function getStore(k, fb) {
  try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : fb; } catch (e) { return fb; }
}

let tiles = getStore('ds_tiles', defaultTiles);
let bookmarks = getStore('ds_bookmarks', defaultTiles.map(t => ({ title: t.name, url: t.url })));
let historyList = getStore('ds_history', new Array());
let downloadHistory = getStore('ds_downloads', new Array());
let shieldStats = { blocked: 0 };
let activeDownloads = 0;

const defaultSettings = {
  engine: 'google',
  theme: 'theme-graphite',
  accent: '#e8e8e8',
  bgStyle: 'dots',
  bgUrl: '',
  bgDim: 55,
  clkStyle: 'clean',
  showDate: true,
  showShortcuts: true,
  radius: 16,
  perTabTheme: false,
  blockAds: true,
  blockTrackers: true,
  blockMiners: true,
  httpsOnly: false,
  dnt: true,
  ua: 'default',
  customCss: '',
  sleepTabs: true,
  noAnim: false,
  autoSaveCode: true,
  wrapCode: false,
  editorFontSize: 12.5,
  uiScale: 100,
  titlebarHeight: 44,
  navbarHeight: 46,
  tabWidth: 128,
  sandboxWidth: 520,
  blur: 18,
  borderStrength: 100,
  surfaceOpacity: 100,
  animSpeed: 100,
  editorFont: 'cascade',
  lineHeight: 1.55,
  outputFont: 11.5,
  showBadge: true,
  showStatusBar: true,
  showFavicons: true,
  showGuide: true,
  startMaximized: true,
  restoreSession: false,
  uiCss: ''
};

const BG_ACCENTS = { dots: '#e8e8e8', grid: '#cfcfcf', aurora: '#ffffff', mesh: '#b8b8b8', clean: '#9e9e9e' };
const THEME_ACCENTS = { 'theme-graphite': '#e8e8e8', 'theme-nord': '#cfcfcf', 'theme-amber': '#b8b8b8', 'theme-emerald': '#9e9e9e' };
const EDITOR_FONTS = {
  cascade: "'Cascadia Code', 'Consolas', monospace",
  consolas: "'Consolas', 'Segoe UI Mono', monospace",
  mono: "'Segoe UI Mono', 'Consolas', monospace",
  courier: "'Courier New', monospace"
};

function clampNumber(value, min, max, fallback) {
  const n = Number(value);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
}

function normalizeSettings() {
  if (settings.clkStyle === 'date') { settings.clkStyle = 'clean'; settings.showDate = true; }
  if (!THEME_ACCENTS[settings.theme]) settings.theme = defaultSettings.theme;
  settings.accent = toMonochrome(settings.accent);
  if (!BG_ACCENTS[settings.bgStyle]) settings.bgStyle = defaultSettings.bgStyle;
  if (!['clean', 'accent'].includes(settings.clkStyle)) settings.clkStyle = 'clean';
  if (!['dots', 'grid', 'aurora', 'mesh', 'clean'].includes(settings.bgStyle)) settings.bgStyle = 'dots';
  if (!['default', 'chrome', 'firefox', 'iphone'].includes(settings.ua)) settings.ua = defaultSettings.ua;
  settings.bgDim = clampNumber(settings.bgDim, 20, 85, 55);
  settings.radius = clampNumber(settings.radius, 0, 28, 16);
  settings.editorFontSize = clampNumber(settings.editorFontSize, 11, 17, 12.5);
  settings.uiScale = clampNumber(settings.uiScale, 80, 125, 100);
  settings.titlebarHeight = clampNumber(settings.titlebarHeight, 34, 64, 44);
  settings.navbarHeight = clampNumber(settings.navbarHeight, 38, 68, 46);
  settings.tabWidth = clampNumber(settings.tabWidth, 90, 220, 128);
  settings.sandboxWidth = clampNumber(settings.sandboxWidth, 320, 900, 520);
  settings.blur = clampNumber(settings.blur, 0, 36, 18);
  settings.borderStrength = clampNumber(settings.borderStrength, 0, 200, 100);
  settings.surfaceOpacity = clampNumber(settings.surfaceOpacity, 60, 100, 100);
  settings.animSpeed = clampNumber(settings.animSpeed, 0, 200, 100);
  settings.lineHeight = clampNumber(settings.lineHeight, 1.2, 2, 1.55);
  settings.outputFont = clampNumber(settings.outputFont, 9, 16, 11.5);
  if (!EDITOR_FONTS[settings.editorFont]) settings.editorFont = defaultSettings.editorFont;
  ['showBadge', 'showStatusBar', 'showFavicons', 'showShortcuts', 'showDate', 'perTabTheme',
    'blockAds', 'blockTrackers', 'blockMiners', 'httpsOnly', 'dnt', 'sleepTabs', 'noAnim',
    'autoSaveCode', 'wrapCode', 'showGuide', 'startMaximized', 'restoreSession']
    .forEach(key => { settings[key] = !!settings[key]; });
  settings.customCss = String(settings.customCss || '');
  settings.uiCss = String(settings.uiCss || '');
  settings.bgUrl = String(settings.bgUrl || '');
}

let settings = { ...defaultSettings, ...getStore('ds_settings', {}) };
normalizeSettings();

function saveSettings() {
  localStorage.setItem('ds_settings', JSON.stringify(settings));
}

function setText(id, value) {
  const el = $(id);
  if (el) el.textContent = String(value);
}
function setControl(id, value) {
  const el = $(id);
  if (!el) return;
  if (el.type === 'checkbox') el.checked = !!value;
  else el.value = value;
}
function setRange(id, value) {
  const el = $(id);
  if (el) el.value = value;
}
function injectUiCss() {
  const style = $('uiCustomStyle');
  if (style) style.textContent = settings.uiCss || '';
}
function zoomPercent() {
  const t = getActiveTab();
  const level = t ? (Number(t.zoom) || 0) : 0;
  return Math.round(Math.pow(1.2, level) * 100);
}
function updateStatusBar() {
  const count = tabs.length;
  setText('statusTabs', count === 1 ? '1 tab' : count + ' tabs');
  setText('statusShield', 'Shield: ' + shieldStats.blocked.toLocaleString('en-US') + ' blocked');
  setText('statusZoom', zoomPercent() + '%');
  setText('statusClock', getTime());
}

function hexToRgba(hex, alpha) {
  if (!hex || !hex.startsWith('#')) return 'rgba(232, 232, 232, ' + alpha + ')';
  const r = parseInt(hex.slice(1, 3), 16);
  const g = parseInt(hex.slice(3, 5), 16);
  const b = parseInt(hex.slice(5, 7), 16);
  return 'rgba(' + r + ',' + g + ',' + b + ',' + alpha + ')';
}

function applyGlobalSettings() {
  const activeTab = getActiveTab();
  const rawTheme = (settings.perTabTheme && activeTab) ? activeTab.theme : settings.theme;
  const themeToApply = THEME_ACCENTS[rawTheme] ? rawTheme : defaultSettings.theme;
  const accentToApply = toMonochrome((settings.perTabTheme && activeTab) ? activeTab.accent : settings.accent);

  const bodyClasses = [themeToApply];
  if (settings.noAnim) bodyClasses.push('no-anim');
  if (document.body.classList.contains('fullscreen')) bodyClasses.push('fullscreen');
  if (!settings.showBadge) bodyClasses.push('hide-badge');
  if (!settings.showStatusBar) bodyClasses.push('hide-status-bar');
  if (!settings.showFavicons) bodyClasses.push('hide-favicons');
  document.body.className = bodyClasses.join(' ');

  const root = document.documentElement.style;
  root.setProperty('--accent', accentToApply);
  root.setProperty('--accent-bg', hexToRgba(accentToApply, 0.14));
  root.setProperty('--win-radius', settings.radius + 'px');
  root.setProperty('--editor-font', Number(settings.editorFontSize) + 'px');
  root.setProperty('--ui-scale', (settings.uiScale / 100).toFixed(3));
  root.setProperty('--titlebar-h', settings.titlebarHeight + 'px');
  root.setProperty('--navbar-h', settings.navbarHeight + 'px');
  root.setProperty('--tab-min', settings.tabWidth + 'px');
  root.setProperty('--tab-max', settings.tabWidth + 'px');
  root.setProperty('--sandbox-w', settings.sandboxWidth + 'px');
  root.setProperty('--glass-blur', settings.blur + 'px');
  root.setProperty('--border-strength', (settings.borderStrength / 100).toFixed(3));
  root.setProperty('--surface-opacity', (settings.surfaceOpacity / 100).toFixed(3));
  root.setProperty('--anim-speed', (settings.animSpeed / 100).toFixed(3));
  root.setProperty('--editor-font-family', EDITOR_FONTS[settings.editorFont] || EDITOR_FONTS.cascade);
  root.setProperty('--editor-line-height', Number(settings.lineHeight).toFixed(2));
  root.setProperty('--output-font', Number(settings.outputFont) + 'px');
  $('codeEditor')?.classList.toggle('wrap', !!settings.wrapCode);
  injectUiCss();

  document.querySelectorAll('.theme-card').forEach(c => c.classList.toggle('active', c.dataset.theme === themeToApply));
  document.querySelectorAll('.bg-btn').forEach(b => b.classList.toggle('active', b.dataset.bg === settings.bgStyle));
  document.querySelectorAll('.clk-btn').forEach(b => b.classList.toggle('active', b.dataset.clk === settings.clkStyle));
  document.querySelectorAll('.eng-btn').forEach(b => b.classList.toggle('active', b.dataset.eng === settings.engine));
  document.querySelectorAll('.color-swatch').forEach(s => s.classList.toggle('active', (s.dataset.accent || '').toLowerCase() === (accentToApply || '').toLowerCase()));

  if ($('accentPicker')) $('accentPicker').value = toMonochrome(accentToApply);
  if ($('accentHexLabel')) $('accentHexLabel').textContent = (accentToApply || '#e8e8e8').toUpperCase();
  if ($('accentPicker')) $('accentPicker').title = 'Monochrome accent: ' + (accentToApply || '#e8e8e8').toUpperCase();
  if ($('radiusRange')) $('radiusRange').value = settings.radius;
  if ($('radiusVal')) $('radiusVal').textContent = settings.radius + 'px';
  if ($('bgUrlInput')) $('bgUrlInput').value = settings.bgUrl;
  if ($('bgDimRange')) $('bgDimRange').value = settings.bgDim;
  if ($('bgDimVal')) $('bgDimVal').textContent = settings.bgDim + '%';
  if ($('perTabThemeToggle')) $('perTabThemeToggle').checked = settings.perTabTheme;
  if ($('showDateToggle')) $('showDateToggle').checked = !!settings.showDate;
  if ($('showShortcutsToggle')) $('showShortcutsToggle').checked = !!settings.showShortcuts;
  if ($('showTilesToggle')) $('showTilesToggle').checked = !!settings.showShortcuts;
  if ($('themeScopeLabel')) $('themeScopeLabel').textContent = settings.perTabTheme ? 'Active tab' : 'Global';

  setRange('uiScaleRange', settings.uiScale);
  setText('uiScaleVal', settings.uiScale + '%');
  setRange('titlebarHeightRange', settings.titlebarHeight);
  setText('titlebarHeightVal', settings.titlebarHeight + 'px');
  setRange('navbarHeightRange', settings.navbarHeight);
  setText('navbarHeightVal', settings.navbarHeight + 'px');
  setRange('tabWidthRange', settings.tabWidth);
  setText('tabWidthVal', settings.tabWidth + 'px');
  setRange('sandboxWidthRange', settings.sandboxWidth);
  setText('sandboxWidthVal', settings.sandboxWidth + 'px');
  setRange('blurRange', settings.blur);
  setText('blurVal', settings.blur + 'px');
  setRange('borderRange', settings.borderStrength);
  setText('borderVal', settings.borderStrength + '%');
  setRange('opacityRange', settings.surfaceOpacity);
  setText('opacityVal', settings.surfaceOpacity + '%');
  setRange('animSpeedRange', settings.animSpeed);
  setText('animSpeedVal', settings.animSpeed + '%');
  setRange('lineHeightRange', settings.lineHeight);
  setText('lineHeightVal', Number(settings.lineHeight).toFixed(2));
  setRange('outputFontRange', settings.outputFont);
  setText('outputFontVal', Number(settings.outputFont) + 'px');
  setControl('editorFontSelect', settings.editorFont);
  setControl('showBadgeToggle', settings.showBadge);
  setControl('showStatusBarToggle', settings.showStatusBar);
  setControl('showFaviconsToggle', settings.showFavicons);
  setControl('showGuideToggle', settings.showGuide);
  setControl('startMaximizedToggle', settings.startMaximized);
  setControl('restoreSessionToggle', settings.restoreSession);
  setControl('uiCssInput', settings.uiCss);
  setControl('onboardDisable', !settings.showGuide);

  if ($('blockAdsToggle')) $('blockAdsToggle').checked = settings.blockAds;
  if ($('blockTrackersToggle')) $('blockTrackersToggle').checked = settings.blockTrackers;
  if ($('blockMinersToggle')) $('blockMinersToggle').checked = settings.blockMiners;
  if ($('autoSaveToggle')) $('autoSaveToggle').checked = settings.autoSaveCode;
  if ($('wrapCodeToggle')) $('wrapCodeToggle').checked = settings.wrapCode;
  if ($('editorFontRange')) $('editorFontRange').value = settings.editorFontSize;
  if ($('httpsOnlyToggle')) $('httpsOnlyToggle').checked = settings.httpsOnly;
  if ($('dntToggle')) $('dntToggle').checked = settings.dnt;
  if ($('uaSelect')) $('uaSelect').value = settings.ua;
  if ($('customCssInput')) $('customCssInput').value = settings.customCss;
  if ($('sleepToggle')) $('sleepToggle').checked = settings.sleepTabs;
  if ($('fastAnimToggle')) $('fastAnimToggle').checked = settings.noAnim;

  tabs.forEach(t => {
    updateHomePageStyle(t.homePage);
    injectCustomCss(t.wv);
  });

  updateAppearancePreview(themeToApply, accentToApply);
  updateStatusBar();

  ipcRenderer.send('update-shield', {
    blockAds: settings.blockAds,
    blockTrackers: settings.blockTrackers,
    blockMiners: settings.blockMiners,
    httpsOnly: settings.httpsOnly,
    dnt: settings.dnt,
    ua: settings.ua
  });
}

function updateHomePageStyle(homeEl) {
  if (!homeEl) return;
  homeEl.classList.remove('bg-dots', 'bg-grid', 'bg-aurora', 'bg-mesh', 'bg-clean');
  if (settings.bgUrl) {
    const dim = Math.min(85, Math.max(20, Number(settings.bgDim) || 55)) / 100;
    const top = Math.max(0, dim - 0.12).toFixed(2);
    const bot = Math.min(0.95, dim + 0.08).toFixed(2);
    homeEl.style.backgroundImage = `linear-gradient(rgba(12, 12, 12,${top}), rgba(12, 12, 12,${bot})), url("${settings.bgUrl}")`;
    homeEl.style.backgroundSize = 'cover';
    homeEl.style.backgroundPosition = 'center';
  } else {
    homeEl.style.backgroundImage = '';
    homeEl.style.backgroundSize = '';
    homeEl.style.backgroundPosition = '';
    homeEl.classList.add('bg-' + (settings.bgStyle || 'dots'));
  }

  const clk = homeEl.querySelector('.hero-clock');
  const sub = homeEl.querySelector('.hero-sub');
  const grid = homeEl.querySelector('.quick-grid');
  if (clk) clk.classList.toggle('accent', settings.clkStyle === 'accent');
  if (sub) sub.classList.toggle('hidden', !settings.showDate);
  if (grid) grid.classList.toggle('hidden', !settings.showShortcuts);
}

function updateAppearancePreview(theme, accent) {
  const preview = $('appearancePreview');
  if (!preview) return;
  preview.className = 'ui-preview ' + (theme || 'theme-graphite');
  preview.style.setProperty('--preview-accent', accent || '#e8e8e8');
  preview.classList.toggle('preview-accent-clock', settings.clkStyle === 'accent');
  preview.classList.toggle('preview-hide-date', !settings.showDate);
  preview.classList.toggle('preview-hide-tiles', !settings.showShortcuts);
  preview.classList.remove('bg-dots', 'bg-grid', 'bg-aurora', 'bg-mesh', 'bg-clean');
  if (settings.bgUrl) {
    const dim = Math.min(85, Math.max(20, Number(settings.bgDim) || 55)) / 100;
    const top = Math.max(0, dim - 0.12).toFixed(2);
    const bot = Math.min(0.95, dim + 0.08).toFixed(2);
    preview.style.backgroundImage = `linear-gradient(rgba(12, 12, 12,${top}), rgba(12, 12, 12,${bot})), url("${settings.bgUrl}")`;
    preview.style.backgroundSize = 'cover';
    preview.style.backgroundPosition = 'center';
  } else {
    preview.style.backgroundImage = '';
    preview.style.backgroundSize = '';
    preview.style.backgroundPosition = '';
    preview.classList.add('bg-' + (settings.bgStyle || 'dots'));
  }
  const clock = $('previewClock');
  const date = $('previewDate');
  if (clock) clock.textContent = getTime();
  if (date) date.textContent = getDate();
}

function injectCustomCss(wv) {
  if (!settings.customCss.trim()) return;
  try {
    if (wv.getURL() && wv.getURL() !== 'about:blank') {
      wv.insertCSS(settings.customCss).catch(() => {});
    }
  } catch (e) {}
}

on('minBtn', 'click', () => ipcRenderer.send('win-minimize'));
on('maxBtn', 'click', () => ipcRenderer.send('win-maximize'));
on('closeBtn', 'click', () => ipcRenderer.send('win-close'));
document.querySelector('.titlebar')?.addEventListener('dblclick', (e) => {
  if (e.target.closest('.no-drag')) return;
  ipcRenderer.send('win-maximize');
});

const getTime = () => new Date().toTimeString().slice(0, 5);
const getDate = () => new Date().toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

const xIcon = () => '<span class="x-icon" aria-hidden="true"></span>';
const pinIcon = () => '<span class="tab-pin" role="button" aria-label="Pin tab" title="Pin tab"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 17v5"></path><path d="M9 3h6l-1 6 3 3v2H7v-2l3-3-1-6z"></path></svg></span>';
const DEFAULT_FAVICON = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><rect width="16" height="16" rx="3" fill="%23222"/><circle cx="8" cy="8" r="3" fill="%23e8e8e8"/></svg>');

const MONO_ACCENTS = ['#ffffff', '#e8e8e8', '#cfcfcf', '#b8b8b8', '#9e9e9e', '#858585', '#6e6e6e', '#575757'];
function toMonochrome(hex) {
  if (typeof hex !== 'string' || !/^#[0-9a-fA-F]{6}$/.test(hex)) return '#e8e8e8';
  const r = parseInt(hex.slice(1, 3), 16);
  const g = parseInt(hex.slice(3, 5), 16);
  const b = parseInt(hex.slice(5, 7), 16);
  const v = Math.round(0.299 * r + 0.587 * g + 0.114 * b).toString(16).padStart(2, '0');
  return '#' + v + v + v;
}
function setAccent(color) {
  const mono = toMonochrome(color);
  if (settings.perTabTheme && getActiveTab()) getActiveTab().accent = mono;
  else settings.accent = mono;
  saveSettings();
  applyGlobalSettings();
}

function renderGrids() {
  document.querySelectorAll('.quick-grid').forEach(grid => {
    grid.innerHTML = '';
    tiles.forEach((t, idx) => {
      const el = document.createElement('div');
      el.className = 'tile';
      el.innerHTML = '<span class="tile-del" role="button" aria-label="Remove shortcut" title="Remove shortcut">' + xIcon() + '</span><div class="tile-badge">' + escapeHtml(t.tag) + '</div><span>' + escapeHtml(t.name) + '</span>';
      el.onclick = (e) => {
        if (e.target.classList.contains('tile-del')) {
          tiles.splice(idx, 1);
          localStorage.setItem('ds_tiles', JSON.stringify(tiles));
          renderGrids();
        } else if (activeTabId) navigateTab(activeTabId, t.url);
      };
      grid.appendChild(el);
    });
    const addBtn = document.createElement('div');
    addBtn.className = 'tile';
    addBtn.innerHTML = '<div class="tile-badge">+</div><span>Add</span>';
    addBtn.onclick = () => $('tileModal')?.classList.remove('hidden');
    grid.appendChild(addBtn);
  });
}

on('cancelTileBtn', 'click', () => $('tileModal')?.classList.add('hidden'));
on('confirmTileBtn', 'click', () => {
  const name = $('tileNameInput').value.trim();
  let url = $('tileUrlInput').value.trim();
  if (!name || !url) return;
  if (!url.startsWith('http')) url = 'http://' + url;
  tiles.push({ tag: name.slice(0, 3).toUpperCase(), name, url });
  localStorage.setItem('ds_tiles', JSON.stringify(tiles));
  renderGrids();
  $('tileNameInput').value = '';
  $('tileUrlInput').value = '';
  $('tileModal')?.classList.add('hidden');
});
function createTab(initialUrl = '') {
  const id = ++tabCounter;
  const tabBtn = document.createElement('div');
  tabBtn.className = 'tab';
  tabBtn.innerHTML = '<img class="tab-favicon" src="' + DEFAULT_FAVICON + '" style="display:none"><span class="tab-title">New Tab</span>' + pinIcon() + '<span class="tab-close" role="button" aria-label="Close tab" title="Close tab">' + xIcon() + '</span>';
  tabBtn.onclick = (e) => {
    if (e.target?.closest?.('.tab-pin')) { e.stopPropagation(); togglePinTab(id); return; }
    if (e.target?.closest?.('.tab-close')) { e.stopPropagation(); closeTab(id); return; }
    switchTab(id);
  };
  tabBtn.ondblclick = (e) => { if (!e.target?.closest?.('.tab-close') && !e.target?.closest?.('.tab-pin')) togglePinTab(id); };
  tabBtn.addEventListener('auxclick', (e) => {
    if (e.button !== 1) return;
    e.preventDefault();
    closeTab(id);
  });

  const viewWrapper = document.createElement('div');
  viewWrapper.className = 'tab-view';

  const wv = document.createElement('webview');
  wv.src = 'about:blank';

  const homePage = document.createElement('div');
  homePage.className = 'new-tab-page';
  homePage.innerHTML = '<div><div class="hero-clock">' + getTime() + '</div><div class="hero-sub">' + getDate() + '</div></div><div class="hero-search-wrap"><input class="hero-search" type="text" placeholder="Search web or enter localhost..."></div><div class="quick-grid"></div>';

  viewWrapper.appendChild(wv);
  viewWrapper.appendChild(homePage);

  const heroSearch = homePage.querySelector('.hero-search');
  const favImg = tabBtn.querySelector('.tab-favicon');

  heroSearch.onkeydown = (e) => { if (e.key === 'Enter') navigateTab(id, heroSearch.value); };
  wv.addEventListener('did-fail-load', (e) => { if (e.errorCode === -3) return; if (activeTabId === id) finishLoadingBar(false); });
  wv.addEventListener('did-start-loading', () => { if (activeTabId === id) showLoadingBar(); });
  wv.addEventListener('did-stop-loading', () => { if (activeTabId === id) finishLoadingBar(true); });
  wv.addEventListener('dom-ready', () => injectCustomCss(wv));
  const onNavigated = (url) => {
    if (!url || url === 'about:blank') return;
    const tab = tabs.find(t => t.id === id);
    if (tab) {
      tab.savedUrl = url;
      tab.tabBtn.classList.remove('sleeping');
    }
    if (activeTabId === id) $('urlInput').value = url;
    if (!historyList[0] || historyList[0].url !== url) {
      historyList.unshift({ title: url, url });
      historyList = historyList.slice(0, 60);
      localStorage.setItem('ds_history', JSON.stringify(historyList));
    }
  };
  wv.addEventListener('did-navigate', (e) => onNavigated(e.url));
  wv.addEventListener('did-navigate-in-page', (e) => { if (e.isMainFrame) onNavigated(e.url); });
  wv.addEventListener('page-title-updated', (e) => { tabBtn.querySelector('.tab-title').textContent = e.title || 'Tab'; });
  wv.addEventListener('page-favicon-updated', (e) => {
    if (e.favicons && e.favicons.length > 0) { favImg.src = e.favicons[0]; favImg.style.display = 'block'; }
  });
  wv.addEventListener('found-in-page', (e) => {
    if (activeTabId !== id || !$('findCount')) return;
    const r = e.result || {};
    $('findCount').textContent = r.matches ? ((r.activeMatchOrdinal || 1) + ' / ' + r.matches) : '0 / 0';
  });

  $('tabsContainer').appendChild(tabBtn);
  $('viewsContainer').appendChild(viewWrapper);

  tabs.push({ id, tabBtn, viewWrapper, wv, homePage, favImg, pinned: false, zoom: 0, lastActive: Date.now(), savedUrl: '', theme: settings.theme, accent: settings.accent });
  updateHomePageStyle(homePage);
  renderGrids();
  switchTab(id);
  if (initialUrl) navigateTab(id, initialUrl);
}
function switchTab(id) {
  activeTabId = id;
  tabs.forEach(t => {
    const active = t.id === id;
    t.tabBtn.classList.toggle('active', active);
    t.viewWrapper.classList.toggle('active', active);
    if (active) {
      t.lastActive = Date.now();
      wakeTab(t);
      let u = '';
      try { u = t.wv.getURL(); } catch (e) {}
      $('urlInput').value = (!u || u === 'about:blank') ? (t.savedUrl || '') : u;
    }
  });
  applyGlobalSettings();
}

function closeTab(id) {
  const idx = tabs.findIndex(t => t.id === id);
  if (idx === -1) return;
  tabs[idx].tabBtn.remove();
  tabs[idx].viewWrapper.remove();
  tabs.splice(idx, 1);
  if (tabs.length === 0) createTab();
  else if (activeTabId === id) switchTab(tabs[Math.max(0, idx - 1)].id);
}

const getActiveTab = () => tabs.find(t => t.id === activeTabId);

function saveSession() {
  try {
    const session = tabs.filter(t => t.savedUrl).slice(0, 20).map(t => ({ url: t.savedUrl, pinned: !!t.pinned }));
    localStorage.setItem('ds_session', JSON.stringify(session));
  } catch (e) {}
}
function restoreSessionTabs() {
  const session = getStore('ds_session', []);
  if (!settings.restoreSession || !Array.isArray(session) || !session.length) return false;
  session.slice(0, 20).forEach(entry => {
    const url = typeof entry === 'string' ? entry : entry?.url;
    if (!url) return;
    createTab(url);
    if (typeof entry === 'object' && entry.pinned) setTabPinned(tabs[tabs.length - 1], true);
  });
  reorderTabs();
  return tabs.some(t => t.savedUrl);
}

function reorderTabs() {
  const container = $('tabsContainer');
  if (!container) return;
  [...tabs].sort((a, b) => (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0)).forEach(t => container.appendChild(t.tabBtn));
}
function setTabPinned(tab, pinned) {
  if (!tab) return;
  tab.pinned = !!pinned;
  tab.tabBtn.classList.toggle('pinned', tab.pinned);
  const pin = tab.tabBtn.querySelector('.tab-pin');
  if (pin) {
    pin.setAttribute('aria-label', tab.pinned ? 'Unpin tab' : 'Pin tab');
    pin.setAttribute('title', tab.pinned ? 'Unpin tab' : 'Pin tab');
  }
  reorderTabs();
}
function togglePinTab(id) {
  const tab = tabs.find(t => t.id === id);
  if (tab) setTabPinned(tab, !tab.pinned);
}

function sleepTab(tab, force = false) {
  if (!tab || tab.homePage.classList.contains('hidden') === false) return;
  try {
    const url = tab.wv.getURL();
    if (!url || url === 'about:blank') return;
    tab.savedUrl = url;
  } catch (e) { return; }
  if (!tab.savedUrl) return;
  try { tab.wv.stop(); } catch (e) {}
  tab.wv.setAttribute('src', 'about:blank');
  tab.tabBtn.classList.add('sleeping');
}

function wakeTab(tab) {
  if (!tab) return;
  if (tab.tabBtn.classList.contains('sleeping') && tab.savedUrl) {
    tab.tabBtn.classList.remove('sleeping');
    tab.wv.setAttribute('src', tab.savedUrl);
    tab.homePage.classList.add('hidden');
  }
}

function navigateTab(id, query) {
  const tab = tabs.find(t => t.id === id);
  if (!tab || !query.trim()) return;
  const q = query.trim();
  const isLocal = q.startsWith('localhost') || q.startsWith('127.0.0.1');
  const isUrl = (q.includes('.') && !q.includes(' ')) || isLocal;
  const sep = String.fromCharCode(63) + 'q=';
  const map = {
    google: atob('aHR0cHM6Ly93d3cuZ29vZ2xlLmNvbS9zZWFyY2g=') + sep,
    ddg: atob('aHR0cHM6Ly9kdWNrZHVja2dvLmNvbS8=') + sep,
    github: atob('aHR0cHM6Ly9naXRodWIuY29tL3NlYXJjaA==') + sep
  };

  let target = '';
  if (q.startsWith('data:') || q.startsWith('file:')) target = q;
  else if (q.startsWith('http://') || q.startsWith('https://')) target = q;
  else if (isLocal) target = 'http://' + q;
  else if (isUrl) target = 'https://' + q;
  else target = (map[settings.engine] || map.google) + encodeURIComponent(q);

  tab.wv.setAttribute('src', target);
  tab.savedUrl = target;
  tab.lastActive = Date.now();
  tab.tabBtn.classList.remove('sleeping');
  tab.homePage.classList.add('hidden');
  if (activeTabId === id) $('urlInput').value = target;
}
on('newTabBtn', 'click', () => createTab());

/* Middle-click closes a tab; the wheel scrolls an overflowing tab strip. */
$('tabsContainer')?.addEventListener('wheel', (e) => {
  const strip = e.currentTarget;
  if (strip.scrollWidth <= strip.clientWidth) return;
  e.preventDefault();
  const delta = Math.abs(e.deltaY) > Math.abs(e.deltaX) ? e.deltaY : e.deltaX;
  strip.scrollLeft += delta;
}, { passive: false });

on('backBtn', 'click', () => getActiveTab()?.wv.goBack());
on('fwdBtn', 'click', () => getActiveTab()?.wv.goForward());
on('reloadBtn', 'click', () => getActiveTab()?.wv.reload());
on('homeBtn', 'click', () => {
  const t = getActiveTab();
  if (!t) return;
  try { t.wv.stop(); } catch (e) {}
  t.wv.setAttribute('src', 'about:blank');
  t.savedUrl = '';
  t.tabBtn.classList.remove('sleeping');
  t.homePage.classList.remove('hidden');
  t.favImg.style.display = 'none';
  t.favImg.src = '';
  t.tabBtn.querySelector('.tab-title').textContent = 'New Tab';
  $('urlInput').value = '';
  const hs = t.homePage.querySelector('.hero-search');
  if (hs) hs.value = '';
});
on('inspectBtn', 'click', () => {
  const t = getActiveTab();
  if (t && t.homePage.classList.contains('hidden')) t.wv.openDevTools();
});
on('urlInput', 'input', (e) => { renderOmniboxSuggestions(e.target.value); });
on('urlInput', 'focus', (e) => { renderOmniboxSuggestions(e.target.value); });
on('urlInput', 'blur', () => { setTimeout(hideOmnibox, 120); });
on('urlInput', 'keydown', (e) => {
  const popupOpen = $('omniboxPopup') && !$('omniboxPopup').classList.contains('hidden');
  if (popupOpen && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
    e.preventDefault();
    const max = omniItems.length - 1;
    if (max < 0) return;
    if (e.key === 'ArrowDown') omniIndex = omniIndex >= max ? 0 : omniIndex + 1;
    else omniIndex = omniIndex <= 0 ? max : omniIndex - 1;
    updateOmniboxActive();
    const item = omniItems[omniIndex];
    if (item) $('urlInput').value = item.url;
    return;
  }
  if (e.key === 'Escape') { hideOmnibox(); return; }
  if (e.key === 'Enter') {
    e.preventDefault();
    if (popupOpen && omniIndex >= 0 && omniItems[omniIndex]) { chooseOmnibox(omniIndex); return; }
    hideOmnibox();
    if (activeTabId) navigateTab(activeTabId, $('urlInput').value);
  }
});

on('bookmarkBtn', 'click', () => {
  const url = $('urlInput').value.trim();
  if (!url) return;
  const title = getActiveTab()?.tabBtn.querySelector('.tab-title').textContent || url;
  bookmarks.unshift({ title, url });
  localStorage.setItem('ds_bookmarks', JSON.stringify(bookmarks));
  renderLists();
});

function renderLists() {
  const bList = $('bookmarksList');
  const hList = $('historyList');
  if (bList) {
    bList.innerHTML = bookmarks.length ? '' : 'No bookmarks yet';
    bookmarks.forEach((item, idx) => {
      const row = document.createElement('div');
      row.className = 'list-row';
      row.innerHTML = '<span class="row-title">' + escapeHtml(item.title) + '</span><button class="del-row" aria-label="Remove bookmark" title="Remove bookmark">' + xIcon() + '</button>';
      row.onclick = (e) => {
        if (e.target.classList.contains('del-row')) {
          bookmarks.splice(idx, 1);
          localStorage.setItem('ds_bookmarks', JSON.stringify(bookmarks));
          renderLists();
        } else {
          $('settingsModal')?.classList.add('hidden');
          if (activeTabId) navigateTab(activeTabId, item.url);
        }
      };
      bList.appendChild(row);
    });
  }
  if (hList) {
    hList.innerHTML = historyList.length ? '' : 'History is empty';
    historyList.forEach(item => {
      const row = document.createElement('div');
      row.className = 'list-row';
      row.innerHTML = '<span class="row-title">' + escapeHtml(item.title) + '</span>';
      row.onclick = () => {
        $('settingsModal')?.classList.add('hidden');
        if (activeTabId) navigateTab(activeTabId, item.url);
      };
      hList.appendChild(row);
    });
  }
}

/* ---------- Downloads & shield counters ---------- */
function formatBytes(n) {
  const v = Math.max(0, Number(n) || 0);
  if (v < 1024) return v + ' B';
  if (v < 1024 * 1024) return (v / 1024).toFixed(1) + ' KB';
  return (v / (1024 * 1024)).toFixed(1) + ' MB';
}
function formatTime(ts) {
  const d = new Date(Number(ts) || Date.now());
  return d.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' });
}
function downloadStateLabel(item) {
  if (item.state === 'completed') return 'Done';
  if (item.state === 'cancelled') return 'Cancelled';
  if (item.state === 'interrupted') return 'Interrupted';
  if (item.state === 'starting') return 'Starting';
  const pct = item.total ? Math.round((item.received / item.total) * 100) : 0;
  return pct + '%';
}
function renderDownloads() {
  const list = $('downloadsList');
  if (list) {
    list.innerHTML = downloadHistory.length ? '' : 'No downloads yet';
    downloadHistory.forEach(item => {
      const pct = item.total ? Math.min(100, Math.round((item.received / item.total) * 100)) : 0;
      const row = document.createElement('div');
      row.className = 'download-row';
      row.innerHTML = '<span class="download-icon">DL</span><span class="download-info">'
        + '<span class="download-name">' + escapeHtml(item.filename) + '</span>'
        + '<span class="download-meta">' + escapeHtml(downloadStateLabel(item) + ' · ' + formatBytes(item.received) + ' / ' + formatBytes(item.total) + ' · ' + formatTime(item.date)) + '</span>'
        + (item.state === 'progress' ? '<span class="download-progress"><i style="width:' + pct + '%"></i></span>' : '')
        + '</span><span class="download-actions"><button class="mini-action" data-open="1">Open</button><button class="mini-action" data-show="1">Show</button></span>';
      row.querySelector('[data-open]').onclick = () => ipcRenderer.send('download-open', item.savePath);
      row.querySelector('[data-show]').onclick = () => ipcRenderer.send('download-show', item.savePath);
      list.appendChild(row);
    });
  }
  const badge = $('downloadBadge');
  if (badge) {
    const running = downloadHistory.filter(d => d.state === 'progress' || d.state === 'starting').length;
    badge.textContent = String(running || downloadHistory.length);
    badge.classList.toggle('hidden', running === 0);
  }
}
function openDownloads() {
  renderDownloads();
  $('downloadsModal')?.classList.remove('hidden');
}
function setShieldCount(n) {
  shieldStats.blocked = Math.max(0, Number(n) || 0);
  if ($('shieldBlockedCount')) $('shieldBlockedCount').textContent = shieldStats.blocked.toLocaleString('en-US');
  updateStatusBar();
}
on('downloadsBtn', 'click', openDownloads);
on('closeDownloadsBtn', 'click', () => $('downloadsModal')?.classList.add('hidden'));
on('downloadsModal', 'click', (e) => { if (e.target === $('downloadsModal')) $('downloadsModal')?.classList.add('hidden'); });
on('openDownloadsFolderBtn', 'click', () => ipcRenderer.send('download-folder'));
on('clearDownloadsBtn', 'click', async () => {
  downloadHistory = [];
  localStorage.setItem('ds_downloads', '[]');
  renderDownloads();
  try { await ipcRenderer.invoke('downloads-clear'); } catch (e) {}
});
on('resetShieldBtn', 'click', async () => {
  try { setShieldCount((await ipcRenderer.invoke('shield-reset-stats')).blocked); }
  catch (e) { setShieldCount(0); }
});
ipcRenderer.on('download-update', (_, payload) => {
  if (!payload || !payload.item) return;
  const item = payload.item;
  const idx = downloadHistory.findIndex(d => d.id === item.id);
  if (idx === -1) downloadHistory.unshift(item);
  else downloadHistory[idx] = { ...downloadHistory[idx], ...item };
  downloadHistory = downloadHistory.slice(0, 150);
  localStorage.setItem('ds_downloads', JSON.stringify(downloadHistory));
  renderDownloads();
});
ipcRenderer.on('shield-blocked', (_, payload) => setShieldCount(payload?.blocked || 0));
ipcRenderer.on('fullscreen-changed', (_, isFullscreen) => {
  document.body.classList.toggle('fullscreen', !!isFullscreen);
  positionSpotlight(TOUR_STEPS[tourIndex]?.focus || null);
});
(async () => {
  try {
    const stats = await ipcRenderer.invoke('shield-stats');
    setShieldCount(stats.blocked);
  } catch (e) { setShieldCount(0); }
  try {
    const live = await ipcRenderer.invoke('downloads-list');
    const map = new Map(downloadHistory.map(d => [d.id, d]));
    live.forEach(d => map.set(d.id, { ...map.get(d.id), ...d }));
    downloadHistory = Array.from(map.values()).sort((a, b) => b.date - a.date).slice(0, 150);
    localStorage.setItem('ds_downloads', JSON.stringify(downloadHistory));
    renderDownloads();
  } catch (e) { renderDownloads(); }
})();

on('clearHistoryBtn', 'click', () => {
  historyList = new Array();
  localStorage.setItem('ds_history', '[]');
  renderLists();
});

function openSettingsModal(tabName = 'appearance') {
  renderLists();
  if (tabName === 'shortcuts') renderShortcuts();
  if (tabName === 'storage') renderStoragePaths();
  if ($('scratchpadArea')) $('scratchpadArea').value = localStorage.getItem('ds_notes') || '';
  $('settingsModal')?.classList.remove('hidden');
  document.querySelectorAll('.set-nav').forEach(b => b.classList.toggle('active', b.dataset.tab === tabName));
  document.querySelectorAll('.set-page').forEach(p => p.classList.toggle('active', p.id === 'page-' + tabName));
}

on('settingsBtn', 'click', () => openSettingsModal('appearance'));
on('commandBtn', 'click', () => openCommandPalette());
on('statusGuide', 'click', () => startOnboarding(true));
on('statusSettings', 'click', () => openSettingsModal('appearance'));
on('closeSettingsBtn', 'click', () => $('settingsModal')?.classList.add('hidden'));
on('settingsModal', 'click', (e) => { if (e.target === $('settingsModal')) $('settingsModal')?.classList.add('hidden'); });
document.querySelectorAll('.set-nav').forEach(btn => { btn.onclick = () => openSettingsModal(btn.dataset.tab); });
on('scratchpadArea', 'input', (e) => localStorage.setItem('ds_notes', e.target.value));
document.querySelectorAll('.theme-card').forEach(btn => {
  btn.onclick = () => {
    const t = btn.dataset.theme;
    const acc = toMonochrome(THEME_ACCENTS[t] || defaultSettings.accent);
    if (settings.perTabTheme && getActiveTab()) { getActiveTab().theme = t; getActiveTab().accent = acc; }
    else { settings.theme = t; settings.accent = acc; }
    saveSettings(); applyGlobalSettings();
  };
});

on('accentPicker', 'input', (e) => setAccent(e.target.value));
document.querySelectorAll('.color-swatch').forEach(btn => { btn.onclick = () => setAccent(btn.dataset.accent); });
on('perTabThemeToggle', 'change', (e) => { settings.perTabTheme = e.target.checked; saveSettings(); applyGlobalSettings(); });
document.querySelectorAll('.bg-btn').forEach(b => {
  b.onclick = () => {
    settings.bgStyle = b.dataset.bg;
    settings.bgUrl = '';
    if (!settings.perTabTheme) settings.accent = toMonochrome(BG_ACCENTS[settings.bgStyle] || defaultSettings.accent);
    saveSettings();
    applyGlobalSettings();
  };
});
on('applyBgUrlBtn', 'click', () => { settings.bgUrl = $('bgUrlInput').value.trim(); saveSettings(); applyGlobalSettings(); });
on('clearBgUrlBtn', 'click', () => { settings.bgUrl = ''; if ($('bgUrlInput')) $('bgUrlInput').value = ''; saveSettings(); applyGlobalSettings(); });
on('bgDimRange', 'input', (e) => { settings.bgDim = Number(e.target.value); saveSettings(); applyGlobalSettings(); });
document.querySelectorAll('.clk-btn').forEach(b => { b.onclick = () => { settings.clkStyle = b.dataset.clk; saveSettings(); applyGlobalSettings(); }; });
on('showDateToggle', 'change', (e) => { settings.showDate = e.target.checked; saveSettings(); applyGlobalSettings(); });
on('showShortcutsToggle', 'change', (e) => { settings.showShortcuts = e.target.checked; saveSettings(); applyGlobalSettings(); });
on('radiusRange', 'input', (e) => { settings.radius = Number(e.target.value); saveSettings(); applyGlobalSettings(); });
on('resetAppearanceBtn', 'click', () => {
  const keep = { engine: settings.engine, blockAds: settings.blockAds, httpsOnly: settings.httpsOnly, dnt: settings.dnt, ua: settings.ua, customCss: settings.customCss, sleepTabs: settings.sleepTabs, noAnim: settings.noAnim };
  settings = { ...defaultSettings, ...keep };
  tabs.forEach(t => { t.theme = settings.theme; t.accent = settings.accent; });
  saveSettings(); applyGlobalSettings();
});
document.querySelectorAll('.eng-btn').forEach(b => { b.onclick = () => { settings.engine = b.dataset.eng; saveSettings(); applyGlobalSettings(); }; });

on('blockAdsToggle', 'change', (e) => { settings.blockAds = e.target.checked; saveSettings(); applyGlobalSettings(); });
on('blockTrackersToggle', 'change', (e) => { settings.blockTrackers = e.target.checked; saveSettings(); applyGlobalSettings(); });
on('blockMinersToggle', 'change', (e) => { settings.blockMiners = e.target.checked; saveSettings(); applyGlobalSettings(); });
on('httpsOnlyToggle', 'change', (e) => { settings.httpsOnly = e.target.checked; saveSettings(); applyGlobalSettings(); });
on('dntToggle', 'change', (e) => { settings.dnt = e.target.checked; saveSettings(); applyGlobalSettings(); });
on('uaSelect', 'change', (e) => { settings.ua = e.target.value; saveSettings(); applyGlobalSettings(); });
on('applyCssBtn', 'click', () => { settings.customCss = $('customCssInput').value; saveSettings(); applyGlobalSettings(); });
on('sleepToggle', 'change', (e) => { settings.sleepTabs = e.target.checked; saveSettings(); });
on('fastAnimToggle', 'change', (e) => { settings.noAnim = e.target.checked; saveSettings(); applyGlobalSettings(); });
on('freeMemBtn', 'click', () => {
  tabs.forEach(t => {
    if (t.id !== activeTabId) sleepTab(t);
  });
});

const CODE_TEMPLATES = {
  cpp: {
    starter: '#include <iostream>\nint main() {\n  std::cout << "Hello from DevSpace" << std::endl;\n  return 0;\n}',
    stdin: '#include <iostream>\n#include <string>\nint main() {\n  std::string value;\n  std::getline(std::cin, value);\n  std::cout << "Input: " << value << std::endl;\n  return 0;\n}',
    loop: '#include <iostream>\nint main() {\n  for (int i = 1; i <= 5; i++) std::cout << i << "\\n";\n  return 0;\n}'
  },
  python: {
    starter: 'print("Hello from DevSpace")',
    stdin: 'value = input("Input: ")\nprint("You typed:", value)',
    loop: 'for i in range(1, 6):\n    print(i)'
  },
  js: {
    starter: 'console.log("Hello from DevSpace");',
    fetch: 'fetch("https://api.github.com")\n  .then(r => r.json())\n  .then(d => console.log(d.current_user_url || "Connected"))\n  .catch(e => console.error(e.message));',
    loop: 'for (let i = 1; i <= 5; i++) console.log(i);'
  },
  ts: {
    starter: 'const greet = (name: string): string => `Hello, ${name}`;\nconsole.log(greet("DevSpace"));',
    types: 'type User = { id: number; name: string };\nconst user: User = { id: 1, name: "DevSpace" };\nconsole.log(user.name);'
  },
  html: {
    starter: '<!doctype html>\n<html lang="en">\n<head><meta charset="utf-8"><title>DevSpace Preview</title></head>\n<body style="font-family:system-ui;padding:32px">\n<h1>Hello from DevSpace</h1>\n<p>Use Preview to render this document.</p>\n</body>\n</html>',
    dom: '<!doctype html>\n<html lang="en"><body style="font-family:system-ui;padding:32px">\n<h1 id="title">Waiting...</h1>\n<button id="action">Click me</button>\n<script>document.getElementById("action").onclick = () => document.getElementById("title").textContent = "Ready";<\/script>\n</body></html>',
    styles: '<!doctype html>\n<html><head><style>body{background:#080808;color:#eee;font-family:system-ui;padding:32px}.card{border:1px solid #444;border-radius:12px;padding:20px}</style></head>\n<body><div class="card">Liquid glass, but monochrome.</div></body></html>'
  },
  go: {
    starter: 'package main\n\nimport "fmt"\n\nfunc main() { fmt.Println("Hello from DevSpace") }',
    loop: 'package main\n\nimport "fmt"\n\nfunc main() {\n  for i := 1; i <= 5; i++ { fmt.Println(i) }\n}'
  },
  rust: {
    starter: 'fn main() { println!("Hello from DevSpace"); }',
    loop: 'fn main() {\n  for i in 1..=5 { println!("{}", i); }\n}'
  },
  java: {
    starter: 'public class Main {\n  public static void main(String[] args) {\n    System.out.println("Hello from DevSpace");\n  }\n}',
    loop: 'public class Main {\n  public static void main(String[] args) {\n    for (int i = 1; i <= 5; i++) System.out.println(i);\n  }\n}'
  },
  bash: {
    starter: 'echo "Hello from DevSpace"',
    loop: 'for i in 1 2 3 4 5; do echo "$i"; done'
  }
};
const TEMPLATE_LABELS = { starter: 'Starter', stdin: 'Read stdin', loop: 'Loop', fetch: 'Fetch API', dom: 'DOM demo', styles: 'Styled card', types: 'Type shapes' };

function currentTemplates(lang) { return CODE_TEMPLATES[lang] || CODE_TEMPLATES.js; }
function populateTemplates(lang) {
  const sel = $('templateSelect');
  if (!sel) return;
  const t = currentTemplates(lang);
  sel.innerHTML = Object.keys(t).map(k => '<option value="' + k + '">' + escapeHtml(TEMPLATE_LABELS[k] || k) + '</option>').join('');
}
function saveCodeToStore() {
  if (!settings.autoSaveCode || !$('codeEditor')) return;
  try { localStorage.setItem('ds_code_' + currentLang, $('codeEditor').value); } catch (e) {}
}
function loadCodeForLang(lang) {
  if (settings.autoSaveCode) {
    try {
      const saved = localStorage.getItem('ds_code_' + lang);
      if (saved !== null) return saved;
    } catch (e) {}
  }
  return currentTemplates(lang).starter;
}
function applyCodeToEditor(code) {
  const ed = $('codeEditor');
  if (!ed) return;
  ed.value = code;
  ed.scrollTop = 0;
  updateCursorStatus();
  saveCodeToStore();
}
function updateEditorGutter() {
  const ed = $('codeEditor');
  const gutter = $('editorGutter');
  if (!ed || !gutter) return;
  const count = Math.max(1, ed.value.split('\n').length);
  gutter.textContent = Array.from({ length: count }, (_, i) => i + 1).join('\n');
  gutter.scrollTop = ed.scrollTop;
}
function updateSandboxControls() {
  const build = $('buildExeBtn');
  const preview = $('previewHtmlBtn');
  if (build) build.style.display = ['cpp', 'rust', 'go'].includes(currentLang) ? 'inline-block' : 'none';
  if (preview) preview.style.display = currentLang === 'html' ? 'inline-block' : 'none';
}
on('langSelect', 'change', (e) => {
  saveCodeToStore();
  currentLang = e.target.value;
  populateTemplates(currentLang);
  applyCodeToEditor(loadCodeForLang(currentLang));
  updateSandboxMeta();
  updateSandboxControls();
  setSandboxStatus('idle', 'Idle');
});
on('templateSelect', 'change', (e) => {
  const code = currentTemplates(currentLang)[e.target.value] || currentTemplates(currentLang).starter;
  applyCodeToEditor(code);
  setSandboxStatus('idle', 'Idle');
});
on('resetCodeBtn', 'click', () => {
  const sel = $('templateSelect');
  const key = sel?.value || 'starter';
  applyCodeToEditor(currentTemplates(currentLang)[key] || currentTemplates(currentLang).starter);
  setSandboxStatus('idle', 'Idle');
});
on('wrapCodeToggle', 'change', (e) => { settings.wrapCode = e.target.checked; saveSettings(); applyGlobalSettings(); });
on('editorFontRange', 'input', (e) => { settings.editorFontSize = Number(e.target.value) || 12.5; saveSettings(); applyGlobalSettings(); });
on('autoSaveToggle', 'change', (e) => { settings.autoSaveCode = e.target.checked; saveSettings(); if (settings.autoSaveCode) saveCodeToStore(); });
on('previewHtmlBtn', 'click', () => {
  if (currentLang !== 'html') return;
  const url = 'data:text/html;charset=utf-8,' + encodeURIComponent($('codeEditor').value);
  if (activeTabId) navigateTab(activeTabId, url); else createTab(url);
});
if ($('codeEditor')) {
  ['keyup', 'click', 'input', 'select', 'mouseup'].forEach(ev => $('codeEditor').addEventListener(ev, () => { updateCursorStatus(); updateEditorGutter(); }));
  $('codeEditor').addEventListener('input', saveCodeToStore);
  $('codeEditor').addEventListener('scroll', () => {
    const gutter = $('editorGutter');
    if (gutter) gutter.scrollTop = $('codeEditor').scrollTop;
  });
}
populateTemplates(currentLang);
applyCodeToEditor(loadCodeForLang(currentLang));
updateSandboxMeta();
updateSandboxControls();
updateEditorGutter();
updateCursorStatus();
setSandboxStatus('idle', 'Idle');

on('devToggleBtn', 'click', () => $('devPanel')?.classList.toggle('open'));

(() => {
  const resizer = $('devResizer');
  const panel = $('devPanel');
  if (!resizer || !panel) return;
  let dragging = false;
  let startX = 0;
  let startWidth = 0;

  const onMove = (e) => {
    if (!dragging) return;
    const dx = startX - e.clientX;
    const next = Math.min(900, Math.max(320, startWidth + dx));
    panel.style.width = next + 'px';
  };

  const onUp = () => {
    if (!dragging) return;
    dragging = false;
    document.body.style.cursor = '';
    document.body.style.userSelect = '';
    window.removeEventListener('mousemove', onMove);
    window.removeEventListener('mouseup', onUp);
  };

  resizer.addEventListener('mousedown', (e) => {
    if (!panel.classList.contains('open')) return;
    dragging = true;
    startX = e.clientX;
    startWidth = panel.getBoundingClientRect().width;
    document.body.style.cursor = 'ew-resize';
    document.body.style.userSelect = 'none';
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    e.preventDefault();
  });
})();
async function runSandboxCode() {
  if (sandboxBusy) return;
  if ($('devPanel') && !$('devPanel').classList.contains('open')) $('devPanel').classList.add('open');
  setSandboxBusy(true);
  setSandboxStatus('running', 'Running');
  $('consoleOutput').textContent = 'Running...';
  try {
    const result = await ipcRenderer.invoke('run-code', {
      lang: currentLang,
      code: $('codeEditor').value,
      stdin: $('stdinInput')?.value || ''
    });
    $('consoleOutput').textContent = result;
    const isErr = /(^|\n)(Error:|Build error:|Traceback|SyntaxError|ReferenceError|TypeError|not found|Stopped after)/i.test(result || '');
    setSandboxStatus(isErr ? 'error' : 'success', isErr ? 'Error' : 'Success');
  } catch (e) {
    $('consoleOutput').textContent = 'Error: ' + (e && e.message ? e.message : String(e));
    setSandboxStatus('error', 'Error');
  } finally {
    setSandboxBusy(false);
  }
}
async function buildSandboxExe() {
  if (sandboxBusy) return;
  if (!['cpp', 'rust', 'go'].includes(currentLang)) {
    $('consoleOutput').textContent = 'Build is available for C++, Rust and Go.';
    setSandboxStatus('error', 'Error');
    return;
  }
  if ($('devPanel') && !$('devPanel').classList.contains('open')) $('devPanel').classList.add('open');
  setSandboxBusy(true);
  setSandboxStatus('running', 'Building');
  $('consoleOutput').textContent = 'Building executable...';
  try {
    const result = await ipcRenderer.invoke('build-exe', { lang: currentLang, code: $('codeEditor').value });
    $('consoleOutput').textContent = result;
    const ok = /Built successfully:/i.test(result || '');
    const cancelled = /Cancelled./i.test(result || '');
    setSandboxStatus(ok ? 'success' : (cancelled ? 'idle' : 'error'), ok ? 'Success' : (cancelled ? 'Idle' : 'Error'));
  } catch (e) {
    $('consoleOutput').textContent = 'Error: ' + (e && e.message ? e.message : String(e));
    setSandboxStatus('error', 'Error');
  } finally {
    setSandboxBusy(false);
  }
}
on('runCodeBtn', 'click', runSandboxCode);
on('buildExeBtn', 'click', buildSandboxExe);

on('saveCodeBtn', 'click', async () => {
  saveCodeToStore();
  try {
    const result = await ipcRenderer.invoke('save-code', { lang: currentLang, code: $('codeEditor').value });
    $('consoleOutput').textContent = result;
    if (/^Saved:/i.test(result || '')) setSandboxStatus('success', 'Saved');
    else setSandboxStatus('idle', 'Idle');
  } catch (e) {
    $('consoleOutput').textContent = 'Error: ' + (e && e.message ? e.message : String(e));
    setSandboxStatus('error', 'Error');
  }
});
on('copyOutputBtn', 'click', async () => {
  const text = $('consoleOutput')?.textContent || '';
  try {
    await navigator.clipboard.writeText(text);
    setSandboxStatus('success', 'Copied');
  } catch (e) {
    $('consoleOutput').textContent = text + '\n\nClipboard access was blocked.';
    setSandboxStatus('error', 'Error');
  }
});
on('downloadOutputBtn', 'click', () => {
  const text = $('consoleOutput')?.textContent || '';
  const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'devspace-output.txt';
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
});
on('clearConsoleBtn', 'click', () => { $('consoleOutput').textContent = ''; });

on('commandInput', 'input', () => { commandIndex = 0; renderCommandPalette(); });
on('commandPalette', 'click', (e) => { if (e.target === $('commandPalette')) closeCommandPalette(); });



function showLoadingBar() {
  const bar = $('loadingBar');
  if (!bar) return;
  clearTimeout(loadingTimer);
  bar.classList.remove('done', 'fade');
  bar.style.width = '0%';
  bar.classList.add('active');
  requestAnimationFrame(() => { bar.style.width = '72%'; });
  loadingTimer = setTimeout(() => { if (bar.classList.contains('active') && !bar.classList.contains('done')) bar.style.width = '88%'; }, 700);
}
function finishLoadingBar(ok) {
  const bar = $('loadingBar');
  if (!bar) return;
  clearTimeout(loadingTimer);
  if (!bar.classList.contains('active')) return;
  bar.style.width = '100%';
  bar.classList.toggle('error', !ok);
  bar.classList.add('done');
  loadingTimer = setTimeout(() => {
    bar.classList.remove('active', 'done', 'error');
    bar.classList.add('fade');
    bar.style.width = '0%';
    setTimeout(() => bar.classList.remove('fade'), 180);
  }, 220);
}

/* ---------- Omnibox suggestions ---------- */
function getOmniboxSuggestions(query) {
  const q = (query || '').trim().toLowerCase();
  if (!q) return [];
  const pool = [];
  const seen = new Set();
  const push = (item) => {
    const key = (item.url || '').toLowerCase();
    if (!key || seen.has(key)) return;
    seen.add(key);
    pool.push(item);
  };
  bookmarks.forEach(b => push({ title: b.title || b.url, url: b.url, kind: 'Bookmark' }));
  historyList.forEach(h => push({ title: h.title || h.url, url: h.url, kind: 'History' }));
  const scored = pool.map(item => {
    const hay = ((item.title || '') + ' ' + (item.url || '')).toLowerCase();
    const idx = hay.indexOf(q);
    return { item, score: idx === -1 ? 999 : idx };
  }).filter(x => x.score !== 999);
  scored.sort((a, b) => a.score - b.score || a.item.title.length - b.item.title.length);
  return scored.slice(0, 6).map(x => x.item);
}

function renderOmniboxSuggestions(query) {
  const popup = $('omniboxPopup');
  if (!popup) return;
  omniItems = getOmniboxSuggestions(query);
  omniIndex = -1;
  if (!omniItems.length) { popup.innerHTML = ''; popup.classList.add('hidden'); return; }
  popup.innerHTML = omniItems.map((item, i) => {
    const kind = escapeHtml(item.kind || '');
    const title = escapeHtml(item.title || item.url || '');
    const url = escapeHtml(item.url || '');
    return '<button type="button" class="omnibox-item" role="option" data-omni-index="' + i + '" aria-selected="false">'
      + '<span class="omnibox-kind">' + kind + '</span>'
      + '<span class="omnibox-meta"><span class="omnibox-title">' + title + '</span><span class="omnibox-url">' + url + '</span></span>'
      + '</button>';
  }).join('');
  popup.classList.remove('hidden');
  popup.querySelectorAll('.omnibox-item').forEach(btn => {
    btn.addEventListener('mousedown', (e) => {
      e.preventDefault();
      const idx = Number(btn.dataset.omniIndex);
      chooseOmnibox(idx);
    });
  });
}

function updateOmniboxActive() {
  const popup = $('omniboxPopup');
  if (!popup) return;
  popup.querySelectorAll('.omnibox-item').forEach((el, i) => {
    const active = i === omniIndex;
    el.classList.toggle('active', active);
    el.setAttribute('aria-selected', active ? 'true' : 'false');
    if (active) el.scrollIntoView({ block: 'nearest' });
  });
}
function hideOmnibox() {
  const popup = $('omniboxPopup');
  if (!popup) return;
  popup.classList.add('hidden');
  popup.innerHTML = '';
  omniItems = [];
  omniIndex = -1;
}
function chooseOmnibox(idx) {
  const item = omniItems[idx];
  if (!item) return;
  $('urlInput').value = item.url;
  hideOmnibox();
  if (activeTabId) navigateTab(activeTabId, item.url);
}

/* ---------- Command palette ---------- */
function getBaseCommands() {
  return [
    { id: 'new-tab', label: 'New Tab', hint: 'Open a fresh tab', run: () => createTab() },
    { id: 'close-tab', label: 'Close Tab', hint: 'Close the active tab', run: () => { if (activeTabId) closeTab(activeTabId); } },
    { id: 'toggle-pin-tab', label: 'Pin / Unpin Tab', hint: 'Keep the active tab at the start of the strip', run: () => { if (activeTabId) togglePinTab(activeTabId); } },
    { id: 'toggle-sandbox', label: 'Toggle Sandbox', hint: 'Show or hide the sandbox panel', run: () => $('devPanel')?.classList.toggle('open') },
    { id: 'run-code', label: 'Run Code', hint: 'Execute the current sandbox script', run: () => runSandboxCode() },
    { id: 'build-exe', label: 'Build EXE', hint: 'Build a Windows executable (C++, Rust, Go)', run: () => buildSandboxExe() },
    { id: 'clear-console', label: 'Clear Console', hint: 'Clear sandbox output', run: () => { if ($('consoleOutput')) $('consoleOutput').textContent = ''; } },
    { id: 'open-downloads', label: 'Open Downloads', hint: 'View saved files and download history', run: () => openDownloads() },
    { id: 'reset-shield', label: 'Reset Shield Counter', hint: 'Clear the blocked request counter', run: () => { ipcRenderer.invoke('shield-reset-stats').then(s => setShieldCount(s.blocked)); } },
    { id: 'open-settings', label: 'Open Settings', hint: 'Open appearance and browser settings', run: () => openSettingsModal('appearance') },
    { id: 'open-interface-settings', label: 'Open Interface & Layout', hint: 'Tune scale, density, glass, borders, fonts and CSS', run: () => openSettingsModal('interface') },
    { id: 'open-general-settings', label: 'Open General', hint: 'Startup options, guide and JSON backup', run: () => openSettingsModal('general') },
    { id: 'start-guide', label: 'Start Guided Tour', hint: 'Replay the animated feature walkthrough', run: () => startOnboarding(true) },
    { id: 'export-config', label: 'Export Configuration', hint: 'Copy full settings and keybindings as JSON', run: () => { openSettingsModal('general'); exportConfig(); } },
    { id: 'reset-layout', label: 'Reset Layout', hint: 'Restore default interface sizes and visibility', run: resetLayout },
    { id: 'toggle-per-tab-theme', label: 'Toggle Per-Tab Theme', hint: 'Use a unique theme for each tab', run: () => { settings.perTabTheme = !settings.perTabTheme; saveSettings(); applyGlobalSettings(); } },
    { id: 'toggle-animations', label: 'Toggle Animations', hint: 'Enable or disable zero-latency mode', run: () => { settings.noAnim = !settings.noAnim; saveSettings(); applyGlobalSettings(); } },
    { id: 'freeze-background-tabs', label: 'Freeze Background Tabs', hint: 'Sleep inactive tabs to save memory', run: () => { tabs.forEach(t => { if (t.id !== activeTabId) sleepTab(t, true); }); } },
    { id: 'clear-history', label: 'Clear History', hint: 'Remove browsing history entries', run: () => { historyList = []; localStorage.setItem('ds_history', '[]'); renderLists(); } },
  ];
}

function getCommandItems(query) {
  const q = (query || '').trim().toLowerCase();
  const commands = getBaseCommands();
  const items = [];
  const push = (item) => items.push(item);

  if (q) {
    const scored = commands.map(cmd => {
      const hay = (cmd.label + ' ' + cmd.hint).toLowerCase();
      const idx = hay.indexOf(q);
      return { cmd, score: idx === -1 ? 999 : idx };
    }).filter(x => x.score !== 999).sort((a,b) => a.score - b.score);
    scored.forEach(x => push({ type: 'command', label: x.cmd.label, hint: x.cmd.hint, run: x.cmd.run }));

    tabs.forEach(t => {
      const title = (t.tabBtn.querySelector('.tab-title')?.textContent || 'Tab').trim();
      const url = t.savedUrl || '';
      const hay = (title + ' ' + url).toLowerCase();
      if (hay.includes(q)) push({ type: 'tab', label: title || 'Tab', hint: url || 'Open tab', run: () => switchTab(t.id) });
    });

    // Navigation suggestion
    const looksLikeUrl = q.includes('.') || q.startsWith('localhost') || q.startsWith('http://') || q.startsWith('https://');
    const navLabel = looksLikeUrl ? ('Go to "' + query.trim() + '"') : ('Search for "' + query.trim() + '"');
    const navItem = { type: 'nav', label: navLabel, hint: 'Open in active tab', run: () => { if (activeTabId) navigateTab(activeTabId, query.trim()); } };
    if (looksLikeUrl) {
      // Put URL navigation first when the query looks like a destination.
      items.unshift(navItem);
    } else {
      push(navItem);
    }
  } else {
    commands.forEach(cmd => push({ type: 'command', label: cmd.label, hint: cmd.hint, run: cmd.run }));
  }

  // de-dup by label+type
  const seen = new Set();
  return items.filter(it => {
    const k = it.type + '|' + it.label + '|' + (it.hint || '');
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  }).slice(0, 10);
}

function renderCommandPalette() {
  const list = $('commandResults');
  if (!list) return;
  const q = $('commandInput') ? $('commandInput').value : '';
  commandItems = getCommandItems(q);
  commandIndex = Math.min(commandIndex, Math.max(0, commandItems.length - 1));
  if (!commandItems.length) {
    list.innerHTML = '<div class="command-empty">No matching commands.</div>';
    return;
  }
  list.innerHTML = commandItems.map((item, i) => {
    const active = i === commandIndex ? ' active' : '';
    return '<button type="button" class="command-item' + active + '" role="option" data-cmd-index="' + i + '" aria-selected="' + (i === commandIndex ? 'true' : 'false') + '">'
      + '<span class="command-item-label">' + escapeHtml(item.label) + '</span>'
      + '<span class="command-item-hint">' + escapeHtml(item.hint || '') + '</span>'
      + '</button>';
  }).join('');
  list.querySelectorAll('.command-item').forEach(btn => {
    btn.addEventListener('mousedown', (e) => { e.preventDefault(); runCommandIndex(Number(btn.dataset.cmdIndex)); });
    btn.addEventListener('mouseenter', () => { commandIndex = Number(btn.dataset.cmdIndex); updateCommandActive(); });
  });
}
function updateCommandActive() {
  const list = $('commandResults');
  if (!list) return;
  list.querySelectorAll('.command-item').forEach((el, i) => {
    const active = i === commandIndex;
    el.classList.toggle('active', active);
    el.setAttribute('aria-selected', active ? 'true' : 'false');
    if (active) el.scrollIntoView({ block: 'nearest' });
  });
}
function openCommandPalette() {
  const modal = $('commandPalette');
  if (!modal) return;
  modal.classList.remove('hidden');
  commandIndex = 0;
  if ($('commandInput')) { $('commandInput').value = ''; $('commandInput').focus(); }
  renderCommandPalette();
}
function closeCommandPalette() {
  $('commandPalette')?.classList.add('hidden');
}
function runCommandIndex(idx) {
  const item = commandItems[idx];
  if (!item) return;
  closeCommandPalette();
  try { item.run(); } catch (e) { console.error(e); }
}

/* ---------- Keyboard shortcuts (Chrome-style defaults, editable) ---------- */
function saveShortcuts() {
  try { localStorage.setItem('ds_shortcuts', JSON.stringify(shortcuts)); } catch (e) {}
}
function keyPart(e) {
  const k = e.key;
  if (k === ' ') return 'Space';
  if (k === 'Escape' || k === 'Esc') return 'Esc';
  if (k === 'ArrowLeft') return 'Left';
  if (k === 'ArrowRight') return 'Right';
  if (k === 'ArrowUp') return 'Up';
  if (k === 'ArrowDown') return 'Down';
  if (/^[a-z]$/i.test(k)) return k.toUpperCase();
  if (/^F\d{1,2}$/i.test(k)) return k.toUpperCase();
  return k;
}
function eventCombo(e) {
  if (['Control', 'Shift', 'Alt', 'Meta'].includes(e.key)) return '';
  const parts = [];
  if (e.ctrlKey) parts.push('Ctrl');
  if (e.altKey) parts.push('Alt');
  if (e.shiftKey) parts.push('Shift');
  if (e.metaKey) parts.push('Meta');
  parts.push(keyPart(e));
  return parts.join('+');
}
function matchShortcut(e, combo) {
  return !!combo && eventCombo(e) === combo;
}
function renderShortcuts() {
  const list = $('shortcutList');
  if (!list) return;
  list.innerHTML = Object.keys(DEFAULT_SHORTCUTS).map((key) => {
    const combo = shortcuts[key] !== undefined ? shortcuts[key] : DEFAULT_SHORTCUTS[key];
    return '<div class="shortcut-row"><span>' + escapeHtml(SHORTCUT_LABELS[key] || key) + '</span>'
      + '<button class="key-cap" type="button" data-shortcut="' + key + '">' + escapeHtml(combo || 'Unassigned') + '</button></div>';
  }).join('');
  list.querySelectorAll('.key-cap').forEach(btn => {
    btn.onclick = () => {
      if (capturingShortcut && capturingShortcut !== btn) capturingShortcut.classList.remove('capturing');
      capturingShortcut = btn;
      btn.classList.add('capturing');
      btn.textContent = 'Press keys...';
    };
  });
}
on('resetShortcutsBtn', 'click', () => {
  shortcuts = { ...DEFAULT_SHORTCUTS };
  saveShortcuts();
  capturingShortcut = null;
  renderShortcuts();
});

/* ---------- Find in page ---------- */
function openFindBar() {
  const bar = $('findBar');
  if (!bar) return;
  bar.classList.remove('hidden');
  const input = $('findInput');
  if (input) { input.focus(); input.select(); }
}
function closeFindBar() {
  $('findBar')?.classList.add('hidden');
  const t = getActiveTab();
  if (t) { try { t.wv.stopFindInPage('clearSelection'); } catch (e) {} }
  if ($('findCount')) $('findCount').textContent = '';
}
function runFind(forward = true) {
  const t = getActiveTab();
  const q = $('findInput')?.value || '';
  if (!t || !q) {
    if ($('findCount')) $('findCount').textContent = '';
    return;
  }
  try { t.wv.findInPage(q, { forward, matchCase: false }); } catch (e) {}
}
on('findInput', 'input', () => runFind(true));
on('findInput', 'keydown', (e) => {
  if (e.key === 'Enter') { e.preventDefault(); runFind(!e.shiftKey); }
});
on('findPrevBtn', 'click', () => runFind(false));
on('findNextBtn', 'click', () => runFind(true));
on('closeFindBtn', 'click', closeFindBar);

/* ---------- Storage paths ---------- */
async function renderStoragePaths() {
  const ids = ['profileRootPath', 'profileDownloadsPath', 'profileCachePath'];
  try {
    const paths = await ipcRenderer.invoke('profile-paths') || {};
    const map = { profileRootPath: paths.Root, profileDownloadsPath: paths.Downloads, profileCachePath: paths.Cache };
    ids.forEach((id) => { const el = $(id); if (el) el.textContent = map[id] || 'Unavailable'; });
  } catch (e) {
    ids.forEach((id) => { const el = $(id); if (el) el.textContent = 'Unavailable'; });
  }
}
on('openProfileFolderBtn', 'click', () => ipcRenderer.send('open-profile-folder', 'Root'));
on('openProfileDownloadsBtn', 'click', () => ipcRenderer.send('open-profile-folder', 'Downloads'));
on('openProfileCacheBtn', 'click', () => ipcRenderer.send('open-profile-folder', 'Cache'));

/* ---------- First-run guided tour ---------- */
const TOUR_ART = {
  welcome: `<svg viewBox="0 0 220 220" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round">
    <g class="oi"><rect x="18" y="34" width="184" height="126" rx="14" opacity="0.3"/><path d="M18 58h184"/><circle cx="32" cy="46" r="3"/><circle cx="44" cy="46" r="3"/><circle cx="56" cy="46" r="3"/></g>
    <g class="oi"><path d="M58 94l18 18-18 18"/><path d="M96 130h32"/><path d="M58 130h28"/><path d="M151 94l18 18-18 18"/></g>
    <g class="oi"><path d="M72 184h76"/><path d="M110 162v22"/><circle cx="110" cy="104" r="46" opacity="0.12"/></g>
  </svg>`,
  tabs: `<svg viewBox="0 0 220 220" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round">
    <g class="oi"><rect x="16" y="56" width="60" height="30" rx="7" opacity="0.32"/><rect x="80" y="52" width="76" height="34" rx="8"/><rect x="160" y="56" width="44" height="30" rx="7" opacity="0.32"/></g>
    <g class="oi"><path d="M94 69h48"/><circle cx="88" cy="69" r="3"/><path d="M169 69h18"/><circle cx="29" cy="71" r="3"/></g>
    <g class="oi"><rect x="46" y="118" width="128" height="66" rx="10" opacity="0.42"/><path d="M66 142h38"/><path d="M66 158h88"/><path d="M66 174h60"/></g>
  </svg>`,
  omnibox: `<svg viewBox="0 0 220 220" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round">
    <g class="oi"><path d="M24 58l26 26-26 26"/><path d="M52 84h54"/></g>
    <g class="oi"><rect x="96" y="64" width="104" height="40" rx="12"/><circle cx="114" cy="84" r="4"/><path d="M128 84h58"/></g>
    <g class="oi"><rect x="96" y="116" width="104" height="72" rx="10" opacity="0.42"/><path d="M112 136h72"/><path d="M112 154h56"/><path d="M112 172h64"/></g>
  </svg>`,
  sandbox: `<svg viewBox="0 0 220 220" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round">
    <g class="oi"><rect x="24" y="40" width="172" height="140" rx="12"/><path d="M24 64h172"/><circle cx="40" cy="52" r="3"/><circle cx="52" cy="52" r="3"/><circle cx="64" cy="52" r="3"/></g>
    <g class="oi"><path d="M46 88l16 14-16 14"/><path d="M72 116h38"/><path d="M46 142h64"/><path d="M124 88h48"/><path d="M124 106h36"/></g>
    <g class="oi"><rect x="40" y="162" width="68" height="6" rx="3"/><rect x="116" y="162" width="28" height="6" rx="3" opacity="0.5"/><circle cx="170" cy="165" r="5"/></g>
  </svg>`,
  command: `<svg viewBox="0 0 220 220" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round">
    <g class="oi"><circle cx="70" cy="64" r="12"/><circle cx="150" cy="64" r="12"/><circle cx="70" cy="144" r="12"/><circle cx="150" cy="144" r="12"/></g>
    <g class="oi"><rect x="82" y="76" width="56" height="56" rx="6"/><path d="M70 76v56"/><path d="M150 76v56"/><path d="M82 64h56"/><path d="M82 144h56"/></g>
    <g class="oi"><path d="M40 186h140"/><path d="M92 180l-12 6 12 6"/><path d="M128 180l12 6-12 6"/></g>
  </svg>`,
  shield: `<svg viewBox="0 0 220 220" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round">
    <g class="oi"><path d="M110 32l62 22v52c0 40-26 68-62 82-36-14-62-42-62-82V54z"/></g>
    <g class="oi"><path d="M80 110l22 22 42-46"/><path d="M78 178h64"/></g>
    <g class="oi"><path d="M28 40h18"/><path d="M28 54h12"/><path d="M192 40h-18"/><path d="M192 54h-12"/></g>
  </svg>`,
  settings: `<svg viewBox="0 0 220 220" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round">
    <g class="oi"><circle cx="110" cy="110" r="30"/><circle cx="110" cy="110" r="10"/><path d="M110 26v24"/><path d="M110 170v24"/><path d="M26 110h24"/><path d="M170 110h24"/></g>
    <g class="oi"><path d="M52 52l18 18"/><path d="M168 52l-18 18"/><path d="M52 168l18-18"/><path d="M168 168l-18-18"/></g>
    <g class="oi"><rect x="24" y="24" width="172" height="172" rx="22" opacity="0.18"/></g>
  </svg>`,
  shortcuts: `<svg viewBox="0 0 220 220" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round">
    <g class="oi"><rect x="26" y="66" width="52" height="40" rx="7"/><path d="M39 86h26"/><rect x="88" y="66" width="52" height="40" rx="7"/><path d="M101 86h26"/><rect x="150" y="66" width="44" height="40" rx="7"/><path d="M162 86h20"/></g>
    <g class="oi"><rect x="58" y="124" width="104" height="34" rx="7"/><path d="M74 141h72"/></g>
    <g class="oi"><path d="M40 184h140"/><circle cx="62" cy="184" r="4"/><circle cx="158" cy="184" r="4"/></g>
  </svg>`,
  done: `<svg viewBox="0 0 220 220" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round">
    <g class="oi"><circle cx="110" cy="104" r="58"/><circle cx="110" cy="104" r="44" opacity="0.3"/></g>
    <g class="oi"><path d="M78 104l22 22 46-52"/></g>
    <g class="oi"><path d="M50 188h120"/><path d="M82 182v12"/><path d="M110 178v16"/><path d="M138 182v12"/></g>
  </svg>`
};

const TOUR_STEPS = [
  {
    title: 'Welcome to DevSpace',
    text: 'A quiet developer browser with a built-in code sandbox. This guided tour shows every major control and where to reshape it.',
    tip: '<b>Guide:</b> Use Next, Back, the dots, or arrow keys. Press Esc to leave at any time.',
    art: 'welcome', focus: null
  },
  {
    title: 'Tabs that stay tidy',
    text: 'Open a tab with Ctrl+T, close it from the tab, or with the middle mouse button. Pin important tabs: they shrink and always stay at the front.',
    tip: '<b>Try it:</b> Double-click a tab to pin or unpin it. Scroll the tab strip with the mouse wheel.',
    art: 'tabs', focus: 'tabsContainer'
  },
  {
    title: 'One bar for everything',
    text: 'Type a URL, a local dev address, or a search term. Suggestions come from bookmarks and history. Bookmark the current page with the star button.',
    tip: '<b>Shortcuts:</b> Ctrl+L focuses the address bar, Ctrl+K opens the command palette.',
    art: 'omnibox', focus: 'urlWrapper'
  },
  {
    title: 'Sandbox: run, build, repeat',
    text: 'Nine languages, starter templates, stdin input, autosave, line numbers, wrap, HTML preview, build, and one-click output copy or save.',
    tip: '<b>Shortcuts:</b> Ctrl+Enter runs code, Ctrl+S saves it. Resize the panel by dragging its left edge.',
    art: 'sandbox', focus: 'devToggleBtn'
  },
  {
    title: 'Command palette',
    text: 'Press Ctrl+K or use this button to run any action, switch tabs, navigate, freeze background tabs, reset the shield, or replay this guide.',
    tip: '<b>Navigate:</b> Up and Down select, Enter runs, Esc closes. Typing a URL opens it directly.',
    art: 'command', focus: 'commandBtn'
  },
  {
    title: 'Downloads and privacy',
    text: 'Downloads land in a dedicated DevSpace profile folder and are tracked here. Shield blocks ads, trackers, and miners, with HTTPS-only and DNT options.',
    tip: '<b>Status:</b> The lower bar shows the live blocked counter, zoom level, clock, Guide, and Settings.',
    art: 'shield', focus: 'downloadsBtn'
  },
  {
    title: 'Settings: customize everything',
    text: 'Appearance controls themes, accent, wallpaper, clock, and per-tab looks. Interface & Layout tunes scale, heights, widths, blur, borders, opacity, motion, typography, and visibility.',
    tip: '<b>Advanced:</b> General holds startup options and JSON export/import. Interface CSS can restyle any DevSpace element live.',
    art: 'settings', focus: 'settingsBtn'
  },
  {
    title: 'Every detail is yours',
    text: 'Rebind every hotkey Chrome-style, manage bookmarks, history, scratchpad, and storage paths, freeze tabs, disable animations, or reset the full configuration.',
    tip: '<b>Stay in control:</b> Uncheck "Don’t show again" to keep this guide enabled, or replay it from the status bar.',
    art: 'shortcuts', focus: 'statusBar'
  },
  {
    title: 'Ready. Make it yours.',
    text: 'Drag the sandbox edge, resize the window, open Settings, and change anything. Nothing is locked: colors stay monochrome, but every surface is adjustable.',
    tip: '<b>Finish:</b> The guide is disabled only if you check the box below. You can always start it again from General or the status bar.',
    art: 'done', focus: null
  }
];

let tourIndex = 0;
let tourOpen = false;

function positionSpotlight(targetId) {
  const spot = $('onboardSpotlight');
  if (!spot) return;
  const el = targetId ? $(targetId) : null;
  if (!el || !el.getClientRects().length) {
    spot.classList.remove('active');
    return;
  }
  const rect = el.getBoundingClientRect();
  const pad = 6;
  const left = Math.max(4, rect.left - pad);
  const top = Math.max(4, rect.top - pad);
  spot.style.left = left + 'px';
  spot.style.top = top + 'px';
  spot.style.width = Math.min(window.innerWidth - left - 4, rect.width + pad * 2) + 'px';
  spot.style.height = Math.min(window.innerHeight - top - 4, rect.height + pad * 2) + 'px';
  spot.classList.add('active');
}
function handleTourResize() {
  if (tourOpen) positionSpotlight(TOUR_STEPS[tourIndex]?.focus || null);
}
function renderOnboardStep() {
  const step = TOUR_STEPS[tourIndex];
  if (!step) return;
  setText('onboardKicker', String(tourIndex + 1).padStart(2, '0') + ' / ' + String(TOUR_STEPS.length).padStart(2, '0'));
  setText('onboardTitle', step.title);
  setText('onboardText', step.text);
  const tip = $('onboardTip');
  if (tip) tip.innerHTML = step.tip;
  const visual = $('onboardVisual');
  if (visual) visual.innerHTML = TOUR_ART[step.art] || '';
  const fill = $('onboardProgressFill');
  if (fill) fill.style.width = (((tourIndex + 1) / TOUR_STEPS.length) * 100).toFixed(1) + '%';
  const back = $('onboardBackBtn');
  if (back) back.disabled = tourIndex === 0;
  const next = $('onboardNextBtn');
  if (next) next.textContent = tourIndex === TOUR_STEPS.length - 1 ? 'Finish' : 'Next';
  const dots = $('onboardDots');
  if (dots) {
    dots.innerHTML = TOUR_STEPS.map((_, i) => '<span class="onboard-dot' + (i === tourIndex ? ' active' : '') + '" data-tour-step="' + i + '"></span>').join('');
    dots.querySelectorAll('.onboard-dot').forEach(dot => {
      dot.onclick = () => { tourIndex = Number(dot.dataset.tourStep); renderOnboardStep(); };
    });
  }
  const card = document.querySelector('.onboard-card');
  if (card) {
    card.classList.remove('step-enter');
    void card.offsetWidth;
    card.classList.add('step-enter');
  }
  positionSpotlight(step.focus);
  next?.focus({ preventScroll: true });
}
function startOnboarding(force = false) {
  if (!force && (!settings.showGuide || localStorage.getItem('ds_onboard_seen') === '1')) return;
  ['settingsModal', 'downloadsModal', 'commandPalette', 'tileModal'].forEach(id => $(id)?.classList.add('hidden'));
  closeFindBar();
  hideOmnibox();
  tourIndex = 0;
  tourOpen = true;
  const overlay = $('onboarding');
  overlay?.classList.remove('hidden');
  overlay?.setAttribute('aria-hidden', 'false');
  setControl('onboardDisable', !settings.showGuide);
  renderOnboardStep();
  window.addEventListener('resize', handleTourResize);
}
function finishOnboarding() {
  if (!tourOpen) return;
  tourOpen = false;
  try { localStorage.setItem('ds_onboard_seen', '1'); } catch (e) {}
  $('onboarding')?.classList.add('hidden');
  $('onboarding')?.setAttribute('aria-hidden', 'true');
  $('onboardSpotlight')?.classList.remove('active');
  window.removeEventListener('resize', handleTourResize);
}
function advanceOnboarding() {
  if (tourIndex < TOUR_STEPS.length - 1) {
    tourIndex++;
    renderOnboardStep();
  } else {
    finishOnboarding();
  }
}
function backOnboarding() {
  if (tourIndex > 0) {
    tourIndex--;
    renderOnboardStep();
  }
}
function handleOnboardKey(e) {
  if (!tourOpen) return false;
  const target = e.target;
  if (e.key === 'Tab') {
    e.preventDefault();
    const ids = ['onboardCloseBtn', 'onboardDisable', 'onboardBackBtn', 'onboardNextBtn'];
    const items = ids.map(id => $(id)).filter(Boolean);
    const idx = items.indexOf(document.activeElement);
    const step = e.shiftKey ? -1 : 1;
    (items[(idx + step + items.length) % items.length] || items[0])?.focus({ preventScroll: true });
    return true;
  }
  if (target && target.type === 'checkbox' && (e.key === ' ' || e.key === 'Enter')) return true;
  if (e.key === 'Escape') {
    e.preventDefault();
    e.stopPropagation?.();
    finishOnboarding();
    return true;
  }
  if (e.key === 'ArrowRight' || e.key === 'Enter' || e.key === ' ') {
    e.preventDefault();
    e.stopPropagation?.();
    advanceOnboarding();
    return true;
  }
  if (e.key === 'ArrowLeft') {
    e.preventDefault();
    e.stopPropagation?.();
    backOnboarding();
    return true;
  }
  e.preventDefault();
  e.stopPropagation?.();
  return true;
}
function handleOnboardDisable() {
  const box = $('onboardDisable');
  if (!box) return;
  settings.showGuide = !box.checked;
  saveSettings();
  setControl('showGuideToggle', settings.showGuide);
  if (settings.showGuide) {
    try { localStorage.removeItem('ds_onboard_seen'); } catch (e) {}
  } else {
    try { localStorage.setItem('ds_onboard_seen', '1'); } catch (e) {}
  }
}
on('onboardNextBtn', 'click', () => advanceOnboarding());
on('onboardBackBtn', 'click', () => backOnboarding());
on('onboardCloseBtn', 'click', () => finishOnboarding());
on('onboardDisable', 'change', handleOnboardDisable);

/* ---------- Full configuration backup ---------- */
function exportConfig() {
  const data = {
    version: 1,
    exportedAt: new Date().toISOString(),
    settings,
    shortcuts,
    tiles,
    bookmarks,
    history: historyList,
    downloads: downloadHistory,
    notes: localStorage.getItem('ds_notes') || ''
  };
  setControl('settingsJsonArea', JSON.stringify(data, null, 2));
  return data;
}
function importConfig() {
  const area = $('settingsJsonArea');
  try {
    const data = JSON.parse(area?.value || '');
    if (!data || typeof data !== 'object') throw new Error('Invalid configuration');
    if (data.settings && typeof data.settings === 'object') {
      settings = { ...defaultSettings, ...data.settings };
      normalizeSettings();
    }
    if (data.shortcuts && typeof data.shortcuts === 'object') {
      shortcuts = { ...DEFAULT_SHORTCUTS, ...data.shortcuts };
      saveShortcuts();
    }
    if (Array.isArray(data.tiles)) { tiles = data.tiles; localStorage.setItem('ds_tiles', JSON.stringify(tiles)); }
    if (Array.isArray(data.bookmarks)) { bookmarks = data.bookmarks; localStorage.setItem('ds_bookmarks', JSON.stringify(bookmarks)); }
    if (Array.isArray(data.history)) { historyList = data.history; localStorage.setItem('ds_history', JSON.stringify(historyList)); }
    if (Array.isArray(data.downloads)) { downloadHistory = data.downloads; localStorage.setItem('ds_downloads', JSON.stringify(downloadHistory)); }
    if (typeof data.notes === 'string') localStorage.setItem('ds_notes', data.notes);
    saveSettings();
    saveShortcuts();
    applyGlobalSettings();
    renderShortcuts();
    renderLists();
    renderDownloads();
    renderGrids();
    ipcRenderer.send('startup-prefs', { startMaximized: settings.startMaximized, restoreSession: settings.restoreSession });
    if (area) area.value = 'Configuration imported.';
  } catch (e) {
    if (area) area.value = 'Import failed: ' + (e && e.message ? e.message : String(e));
  }
}
function resetEverything() {
  if (!window.confirm('Reset all DevSpace settings, shortcuts, and local lists?')) return;
  ['ds_settings', 'ds_shortcuts', 'ds_tiles', 'ds_bookmarks', 'ds_history', 'ds_downloads', 'ds_notes', 'ds_session', 'ds_onboard_seen']
    .forEach(k => localStorage.removeItem(k));
  settings = { ...defaultSettings };
  shortcuts = { ...DEFAULT_SHORTCUTS };
  tiles = defaultTiles.map(t => ({ ...t }));
  bookmarks = defaultTiles.map(t => ({ title: t.name, url: t.url }));
  historyList = [];
  downloadHistory = [];
  localStorage.setItem('ds_tiles', JSON.stringify(tiles));
  localStorage.setItem('ds_bookmarks', JSON.stringify(bookmarks));
  localStorage.setItem('ds_history', '[]');
  localStorage.setItem('ds_downloads', '[]');
  saveSettings();
  saveShortcuts();
  applyGlobalSettings();
  renderShortcuts();
  renderLists();
  renderDownloads();
  renderGrids();
  ipcRenderer.send('startup-prefs', { startMaximized: settings.startMaximized, restoreSession: settings.restoreSession });
  startOnboarding(true);
}
function resetLayout() {
  const keys = ['uiScale', 'titlebarHeight', 'navbarHeight', 'tabWidth', 'sandboxWidth', 'blur',
    'borderStrength', 'surfaceOpacity', 'animSpeed', 'editorFont', 'lineHeight', 'outputFont',
    'showBadge', 'showStatusBar', 'showFavicons', 'uiCss'];
  keys.forEach(k => { settings[k] = defaultSettings[k]; });
  saveSettings();
  applyGlobalSettings();
}

function bindRange(id, key) {
  const el = $(id);
  if (!el) return;
  el.addEventListener('input', () => {
    settings[key] = Number(el.value);
    saveSettings();
    applyGlobalSettings();
  });
}
function bindToggle(id, key, after) {
  const el = $(id);
  if (!el) return;
  el.addEventListener('change', () => {
    settings[key] = el.checked;
    saveSettings();
    applyGlobalSettings();
    if (after) after(el.checked);
  });
}

bindRange('uiScaleRange', 'uiScale');
bindRange('titlebarHeightRange', 'titlebarHeight');
bindRange('navbarHeightRange', 'navbarHeight');
bindRange('tabWidthRange', 'tabWidth');
bindRange('sandboxWidthRange', 'sandboxWidth');
bindRange('blurRange', 'blur');
bindRange('borderRange', 'borderStrength');
bindRange('opacityRange', 'surfaceOpacity');
bindRange('animSpeedRange', 'animSpeed');
bindRange('lineHeightRange', 'lineHeight');
bindRange('outputFontRange', 'outputFont');
on('editorFontSelect', 'change', (e) => { settings.editorFont = e.target.value; saveSettings(); applyGlobalSettings(); });
bindToggle('showBadgeToggle', 'showBadge');
bindToggle('showStatusBarToggle', 'showStatusBar');
bindToggle('showFaviconsToggle', 'showFavicons');
bindToggle('showGuideToggle', 'showGuide', (checked) => {
  if (checked) { try { localStorage.removeItem('ds_onboard_seen'); } catch (e) {} }
  else { try { localStorage.setItem('ds_onboard_seen', '1'); } catch (e) {} }
});
bindToggle('startMaximizedToggle', 'startMaximized', () => {
  ipcRenderer.send('startup-prefs', { startMaximized: settings.startMaximized, restoreSession: settings.restoreSession });
});
bindToggle('restoreSessionToggle', 'restoreSession');
on('showTilesToggle', 'change', (e) => { settings.showShortcuts = e.target.checked; saveSettings(); applyGlobalSettings(); });
on('uiCssInput', 'input', (e) => { settings.uiCss = e.target.value; saveSettings(); injectUiCss(); });
on('resetUiCssBtn', 'click', () => { settings.uiCss = ''; setControl('uiCssInput', ''); saveSettings(); injectUiCss(); });
on('resetLayoutBtn', 'click', resetLayout);
on('replayGuideBtn', 'click', () => startOnboarding(true));
on('exportSettingsBtn', 'click', exportConfig);
on('importSettingsBtn', 'click', importConfig);
on('resetAllBtn', 'click', resetEverything);

/* ---------- Shortcut actions ---------- */
function goHomeTab() {
  const t = getActiveTab();
  if (!t) return;
  try { t.wv.stop(); } catch (e) {}
  t.wv.setAttribute('src', 'about:blank');
  t.homePage.classList.remove('hidden');
  t.savedUrl = '';
  if (activeTabId === t.id) $('urlInput').value = '';
}
function changeZoom(delta) {
  const t = getActiveTab();
  if (!t) return;
  let z = Number(t.zoom) || 0;
  try { z = t.wv.getZoomLevel(); } catch (e) {}
  z = Math.max(-5, Math.min(5, z + delta));
  try { t.wv.setZoomLevel(z); } catch (e) {}
  t.zoom = z;
  updateStatusBar();
}
const SHORTCUT_ACTIONS = {
  newTab: () => createTab(),
  closeTab: () => { if (activeTabId) closeTab(activeTabId); },
  focusUrl: () => { $('urlInput')?.focus(); $('urlInput')?.select(); },
  back: () => { const t = getActiveTab(); if (t && !t.homePage.classList.contains('hidden')) { try { t.wv.goBack(); } catch (e) {} } },
  forward: () => { const t = getActiveTab(); if (t && !t.homePage.classList.contains('hidden')) { try { t.wv.goForward(); } catch (e) {} } },
  reload: () => { const t = getActiveTab(); if (t && !t.homePage.classList.contains('hidden')) { try { t.wv.reload(); } catch (e) {} } },
  hardReload: () => { const t = getActiveTab(); if (t && !t.homePage.classList.contains('hidden')) { try { t.wv.reloadIgnoringCache(); } catch (e) {} } },
  home: goHomeTab,
  find: openFindBar,
  downloads: openDownloads,
  settings: () => openSettingsModal('appearance'),
  commandPalette: () => { const p = $('commandPalette'); if (p && !p.classList.contains('hidden')) closeCommandPalette(); else openCommandPalette(); },
  sandbox: () => $('devPanel')?.classList.toggle('open'),
  runCode: () => runSandboxCode(),
  saveCode: () => $('saveCodeBtn')?.click(),
  devTools: () => { const t = getActiveTab(); if (t && !t.homePage.classList.contains('hidden')) { try { t.wv.openDevTools(); } catch (e) {} } },
  fullscreen: () => ipcRenderer.send('win-fullscreen'),
  print: () => { const t = getActiveTab(); if (t && !t.homePage.classList.contains('hidden')) { try { t.wv.print(); } catch (e) {} } },
  zoomIn: () => changeZoom(1),
  zoomOut: () => changeZoom(-1),
  resetZoom: () => { const t = getActiveTab(); if (!t) return; try { t.wv.setZoomLevel(0); } catch (e) {} t.zoom = 0; updateStatusBar(); }
};

window.addEventListener('keydown', (e) => {
  if (handleOnboardKey(e)) return;
  if (captureShortcutKey(e)) return;
  dispatchShortcut(e);
});
function captureShortcutKey(e) {
  if (!capturingShortcut) return false;
  e.preventDefault();
  e.stopPropagation();
  const btn = capturingShortcut;
  capturingShortcut = null;
  btn.classList.remove('capturing');
  if (e.key === 'Escape') { renderShortcuts(); return true; }
  if (e.key === 'Backspace') {
    shortcuts[btn.dataset.shortcut] = '';
    saveShortcuts();
    renderShortcuts();
    return true;
  }
  const combo = eventCombo(e);
  if (combo) { shortcuts[btn.dataset.shortcut] = combo; saveShortcuts(); }
  renderShortcuts();
  return true;
}
ipcRenderer.on('renderer-key', (_, payload) => {
  if (!payload) return;
  const synthetic = {
    key: payload.key,
    ctrlKey: !!payload.ctrlKey,
    altKey: !!payload.altKey,
    shiftKey: !!payload.shiftKey,
    metaKey: !!payload.metaKey,
    target: null,
    preventDefault() {},
    stopPropagation() {}
  };
  if (handleOnboardKey(synthetic)) return;
  dispatchShortcut(synthetic);
});
async function dispatchShortcut(e) {
  const paletteOpen = $('commandPalette') && !$('commandPalette').classList.contains('hidden');
  const findOpen = $('findBar') && !$('findBar').classList.contains('hidden');
  const currentCombo = eventCombo(e);

  /* Command palette toggles from anywhere, even while it is open. */
  if (currentCombo && currentCombo === shortcuts.commandPalette) {
    e.preventDefault();
    if (paletteOpen) closeCommandPalette(); else openCommandPalette();
    return;
  }

  if (paletteOpen) {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (commandItems.length) { commandIndex = (commandIndex + 1) % commandItems.length; updateCommandActive(); }
      return;
    }
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (commandItems.length) { commandIndex = (commandIndex - 1 + commandItems.length) % commandItems.length; updateCommandActive(); }
      return;
    }
    if (e.key === 'Enter') {
      e.preventDefault();
      runCommandIndex(commandIndex);
      return;
    }
    if (e.key === 'Escape') {
      e.preventDefault();
      closeCommandPalette();
      return;
    }
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    return; /* character keys go to the command input; filtering uses its input event */
  }

  if (e.key === 'Escape') {
    if (findOpen) { e.preventDefault(); closeFindBar(); return; }
    hideOmnibox();
    $('settingsModal')?.classList.add('hidden');
    $('tileModal')?.classList.add('hidden');
    $('downloadsModal')?.classList.add('hidden');
    closeCommandPalette();
    return;
  }

  const tag = e.target?.tagName || '';
  const editable = /^(INPUT|TEXTAREA|SELECT)$/.test(tag) || !!e.target?.isContentEditable;
  for (const action of Object.keys(shortcuts)) {
    if (!matchShortcut(e, shortcuts[action])) continue;
    if (editable && !e.ctrlKey && !e.altKey && !e.metaKey) continue;
    const fn = SHORTCUT_ACTIONS[action];
    if (!fn) continue;
    e.preventDefault();
    try { await fn(); } catch (err) { console.error(err); }
    return;
  }
}

setInterval(() => {
  document.querySelectorAll('.hero-clock').forEach(el => el.textContent = getTime());
  document.querySelectorAll('.hero-sub').forEach(el => { if (!el.classList.contains('hidden')) el.textContent = getDate(); });
  const pClock = $('previewClock');
  const pDate = $('previewDate');
  if (pClock) pClock.textContent = getTime();
  if (pDate) pDate.textContent = getDate();
  setText('statusClock', getTime());

  if (settings.sleepTabs) {
    const now = Date.now();
    tabs.forEach(t => {
      if (t.id === activeTabId) return;
      if (t.tabBtn.classList.contains('sleeping')) return;
      if (t.homePage.classList.contains('hidden') && now - (t.lastActive || 0) > 90000) {
        sleepTab(t);
      }
    });
  }
}, 1000);
setInterval(saveSession, 5000);
window.addEventListener('beforeunload', saveSession);

applyGlobalSettings();
renderShortcuts();
renderStoragePaths();
ipcRenderer.send('startup-prefs', { startMaximized: settings.startMaximized, restoreSession: settings.restoreSession });
if (!restoreSessionTabs()) createTab();
setTimeout(() => startOnboarding(false), 900);
