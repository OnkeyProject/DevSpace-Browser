const { app, BrowserWindow, ipcMain, dialog, session } = require('electron');
const { exec } = require('child_process');
const fs = require('fs');
const path = require('path');
const os = require('os');

app.commandLine.appendSwitch('ignore-certificate-errors');
app.commandLine.appendSwitch('enable-gpu-rasterization');
app.commandLine.appendSwitch('enable-zero-copy');

let mainWin;
let shieldConfig = { blockAds: true, httpsOnly: false, dnt: true, ua: 'default' };

const userAgents = {
  default: '',
  chrome: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  firefox: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:133.0) Gecko/20100101 Firefox/133.0',
  iphone: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1'
};

const blockedDomains = [
  'doubleclick.net',
  'googleadservices.com',
  'googlesyndication.com',
  'google-analytics.com',
  'googletagmanager.com',
  'adnxs.com',
  'criteo.com',
  'taboola.com',
  'outbrain.com',
  'mc.yandex.ru',
  'connect.facebook.net'
];

function setupShield() {
  const ses = session.defaultSession;

  ses.webRequest.onBeforeRequest((details, callback) => {
    const url = details.url;
    if (shieldConfig.blockAds && blockedDomains.some(d => url.includes(d))) {
      return callback({ cancel: true });
    }
    if (shieldConfig.httpsOnly && url.startsWith('http://') && !url.includes('localhost') && !url.includes('127.0.0.1')) {
      return callback({ redirectURL: url.replace('http://', 'https://') });
    }
    callback({});
  });

  ses.webRequest.onBeforeSendHeaders((details, callback) => {
    const headers = details.requestHeaders;
    if (shieldConfig.dnt) headers['DNT'] = '1';
    if (shieldConfig.ua !== 'default' && userAgents[shieldConfig.ua]) {
      headers['User-Agent'] = userAgents[shieldConfig.ua];
    }
    callback({ requestHeaders: headers });
  });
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
    webPreferences: {
      nodeIntegration: true,
      contextIsolation: false,
      webviewTag: true
    }
  });

  mainWin.loadFile('index.html');

  ipcMain.on('win-minimize', () => mainWin.minimize());
  ipcMain.on('win-maximize', () => mainWin.isMaximized() ? mainWin.unmaximize() : mainWin.maximize());
  ipcMain.on('win-close', () => mainWin.close());
  ipcMain.on('update-shield', (_, cfg) => { shieldConfig = { ...shieldConfig, ...cfg }; });

  ipcMain.handle('run-code', async (_, { lang, code }) => {
    const tmpDir = os.tmpdir();
    const start = Date.now();
    const opts = { timeout: 12000, encoding: 'utf8', env: { ...process.env, PYTHONIOENCODING: 'utf-8' } };

    return new Promise((resolve) => {
      if (lang === 'js') {
        const f = path.join(tmpDir, 'ds_run.js');
        fs.writeFileSync(f, code, 'utf8');
        exec(`chcp 65001 > nul && node "${f}"`, opts, (err, out, stderr) => {
          resolve(`[Node.js | ${Date.now() - start}ms]\n${stderr || out || 'Exit code 0'}`);
        });
      } else if (lang === 'python') {
        const f = path.join(tmpDir, 'ds_run.py');
        fs.writeFileSync(f, code, 'utf8');
        exec(`chcp 65001 > nul && python "${f}"`, opts, (err, out, stderr) => {
          if (err && !stderr) return resolve('Error: Python not found in PATH.');
          resolve(`[Python | ${Date.now() - start}ms]\n${stderr || out || 'Exit code 0'}`);
        });
      } else if (lang === 'cpp') {
        const src = path.join(tmpDir, 'ds_run.cpp');
        const exe = path.join(tmpDir, 'ds_run.exe');
        fs.writeFileSync(src, code, 'utf8');
        exec(`chcp 65001 > nul && g++ -O2 "${src}" -o "${exe}" && "${exe}"`, opts, (err, out, stderr) => {
          if (err && !stderr) return resolve('Error: g++ not found in PATH.');
          resolve(`[C++ g++ | ${Date.now() - start}ms]\n${stderr || out || 'Exit code 0'}`);
        });
      }
    });
  });

  ipcMain.handle('save-code', async (_, { lang, code }) => {
    const ext = { js: 'js', python: 'py', cpp: 'cpp' };
    const { filePath } = await dialog.showSaveDialog(mainWin, { defaultPath: `main.${ext[lang] || 'txt'}` });
    if (filePath) { fs.writeFileSync(filePath, code, 'utf8'); return `Saved:\n${filePath}`; }
    return 'Cancelled.';
  });

  ipcMain.handle('build-exe', async (_, { code }) => {
    const { filePath } = await dialog.showSaveDialog(mainWin, {
      defaultPath: 'app.exe',
      filters: [{ name: 'Executable', extensions: ['exe'] }]
    });
    if (!filePath) return 'Cancelled.';
    const src = path.join(os.tmpdir(), 'ds_build.cpp');
    fs.writeFileSync(src, code, 'utf8');
    return new Promise((resolve) => {
      exec(`chcp 65001 > nul && g++ -O2 -static "${src}" -o "${filePath}"`, { encoding: 'utf8' }, (err, _, stderr) => {
        if (err) return resolve(`Build error:\n${stderr || err.message}`);
        resolve(`Built successfully:\n${filePath}`);
      });
    });
  });
}

app.whenReady().then(createWindow);
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
