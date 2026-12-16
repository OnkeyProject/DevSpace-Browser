const { ipcRenderer } = require('electron');

const $ = (id) => document.getElementById(id);
const on = (id, ev, fn) => { const el = $(id); if (el) el.addEventListener(ev, fn); };

const TOOLCHAIN_HINTS = { cpp: 'g++ required', python: 'python required', js: 'node required' };
const LANG_LABELS = { cpp: 'C++ (g++)', python: 'Python', js: 'JavaScript' };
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
  httpsOnly: false,
  dnt: true,
  ua: 'default',
  customCss: '',
  sleepTabs: true,
  noAnim: false
};

const BG_ACCENTS = { dots: '#e8e8e8', grid: '#cfcfcf', aurora: '#ffffff', mesh: '#b8b8b8', clean: '#9e9e9e' };
const THEME_ACCENTS = { 'theme-graphite': '#e8e8e8', 'theme-nord': '#cfcfcf', 'theme-amber': '#b8b8b8', 'theme-emerald': '#9e9e9e', 'theme-crimson': '#ffffff' };

let settings = { ...defaultSettings, ...getStore('ds_settings', {}) };
if (settings.clkStyle === 'date') { settings.clkStyle = 'clean'; settings.showDate = true; }
settings.accent = toMonochrome(settings.accent);
if (!BG_ACCENTS[settings.bgStyle]) settings.bgStyle = defaultSettings.bgStyle;
if (!['clean', 'accent'].includes(settings.clkStyle)) settings.clkStyle = 'clean';
if (!['dots', 'grid', 'aurora', 'mesh', 'clean'].includes(settings.bgStyle)) settings.bgStyle = 'dots';
settings.bgDim = Math.min(85, Math.max(20, Number(settings.bgDim) || 55));
settings.radius = Math.min(28, Math.max(0, Number(settings.radius) || 16));

function saveSettings() {
  localStorage.setItem('ds_settings', JSON.stringify(settings));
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
  const themeToApply = (settings.perTabTheme && activeTab) ? activeTab.theme : settings.theme;
  const accentToApply = toMonochrome((settings.perTabTheme && activeTab) ? activeTab.accent : settings.accent);

  document.body.className = [themeToApply, settings.noAnim ? 'no-anim' : ''].filter(Boolean).join(' ');
  document.documentElement.style.setProperty('--accent', accentToApply);
  document.documentElement.style.setProperty('--accent-bg', hexToRgba(accentToApply, 0.14));
  document.documentElement.style.setProperty('--win-radius', settings.radius + 'px');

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
  if ($('themeScopeLabel')) $('themeScopeLabel').textContent = settings.perTabTheme ? 'Active tab' : 'Global';

  if ($('blockAdsToggle')) $('blockAdsToggle').checked = settings.blockAds;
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

  ipcRenderer.send('update-shield', {
    blockAds: settings.blockAds,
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
  tabBtn.innerHTML = '<img class="tab-favicon" style="display:none"><span class="tab-title">New Tab</span><span class="tab-close" role="button" aria-label="Close tab" title="Close tab">' + xIcon() + '</span>';
  tabBtn.onclick = (e) => e.target.classList.contains('tab-close') ? closeTab(id) : switchTab(id);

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

  $('tabsContainer').appendChild(tabBtn);
  $('viewsContainer').appendChild(viewWrapper);

  tabs.push({ id, tabBtn, viewWrapper, wv, homePage, favImg, lastActive: Date.now(), savedUrl: '', theme: settings.theme, accent: settings.accent });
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
  if (q.startsWith('http://') || q.startsWith('https://')) target = q;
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

on('clearHistoryBtn', 'click', () => {
  historyList = new Array();
  localStorage.setItem('ds_history', '[]');
  renderLists();
});

function openSettingsModal(tabName = 'appearance') {
  renderLists();
  if ($('scratchpadArea')) $('scratchpadArea').value = localStorage.getItem('ds_notes') || '';
  $('settingsModal')?.classList.remove('hidden');
  document.querySelectorAll('.set-nav').forEach(b => b.classList.toggle('active', b.dataset.tab === tabName));
  document.querySelectorAll('.set-page').forEach(p => p.classList.toggle('active', p.id === 'page-' + tabName));
}

on('settingsBtn', 'click', () => openSettingsModal('appearance'));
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

const templates = { cpp: '#include \x3Ciostream\x3E\nint main() { std::cout \x3C\x3C "OK" \x3C\x3C std::endl; return 0; }', python: 'print("OK")', js: 'console.log("OK");' };
on('langSelect', 'change', (e) => {
  currentLang = e.target.value;
  $('codeEditor').value = templates[currentLang];
  $('buildExeBtn').style.display = currentLang === 'cpp' ? 'inline-block' : 'none';
  updateSandboxMeta();
  updateCursorStatus();
  setSandboxStatus('idle', 'Idle');
});
if ($('codeEditor')) {
  $('codeEditor').value = templates.cpp;
  ['keyup','click','input','select','mouseup'].forEach(ev => $('codeEditor').addEventListener(ev, updateCursorStatus));
  $('codeEditor').addEventListener('scroll', () => {}); // no-op but keeps editor responsive
}
updateSandboxMeta();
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
    const result = await ipcRenderer.invoke('run-code', { lang: currentLang, code: $('codeEditor').value });
    $('consoleOutput').textContent = result;
    const isErr = /(^|\n)(Error:|Build error:|Traceback|SyntaxError|ReferenceError|TypeError)/i.test(result || '');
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
  if (currentLang !== 'cpp') { $('consoleOutput').textContent = 'Build is available for C++ only.'; setSandboxStatus('error', 'Error'); return; }
  if ($('devPanel') && !$('devPanel').classList.contains('open')) $('devPanel').classList.add('open');
  setSandboxBusy(true);
  setSandboxStatus('running', 'Building');
  $('consoleOutput').textContent = 'Building executable...';
  try {
    const result = await ipcRenderer.invoke('build-exe', { code: $('codeEditor').value });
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
    { id: 'toggle-sandbox', label: 'Toggle Sandbox', hint: 'Show or hide the sandbox panel', run: () => $('devPanel')?.classList.toggle('open') },
    { id: 'run-code', label: 'Run Code', hint: 'Execute the current sandbox script', run: () => runSandboxCode() },
    { id: 'build-exe', label: 'Build EXE', hint: 'Build a Windows executable (C++)', run: () => buildSandboxExe() },
    { id: 'clear-console', label: 'Clear Console', hint: 'Clear sandbox output', run: () => { if ($('consoleOutput')) $('consoleOutput').textContent = ''; } },
    { id: 'open-settings', label: 'Open Settings', hint: 'Open appearance and browser settings', run: () => openSettingsModal('appearance') },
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

window.addEventListener('keydown', async (e) => {
  const key = e.key.toLowerCase();
  const paletteOpen = $('commandPalette') && !$('commandPalette').classList.contains('hidden');

  if (e.ctrlKey && key === 'k') {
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
    // allow typing in command input naturally
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    return; // let the input receive character keys; filtering is handled by input event
  }

  if (e.ctrlKey && key === 't') { e.preventDefault(); createTab(); }
  if (e.ctrlKey && key === 'w') { e.preventDefault(); if (activeTabId) closeTab(activeTabId); }
  if (e.ctrlKey && key === 'l') { e.preventDefault(); $('urlInput')?.focus(); $('urlInput')?.select(); }
  if (e.ctrlKey && key === 'r') {
    e.preventDefault();
    const t = getActiveTab();
    if (t && t.homePage.classList.contains('hidden')) t.wv.reload();
  }
  if (e.ctrlKey && (key === ',' || e.code === 'Comma')) {
    e.preventDefault();
    openSettingsModal('appearance');
  }
  if (e.ctrlKey && e.key === 'Enter') {
    if ($('devPanel')?.classList.contains('open')) {
      e.preventDefault();
      await runSandboxCode();
    }
  }
  if (e.key === 'Escape') {
    hideOmnibox();
    $('settingsModal')?.classList.add('hidden');
    $('tileModal')?.classList.add('hidden');
    closeCommandPalette();
  }
});

setInterval(() => {
  document.querySelectorAll('.hero-clock').forEach(el => el.textContent = getTime());
  document.querySelectorAll('.hero-sub').forEach(el => { if (!el.classList.contains('hidden')) el.textContent = getDate(); });
  const pClock = $('previewClock');
  const pDate = $('previewDate');
  if (pClock) pClock.textContent = getTime();
  if (pDate) pDate.textContent = getDate();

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

applyGlobalSettings();
createTab();
