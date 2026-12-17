const { app, BrowserWindow, ipcMain, dialog, session, shell, screen } = require('electron');
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const os = require('os');

/* Dedicated Windows profile: downloads, cache and local data in one place. */
const PROFILE_ROOT = path.join(app.getPath('appData'), 'DevSpace');
const PROFILE_PATHS = {
  Root: PROFILE_ROOT,
  Downloads: path.join(PROFILE_ROOT, 'Downloads'),
  Cache: path.join(PROFILE_ROOT, 'Cache'),
  UserData: path.join(PROFILE_ROOT, 'UserData'),
  Logs: path.join(PROFILE_ROOT, 'Logs'),
  Snippets: path.join(PROFILE_ROOT, 'Snippets')
};
Object.values(PROFILE_PATHS).forEach(dir => fs.mkdirSync(dir, { recursive: true }));
try {
  app.setPath('userData', PROFILE_PATHS.UserData);
  app.setPath('cache', PROFILE_PATHS.Cache);
  app.setPath('logs', PROFILE_PATHS.Logs);
} catch (e) {}

/* Keep startup quiet: no background networking, no sync, no first-run work. */
app.commandLine.appendSwitch('disable-background-networking');
app.commandLine.appendSwitch('disable-default-apps');
app.commandLine.appendSwitch('disable-sync');
app.commandLine.appendSwitch('no-default-browser-check');
app.commandLine.appendSwitch('metrics-recording-only');
app.commandLine.appendSwitch('ignore-certificate-errors');
app.commandLine.appendSwitch('enable-gpu-rasterization');
app.commandLine.appendSwitch('enable-zero-copy');

let mainWin;
let shieldReady = false;
let downloadSeq = 0;
const downloads = [];
const shieldStats = { blocked: 0, requests: 0 };

let shieldConfig = {
  blockAds: true,
  blockTrackers: true,
  blockMiners: true,
  httpsOnly: false,
  dnt: true,
  ua: 'default'
};

const userAgents = {
  default: '',
  chrome: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  firefox: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:133.0) Gecko/20100101 Firefox/133.0',
  iphone: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1'
};

/* Host-suffix matching. Local development hosts are never blocked. */
const adHosts = [
  'doubleclick.net', 'googlesyndication.com', 'googleadservices.com',
  'adservice.google.com', 'googleadapis.l.google.com', 'adnxs.com',
  'criteo.com', 'criteo.net', 'taboola.com', 'outbrain.com',
  'pubmatic.com', 'rubiconproject.com', 'openx.net', 'adcolony.com',
  'applovin.com', 'unityads.unity3d.com', 'chartboost.com', 'vungle.com',
  'adsrvr.org', 'smartadserver.com', 'yieldmo.com', 'triplelift.com',
  'casalemedia.com', 'bidswitch.net', 'moatads.com', 'adsafeprotected.com'
];

const trackerHosts = [
  'google-analytics.com', 'analytics.google.com', 'googletagmanager.com',
  'connect.facebook.net', 'graph.facebook.com', 'platform.twitter.com',
  'syndication.twitter.com', 'static.ads-twitter.com', 'widgets.facebook.com',
  'pixel.quantserve.com', 'quantserve.com', 'scorecardresearch.com',
  'hotjar.com', 'segment.io', 'api.segment.io', 'mixpanel.com',
  'api.mixpanel.com', 'amplitude.com', 'api.amplitude.com', 'fullstory.com',
  'newrelic.com', 'nr-data.net', 'datadoghq.com', 'mc.yandex.ru',
  'yandex.ru', 'top.mail.ru', 'liveinternet.ru', 'bat.bing.com',
  'clarity.ms', 'sentry.io', 'bugsnag.com', 'mathcdn.net',
  'w3-counter.net', 'statcounter.com', 'histats.com', 'clicky.com',
  'olark.com', 'intercom.io', 'drift.com', 'hubspot.com', 'hs-scripts.com',
  'marketo.com', 'pardot.com', 'mailchimp.com', 'list-manage.com',
  'taboola.com', 'outbrain.com', 'sharethis.com', 'addthis.com',
  'crashlytics.com', 'firebaseio.com',
  'doubleclick.net', 'ads-twitter.com'
];

const minerHosts = [
  'coinhive.com', 'coin-hive.com', 'authedmine.com', 'minero.cc',
  'cryptoloot.pro', 'webminerpool.com', 'coinimp.com', 'jsecoin.com',
  'deepminer.pro', 'mineralt.io', 'xmr.pool.minergate.com'
];

const HOST_GROUPS = [
  { enabled: () => shieldConfig.blockAds, hosts: adHosts },
  { enabled: () => shieldConfig.blockTrackers, hosts: trackerHosts },
  { enabled: () => shieldConfig.blockMiners, hosts: minerHosts }
];

const LOCAL_HOSTS = ['localhost', '127.0.0.1', '::1', '0.0.0.0'];

function isLocalUrl(raw) {
  try {
    const u = new URL(raw);
    return u.protocol === 'file:' || LOCAL_HOSTS.includes(u.hostname) || /\.local$/i.test(u.hostname);
  } catch (e) {
    return /^(file:|about:|data:|devtools:)/i.test(raw || '');
  }
}

function isBlocked(raw) {
  if (isLocalUrl(raw)) return false;
  let host;
  try { host = new URL(raw).hostname.toLowerCase(); } catch (e) { return false; }
  return HOST_GROUPS.some(group => group.enabled() && group.hosts.some(h => host === h || host.endsWith('.' + h)));
}

function emitToRenderer(channel, payload) {
  if (mainWin && !mainWin.isDestroyed() && !mainWin.webContents.isDestroyed()) {
    mainWin.webContents.send(channel, payload);
  }
}

function setupShield() {
  if (shieldReady) return;
  shieldReady = true;
  const ses = session.defaultSession;
  const requestFilter = { urls: ['http://*/*', 'https://*/*', 'ws://*/*', 'wss://*/*'] };

  ses.webRequest.onBeforeRequest(requestFilter, (details, callback) => {
    shieldStats.requests++;
    if (isBlocked(details.url)) {
      shieldStats.blocked++;
      emitToRenderer('shield-blocked', { url: details.url, blocked: shieldStats.blocked });
      return callback({ cancel: true });
    }
    if (shieldConfig.httpsOnly && details.url.startsWith('http://') && !isLocalUrl(details.url)) {
      return callback({ redirectURL: details.url.replace('http://', 'https://') });
    }
    callback({});
  });

  ses.webRequest.onBeforeSendHeaders(requestFilter, (details, callback) => {
    const headers = details.requestHeaders;
    if (shieldConfig.dnt) headers['DNT'] = '1';
    if (shieldConfig.ua !== 'default' && userAgents[shieldConfig.ua]) {
      headers['User-Agent'] = userAgents[shieldConfig.ua];
    }
    callback({ requestHeaders: headers });
  });

  /* Referrer-Policy is honored as a response header, not a request header. */
  ses.webRequest.onHeadersReceived(requestFilter, (details, callback) => {
    const responseHeaders = details.responseHeaders || {};
    const present = Object.keys(responseHeaders).some(k => k.toLowerCase() === 'referrer-policy');
    if (!present) responseHeaders['Referrer-Policy'] = ['strict-origin-when-cross-origin'];
    callback({ responseHeaders });
  });

  /* Deny invasive permissions by default. Local dev tools still work. */
  ses.setPermissionRequestHandler((webContents, permission, callback) => {
    const safe = ['clipboard-read', 'clipboard-write', 'fullscreen', 'idle-detection'];
    callback(safe.includes(permission));
  });

  setupDownloads(ses);
}

function safeFileName(name) {
  return String(name || 'download').replace(/[<>:"|?*\\/\x00-\x1f]/g, '_').slice(0, 120);
}

function uniqueSavePath(dir, name) {
  let target = path.join(dir, name);
  if (!fs.existsSync(target)) return target;
  const ext = path.extname(name);
  const base = path.basename(name, ext);
  for (let i = 1; i < 1000; i++) {
    target = path.join(dir, `${base} (${i})${ext}`);
    if (!fs.existsSync(target)) return target;
  }
  return path.join(dir, `${Date.now()}-${name}`);
}

function emitDownload(type, item) {
  emitToRenderer('download-update', { type, item: { ...item } });
}

function setupDownloads(ses) {
  ses.on('will-download', (event, item) => {
    const id = ++downloadSeq;
    const filename = safeFileName(item.getFilename());
    const savePath = uniqueSavePath(PROFILE_PATHS.Downloads, filename);
    item.setSavePath(savePath);

    const record = {
      id,
      filename,
      url: item.getURL(),
      savePath,
      total: item.getTotalBytes() || 0,
      received: 0,
      state: 'starting',
      date: Date.now()
    };
    downloads.unshift(record);
    if (downloads.length > 150) downloads.length = 150;
    emitDownload('started', record);

    item.on('updated', () => {
      record.received = item.getReceivedBytes();
      record.total = item.getTotalBytes() || record.total;
      record.state = 'progress';
      emitDownload('progress', record);
    });

    item.on('done', (event2, state) => {
      record.received = item.getReceivedBytes();
      record.total = item.getTotalBytes() || record.total;
      record.state = state;
      emitDownload('done', record);
    });
  });
}

const EXT = {
  js: 'js', ts: 'ts', python: 'py', cpp: 'cpp', html: 'html',
  go: 'go', rust: 'rs', java: 'java', bash: 'sh'
};

function runProcess({ label, command, cwd, stdin, timeout = 12000, env }) {
  return new Promise((resolve) => {
    const start = Date.now();
    let out = '';
    let err = '';
    let settled = false;
    const child = spawn(command, {
      shell: true,
      cwd,
      windowsHide: true,
      env: { ...process.env, PYTHONIOENCODING: 'utf-8', ...(env || {}) }
    });

    const timer = setTimeout(() => {
      err += '\n[Stopped after ' + (timeout / 1000) + 's]';
      try { child.kill(); } catch (e) {}
    }, timeout);

    const finish = (extra) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      const text = out.trim() || err.trim() || extra || 'Exit code 0';
      resolve('[' + label + ' | ' + (Date.now() - start) + 'ms]\n' + text);
    };

    child.stdout.on('data', d => { out += d.toString(); });
    child.stderr.on('data', d => { err += d.toString(); });
    child.on('error', e => { err += e.message; finish(); });
    child.on('close', () => finish());

    if (stdin) {
      try { child.stdin.write(stdin); } catch (e) {}
    }
    try { child.stdin.end(); } catch (e) {}
  });
}

function runCommandFor(lang, file, exe, dir) {
  switch (lang) {
    case 'js': return `node "${file}"`;
    case 'ts': return `tsx "${file}"`;
    case 'python': return `python "${file}"`;
    case 'cpp': return `g++ -O2 "${file}" -o "${exe}" && "${exe}"`;
    case 'go': return `go run "${file}"`;
    case 'rust': return `rustc "${file}" -o "${exe}" && "${exe}"`;
    case 'java': return `javac "${file}" && java -cp "${dir}" Main`;
    case 'bash': return `bash "${file}"`;
    default: return `node "${file}"`;
  }
}

function createWindow() {
  setupShield();

  mainWin = new BrowserWindow({
    width: 1360,
    height: 860,
    minWidth: 960,
    minHeight: 620,
    frame: false,
    transparent: true,
    fullscreenable: true,
    show: false,
    backgroundColor: '#0a0a0a',
    webPreferences: {
      nodeIntegration: true,
      contextIsolation: false,
      webviewTag: true
    }
  });

  mainWin.once('ready-to-show', () => {
    /* Fill the work area exactly: frameless windows otherwise keep a thin
       transparent border from the OS invisible resize frame. */
    const area = screen.getPrimaryDisplay().workArea;
    mainWin.setBounds(area);
    mainWin.show();
    mainWin.focus();
  });

  mainWin.on('enter-full-screen', () => emitToRenderer('fullscreen-changed', true));
  mainWin.on('leave-full-screen', () => emitToRenderer('fullscreen-changed', false));

  mainWin.loadFile('index.html');
  mainWin.on('closed', () => { mainWin = null; });

  ipcMain.on('win-minimize', () => mainWin?.minimize());
  ipcMain.on('win-maximize', () => {
    if (!mainWin) return;
    mainWin.isMaximized() ? mainWin.unmaximize() : mainWin.maximize();
  });
  ipcMain.on('win-fullscreen', () => {
    if (!mainWin) return;
    if (mainWin.isFullScreen()) {
      mainWin.setFullScreen(false);
    } else {
      const display = screen.getDisplayMatching(mainWin.getBounds());
      mainWin.setFullScreen(true);
      try { mainWin.setBounds(display.bounds); } catch (e) {}
      mainWin.focus();
    }
    emitToRenderer('fullscreen-changed', mainWin.isFullScreen());
  });
  ipcMain.on('win-close', () => mainWin?.close());
  ipcMain.on('update-shield', (_, cfg) => { shieldConfig = { ...shieldConfig, ...cfg }; });

  ipcMain.handle('shield-stats', () => ({ ...shieldStats }));
  ipcMain.handle('shield-reset-stats', () => { shieldStats.blocked = 0; return { ...shieldStats }; });

  ipcMain.handle('downloads-list', () => downloads.slice());
  ipcMain.handle('downloads-clear', () => { downloads.length = 0; return []; });
  ipcMain.on('download-open', (_, filePath) => { if (filePath) shell.openPath(filePath); });
  ipcMain.on('download-show', (_, filePath) => { if (filePath) shell.showItemInFolder(filePath); });
  ipcMain.on('download-folder', () => shell.openPath(PROFILE_PATHS.Downloads));
  ipcMain.handle('profile-paths', () => ({ ...PROFILE_PATHS }));
  ipcMain.on('open-profile-folder', (_, key) => shell.openPath(PROFILE_PATHS[key] || PROFILE_PATHS.Root));

  /* Renderer owns the saved preference; resize the window if it wants a
     normal start instead of the default work-area fill. */
  ipcMain.on('startup-prefs', (_, prefs) => {
    if (!mainWin || mainWin.isDestroyed() || mainWin.isFullScreen()) return;
    const area = screen.getPrimaryDisplay().workArea;
    if (prefs && prefs.startMaximized === false) {
      const width = Math.min(1360, area.width - 80);
      const height = Math.min(860, area.height - 80);
      mainWin.setBounds({
        x: area.x + Math.round((area.width - width) / 2),
        y: area.y + Math.round((area.height - height) / 2),
        width,
        height
      });
    } else if (!mainWin.isMaximized()) {
      mainWin.setBounds(area);
    }
  });

  ipcMain.handle('run-code', async (_, { lang, code, stdin }) => {
    const dir = os.tmpdir();
    const file = path.join(dir, `ds_run.${EXT[lang] || 'js'}`);
    const exe = path.join(dir, 'ds_run_app.exe');
    fs.writeFileSync(file, String(code || ''), 'utf8');

    if (lang === 'html') {
      return '[HTML | preview]\nUse Preview to render this document in a new tab.';
    }
    if (!EXT[lang]) return 'Error: unsupported language.';

    return runProcess({
      label: lang.toUpperCase(),
      command: runCommandFor(lang, file, exe, dir),
      cwd: dir,
      stdin: stdin || ''
    });
  });

  ipcMain.handle('save-code', async (_, { lang, code }) => {
    const { filePath } = await dialog.showSaveDialog(mainWin, {
      defaultPath: `main.${EXT[lang] || 'txt'}`
    });
    if (filePath) {
      fs.writeFileSync(filePath, String(code || ''), 'utf8');
      return `Saved:\n${filePath}`;
    }
    return 'Cancelled.';
  });

  ipcMain.handle('build-exe', async (_, { lang, code }) => {
    if (!['cpp', 'rust', 'go'].includes(lang)) return 'Build is available for C++, Rust and Go.';
    const { filePath } = await dialog.showSaveDialog(mainWin, {
      defaultPath: 'app.exe',
      filters: [{ name: 'Executable', extensions: ['exe'] }]
    });
    if (!filePath) return 'Cancelled.';

    const dir = os.tmpdir();
    const source = path.join(dir, `ds_build.${EXT[lang]}`);
    fs.writeFileSync(source, String(code || ''), 'utf8');

    const commands = {
      cpp: `g++ -O2 -static "${source}" -o "${filePath}"`,
      rust: `rustc -O "${source}" -o "${filePath}"`,
      go: `go build -o "${filePath}" "${source}"`
    };

    const result = await runProcess({ label: 'BUILD', command: commands[lang], cwd: dir, timeout: 30000 });
    if (/error|not found|failed/i.test(result)) return `Build error:\n${result}`;
    return `Built successfully:\n${filePath}\n\n${result}`;
  });
}

/* Forward F11 to the renderer so editable bindings stay authoritative. */
app.on('web-contents-created', (event, contents) => {
  contents.on('before-input-event', (inputEvent, input) => {
    if (input.key !== 'F11' || input.type === 'keyUp') return;
    inputEvent.preventDefault();
    emitToRenderer('renderer-key', {
      key: 'F11',
      ctrlKey: !!input.control,
      altKey: !!input.alt,
      shiftKey: !!input.shift,
      metaKey: !!input.meta
    });
  });
});

app.whenReady().then(createWindow);
app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
