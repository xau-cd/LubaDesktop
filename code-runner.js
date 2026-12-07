'use strict';
/**
 * Luba Code pour Windows — moteur local.
 * Ouvre un dossier de projet, lit/écrit des fichiers et exécute du code sur l'ordinateur.
 * Sécurité : seule la page Luba (APP_ORIGIN) peut appeler ces fonctions, et les fichiers
 * ne sont accessibles qu'à l'intérieur du dossier choisi par l'utilisateur.
 */
const { app, dialog, ipcMain, BrowserWindow } = require('electron');
const { spawn, execFile } = require('child_process');
const path = require('path');
const fs = require('fs');
const os = require('os');
const crypto = require('crypto');

const MAX_READ = 2 * 1024 * 1024;        // 2 Mo par fichier ouvert
const MAX_WRITE = 5 * 1024 * 1024;
const MAX_OUTPUT = 2 * 1024 * 1024;      // au-delà, le programme est arrêté (boucle d'affichage infinie)
const MAX_ENTRIES = 600;
const HIDDEN_DIRS = new Set(['.git', 'node_modules', '$RECYCLE.BIN', 'System Volume Information', '__pycache__', '.venv', 'venv']);

module.exports = function setupCodeRunner({ appOrigin }) {
  let root = null;                         // dossier de travail choisi par l'utilisateur
  const runs = new Map();                  // id -> processus en cours
  let runtimes = null;                     // cache de détection
  const lastFile = () => path.join(app.getPath('userData'), 'code-workspace.json');

  /* ---------- sécurité ---------- */
  const trusted = (e) => {
    try { return new URL(e.senderFrame.url).origin === appOrigin; } catch (err) { return false; }
  };
  const handle = (channel, fn) => ipcMain.handle(channel, (e, ...args) => {
    if (!trusted(e)) throw new Error('Accès refusé');
    return fn(e, ...args);
  });

  function inRoot(rel, { mustExist = false } = {}) {
    if (!root) throw new Error('Aucun dossier ouvert');
    const full = path.resolve(root, String(rel || '.'));
    const r = path.relative(root, full);
    if (r.startsWith('..') || path.isAbsolute(r)) throw new Error('Chemin refusé');
    // un lien symbolique ne doit pas faire sortir du dossier
    const probe = fs.existsSync(full) ? full : path.dirname(full);
    if (fs.existsSync(probe)) {
      const real = fs.realpathSync(probe), realRoot = fs.realpathSync(root);
      const rr = path.relative(realRoot, real);
      if (rr.startsWith('..') || path.isAbsolute(rr)) throw new Error('Chemin refusé');
    }
    if (mustExist && !fs.existsSync(full)) throw new Error('Fichier introuvable');
    return full;
  }
  const badName = (n) => !n || /[<>:"|?*\x00-\x1f]/.test(n) || n === '.' || n === '..' || /[. ]$/.test(n);

  /* ---------- détection des langages ---------- */
  const probe = (cmd, args, timeout = 5000) => new Promise((resolve) => {
    try {
      execFile(cmd, args, { timeout, windowsHide: true, encoding: 'utf8' }, (err, out, errout) => {
        if (err) return resolve(null);
        resolve(String(out || errout || '').trim().split(/\r?\n/)[0]);
      });
    } catch (e) { resolve(null); }
  });

  async function detect() {
    const res = {
      node: { ok: true, label: 'Node.js ' + process.versions.node + ' (intégré)', cmd: process.execPath, args: [], embedded: true },
      python: { ok: false, label: 'Python', hint: 'https://www.python.org/downloads/' },
      powershell: { ok: false, label: 'PowerShell' }
    };
    for (const [cmd, args] of [['py', ['-3']], ['python', []], ['python3', []]]) {
      const v = await probe(cmd, [...args, '--version']);
      if (v && /^Python 3/i.test(v)) { res.python = { ok: true, label: v, cmd, args, hint: res.python.hint }; break; }
    }
    if (process.platform === 'win32') {
      const v = await probe('powershell.exe', ['-NoLogo', '-NoProfile', '-Command', '$PSVersionTable.PSVersion.ToString()']);
      if (v) res.powershell = { ok: true, label: 'PowerShell ' + v, cmd: 'powershell.exe', args: [] };
    }
    return res;
  }

  handle('luba:code:runtimes', async (e, refresh) => {
    if (!runtimes || refresh) runtimes = await detect();
    const out = {};
    for (const k of Object.keys(runtimes)) out[k] = { ok: runtimes[k].ok, label: runtimes[k].label, hint: runtimes[k].hint };
    return out;
  });

  /* ---------- dossier de travail ---------- */
  const setRoot = (dir) => {
    root = dir;
    try { fs.writeFileSync(lastFile(), JSON.stringify({ root: dir })); } catch (e) { /* sans importance */ }
    return { name: path.basename(dir) || dir };
  };

  handle('luba:code:pickFolder', async (e) => {
    const win = BrowserWindow.fromWebContents(e.sender);
    const r = await dialog.showOpenDialog(win, { title: 'Ouvrir un dossier', properties: ['openDirectory', 'createDirectory'] });
    if (r.canceled || !r.filePaths[0]) return null;
    return setRoot(r.filePaths[0]);
  });

  handle('luba:code:restore', () => {
    try {
      const d = JSON.parse(fs.readFileSync(lastFile(), 'utf8')).root;
      if (d && fs.statSync(d).isDirectory()) return setRoot(d);
    } catch (e) { /* aucun dossier mémorisé */ }
    return null;
  });

  handle('luba:code:closeFolder', () => { root = null; try { fs.unlinkSync(lastFile()); } catch (e) {} return true; });

  handle('luba:code:list', (e, rel) => {
    const dir = inRoot(rel);
    const items = [];
    for (const d of fs.readdirSync(dir, { withFileTypes: true })) {
      if (d.isDirectory() && HIDDEN_DIRS.has(d.name)) continue;
      if (!d.isDirectory() && !d.isFile()) continue;
      items.push({ name: d.name, dir: d.isDirectory() });
    }
    items.sort((a, b) => (a.dir === b.dir ? a.name.localeCompare(b.name, 'fr', { numeric: true }) : a.dir ? -1 : 1));
    return items.slice(0, MAX_ENTRIES);
  });

  handle('luba:code:read', (e, rel) => {
    const f = inRoot(rel, { mustExist: true });
    const st = fs.statSync(f);
    if (!st.isFile()) throw new Error('Ce n’est pas un fichier');
    if (st.size > MAX_READ) throw new Error('Fichier trop volumineux (2 Mo maximum)');
    const buf = fs.readFileSync(f);
    if (buf.includes(0)) throw new Error('Fichier binaire : impossible de l’afficher');
    return buf.toString('utf8');
  });

  handle('luba:code:write', (e, rel, content) => {
    const f = inRoot(rel);
    if (typeof content !== 'string' || Buffer.byteLength(content) > MAX_WRITE) throw new Error('Contenu trop volumineux');
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, content, 'utf8');
    return true;
  });

  handle('luba:code:create', (e, rel, isDir) => {
    const name = path.basename(String(rel));
    if (badName(name)) throw new Error('Nom invalide');
    const f = inRoot(rel);
    if (fs.existsSync(f)) throw new Error('Ce nom existe déjà');
    if (isDir) fs.mkdirSync(f, { recursive: true });
    else { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, '', 'utf8'); }
    return true;
  });

  /* ---------- exécution ---------- */
  const EXT = { node: '.js', python: '.py', powershell: '.ps1' };

  function killTree(child) {
    try {
      if (process.platform === 'win32') execFile('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true }, () => {});
      else child.kill('SIGKILL');
    } catch (e) { /* déjà terminé */ }
  }

  handle('luba:code:run', async (e, opts) => {
    const lang = opts && opts.lang;
    if (!EXT[lang]) throw new Error('Langage non pris en charge');
    if (!runtimes) runtimes = await detect();
    const rt = runtimes[lang];
    if (!rt || !rt.ok) throw new Error(rt && rt.label ? rt.label + ' n’est pas installé' : 'Langage indisponible');

    // Fichier à exécuter : celui du dossier ouvert, sinon un fichier temporaire
    let file, cwd, tmp = null;
    if (opts.rel) {
      file = inRoot(opts.rel);
      if (typeof opts.code === 'string') { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, opts.code, 'utf8'); }
      cwd = root;
    } else {
      tmp = path.join(os.tmpdir(), 'luba-code', crypto.randomBytes(6).toString('hex'));
      fs.mkdirSync(tmp, { recursive: true });
      file = path.join(tmp, 'main' + EXT[lang]);
      // PowerShell lit les scripts sans BOM en ANSI : on ajoute un BOM UTF-8 pour garder les accents
      fs.writeFileSync(file, (lang === 'powershell' ? '\ufeff' : '') + String(opts.code || ''), 'utf8');
      cwd = root || tmp;
    }

    let cmd, args;
    const env = { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1', FORCE_COLOR: '0', NO_COLOR: '1' };
    if (lang === 'node') { cmd = process.execPath; args = [file]; env.ELECTRON_RUN_AS_NODE = '1'; }
    else if (lang === 'python') { cmd = rt.cmd; args = [...rt.args, '-u', file]; }
    else { cmd = rt.cmd; args = ['-NoLogo', '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', file]; }

    const id = crypto.randomBytes(5).toString('hex');
    const timeout = Math.min(300, Math.max(1, parseInt(opts.timeoutSec, 10) || 30)) * 1000;
    const started = Date.now();
    const sender = e.sender;
    const send = (m) => { if (!sender.isDestroyed()) sender.send('luba:code:event', { id, ...m }); };

    const child = spawn(cmd, args, { cwd, env, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    const run = { child, tmp, timedOut: false, truncated: false, size: 0 };
    runs.set(id, run);

    const onData = (stream) => (chunk) => {
      run.size += chunk.length;
      if (run.size > MAX_OUTPUT) {
        if (!run.truncated) { run.truncated = true; send({ type: stream, data: '\n[Sortie trop volumineuse : exécution arrêtée]\n' }); killTree(child); }
        return;
      }
      send({ type: stream, data: chunk });
    };
    child.stdout.setEncoding('utf8'); child.stderr.setEncoding('utf8');
    child.stdout.on('data', onData('out'));
    child.stderr.on('data', onData('err'));
    child.stdin.on('error', () => {});

    const timer = setTimeout(() => { run.timedOut = true; killTree(child); }, timeout);
    const finish = (code, signal, err) => {
      if (!runs.has(id)) return;
      clearTimeout(timer); runs.delete(id);
      if (run.tmp) fs.rm(run.tmp, { recursive: true, force: true }, () => {});
      send({ type: 'exit', code, signal, ms: Date.now() - started, timedOut: run.timedOut, truncated: run.truncated, error: err ? String(err.message || err) : null });
    };
    child.on('error', (err) => finish(null, null, err));
    child.on('close', (code, signal) => finish(code, signal, null));
    return { id };
  });

  handle('luba:code:stdin', (e, id, data) => {
    const r = runs.get(id);
    if (r && r.child.stdin.writable) r.child.stdin.write(String(data));
    return true;
  });
  handle('luba:code:stop', (e, id) => { const r = runs.get(id); if (r) killTree(r.child); return true; });

  app.on('before-quit', () => { for (const r of runs.values()) killTree(r.child); });
};
