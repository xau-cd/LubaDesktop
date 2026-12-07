/*!
 * Luba Code pour Windows — couche « bureau ».
 * Injectée par l'application Windows dans la page Luba Code. Quand Luba renvoie un bloc de code (onglet « Code »),
 * ajoute : « Exécuter sur cet ordinateur » (Node, Python, PowerShell) avec sortie en direct, saisie pour le programme,
 * bouton Arrêter, et « Enregistrer » dans un dossier de votre choix. Sans l'application Windows, rien de tout cela n'existe.
 */
(function () {
  'use strict';
  if (window.__lubaDesktopCode || !window.lubaDesktop || !window.lubaDesktop.code) return;
  window.__lubaDesktopCode = true;
  var api = window.lubaDesktop.code;

  function h(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
  function errText(e) { return String((e && e.message) || e || 'Erreur').replace(/^Error invoking remote method '[^']+': (Error: )?/, ''); }
  function stripAnsi(s) { return s.replace(/\u001b\[[0-9;?]*[A-Za-z]/g, ''); }
  function fmtMs(ms) { return ms < 1000 ? ms + ' ms' : (ms / 1000).toFixed(ms < 10000 ? 2 : 1) + ' s'; }
  function say(msg) {
    var t = document.getElementById('lcToast');
    if (!t) return; t.textContent = msg; t.hidden = false;
    clearTimeout(t._dx); t._dx = setTimeout(function () { t.hidden = true; }, 2600);
  }

  var RUN = { js: 'node', javascript: 'node', node: 'node', mjs: 'node', py: 'python', python: 'python', python3: 'python',
              ps1: 'powershell', powershell: 'powershell', pwsh: 'powershell' };
  var FILE = { node: 'main.js', python: 'main.py', powershell: 'main.ps1' };
  var FILE_BY_LANG = { javascript: 'script.js', js: 'script.js', typescript: 'script.ts', ts: 'script.ts', python: 'script.py', py: 'script.py', html: 'index.html',
    css: 'style.css', json: 'data.json', powershell: 'script.ps1', ps1: 'script.ps1', bash: 'script.sh', sh: 'script.sh', sql: 'query.sql', java: 'Main.java', c: 'main.c', cpp: 'main.cpp', csharp: 'Program.cs', go: 'main.go', rust: 'main.rs', php: 'index.php' };
  var NAMES = { node: 'Node.js', python: 'Python', powershell: 'PowerShell' };

  var rt = { node: { ok: true, label: 'Node.js' }, python: { ok: false, label: 'Python' }, powershell: { ok: false, label: 'PowerShell' } };
  var ready = api.runtimes(false).then(function (r) { Object.keys(r).forEach(function (k) { rt[k] = r[k]; }); }).catch(function () {});
  var current = null;   // { code, el, run } — la console survit à un changement d'onglet

  /* ---------- console ---------- */
  var LINK = /(?:([\w.\/\\-]+\.(?:js|mjs|cjs|py|ps1)):(\d+)(?::(\d+))?)|(?:\bline (\d+)\b)/g;
  function Console() {
    var el = h('div', 'dx-console'), head = h('div', 'dx-con-head'), st = h('span', 'dx-con-status', 'Prêt'), tm = h('span', 'dx-con-time', '');
    var body = h('div', 'dx-con-body'), inRow = h('div', 'dx-con-in'), inp = h('input');
    head.appendChild(h('span', 'dx-con-title', 'Console')); head.appendChild(st); head.appendChild(tm);
    inRow.appendChild(h('span', '', '›')); inp.type = 'text'; inp.placeholder = 'Saisie pour le programme, puis Entrée'; inp.spellcheck = false; inRow.appendChild(inp); inRow.hidden = true;
    el.appendChild(head); el.appendChild(body); el.appendChild(inRow);
    var c = { el: el, body: body, st: st, tm: tm, inRow: inRow, inp: inp, lastEl: null, open: false, type: '', lines: 0 };
    return c;
  }
  function newLine(c, type) {
    var d = h('div', 'dx-line dx-' + type); c.body.appendChild(d); c.lines++;
    if (c.lines > 4000) { c.body.removeChild(c.body.firstChild); c.lines--; }
    return d;
  }
  function linked(el, text) {
    var last = 0, m; LINK.lastIndex = 0;
    while ((m = LINK.exec(text))) {
      if (m.index > last) el.appendChild(document.createTextNode(text.slice(last, m.index)));
      el.appendChild(h('span', 'dx-ref', m[0])); last = m.index + m[0].length;
    }
    if (last < text.length) el.appendChild(document.createTextNode(text.slice(last)));
  }
  function emit(c, type, raw) {
    var text = stripAnsi(String(raw)).replace(/\r\n/g, '\n').replace(/\r/g, '\n'), parts = text.split('\n');
    for (var i = 0; i < parts.length; i++) {
      var p = parts[i], last = i === parts.length - 1;
      if (p !== '' || !last) {
        if (!(c.open && c.type === type && c.lastEl && c.lastEl.parentNode)) c.lastEl = newLine(c, type);
        linked(c.lastEl, p);
      }
      c.open = last ? p !== '' : false; c.type = type;
    }
    c.body.scrollTop = c.body.scrollHeight;
  }

  /* ---------- exécution ---------- */
  function execute(cur, lang, btn) {
    var c = cur.con;
    ready.then(function () {
      if (!rt[lang] || !rt[lang].ok) { notInstalled(cur, lang); return; }
      c.body.textContent = ''; c.lines = 0; c.open = false;
      c.el.hidden = false; c.st.textContent = 'En cours'; c.st.className = 'dx-con-status running'; c.inRow.hidden = false;
      emit(c, 'cmd', '▶ ' + NAMES[lang] + '\n');
      var t0 = Date.now(); cur.run = { id: null, t0: t0 }; setBtn(cur, true);
      cur.clock = setInterval(function () { c.tm.textContent = fmtMs(Date.now() - t0); }, 100);
      api.run({ lang: lang, code: cur.code, rel: null, timeoutSec: 30 }).then(function (r) { if (cur.run) { cur.run.id = r.id; c.inp.focus(); } })
        .catch(function (e) { finish(cur, { error: errText(e), ms: Date.now() - t0 }); });
    });
  }
  function notInstalled(cur, lang) {
    var c = cur.con; c.el.hidden = false; c.body.textContent = ''; c.lines = 0; c.open = false;
    c.st.textContent = 'Indisponible'; c.st.className = 'dx-con-status bad'; c.tm.textContent = '';
    emit(c, 'err', NAMES[lang] + ' n’est pas installé sur cet ordinateur.\n');
    if (rt[lang] && rt[lang].hint) {
      var row = h('div', 'dx-con-actions'), a = h('button', 'dx-btn', 'Télécharger ' + NAMES[lang]), b = h('button', 'dx-btn ghost', 'J’ai installé, détecter à nouveau');
      a.type = b.type = 'button'; a.addEventListener('click', function () { window.open(rt[lang].hint, '_blank'); });
      b.addEventListener('click', function () {
        ready = api.runtimes(true).then(function (r) { Object.keys(r).forEach(function (k) { rt[k] = r[k]; }); });
        ready.then(function () { if (rt[lang].ok) { say(NAMES[lang] + ' détecté'); c.el.hidden = true; refreshBar(cur); } else say('Toujours introuvable : redémarrez l’application après l’installation'); });
      });
      row.appendChild(a); row.appendChild(b); c.body.appendChild(row);
    }
  }
  function finish(cur, m) {
    if (!cur.run) return; var c = cur.con; clearInterval(cur.clock); cur.run = null; setBtn(cur, false); c.inRow.hidden = true;
    var ok = !m.error && !m.timedOut && !m.truncated && m.code === 0;
    var msg = m.error ? 'Lancement impossible : ' + m.error : m.timedOut ? 'Arrêté : temps d’exécution dépassé (30 s)' : m.truncated ? 'Arrêté : sortie trop volumineuse'
      : m.code === 0 ? 'Terminé' : (m.signal ? 'Arrêté' : 'Terminé avec le code ' + m.code);
    c.open = false; emit(c, ok ? 'ok' : 'err', '— ' + msg + ' · ' + fmtMs(m.ms || 0) + '\n');
    c.st.textContent = ok ? 'Terminé' : (m.signal ? 'Arrêté' : 'Erreur'); c.st.className = 'dx-con-status ' + (ok ? 'ok' : 'bad'); c.tm.textContent = fmtMs(m.ms || 0);
  }
  api.onEvent(function (m) {
    var cur = current; if (!cur || !cur.run || (cur.run.id && m.id !== cur.run.id)) return;
    if (!cur.run.id) cur.run.id = m.id;
    if (m.type === 'out' || m.type === 'err') emit(cur.con, m.type, m.data); else if (m.type === 'exit') finish(cur, m);
  });
  function setBtn(cur, on) {
    if (!cur.runBtn) return;
    cur.runBtn.classList.toggle('dx-stop', on);
    cur.runBtn.textContent = on ? '■ Arrêter' : '▶ Exécuter sur cet ordinateur';
  }
  function refreshBar(cur) { if (cur.hint && cur.lang) cur.hint.textContent = rt[cur.lang] && rt[cur.lang].ok ? rt[cur.lang].label + ' · exécution locale' : NAMES[cur.lang] + ' · non installé'; }

  /* ---------- enregistrement ---------- */
  function askName(title, value, cb) {
    var ov = h('div', 'dx-modal'), card = h('div', 'dx-card'), inp = h('input'), row = h('div', 'dx-row');
    card.appendChild(h('strong', '', title)); inp.type = 'text'; inp.value = value; inp.spellcheck = false; card.appendChild(inp);
    var no = h('button', 'dx-btn ghost', 'Annuler'), ok = h('button', 'dx-btn', 'Enregistrer'); no.type = ok.type = 'button';
    function close(v) { ov.remove(); document.removeEventListener('keydown', onKey, true); cb(v); }
    function onKey(e) { if (e.key === 'Escape') { e.stopPropagation(); close(null); } else if (e.key === 'Enter') { e.stopPropagation(); e.preventDefault(); close(inp.value.trim()); } }
    no.addEventListener('click', function () { close(null); }); ok.addEventListener('click', function () { close(inp.value.trim()); });
    ov.addEventListener('mousedown', function (e) { if (e.target === ov) close(null); });
    row.appendChild(no); row.appendChild(ok); card.appendChild(row); ov.appendChild(card); document.body.appendChild(ov);
    document.addEventListener('keydown', onKey, true); inp.focus();
    var dot = value.lastIndexOf('.'); inp.setSelectionRange(0, dot > 0 ? dot : value.length);
  }
  function save(cur) {
    api.pickFolder().then(function (info) {
      if (!info) return;
      var def = FILE_BY_LANG[cur.langName] || FILE[cur.lang] || 'code.txt';
      askName('Enregistrer dans « ' + info.name + ' »', def, function (name) {
        if (!name) return;
        api.create(name, false).catch(function () { /* existe déjà : on écrase après confirmation */ return 'exists'; }).then(function (r) {
          if (r === 'exists' && !window.confirm('« ' + name + ' » existe déjà. Le remplacer ?')) return;
          return api.write(name, cur.code).then(function () { say('Enregistré : ' + info.name + '/' + name); });
        }).catch(function (e) { say(errText(e)); });
      });
    }).catch(function (e) { say(errText(e)); });
  }

  /* ---------- injection dans l'onglet « Code » ---------- */
  function enhance(wrap) {
    if (!wrap || wrap.dataset.dx) return;
    var pre = wrap.querySelector('pre'), codeEl = wrap.querySelector('pre code'), head = wrap.querySelector('.lc-code-head');
    if (!pre || !codeEl || !head) return;
    wrap.dataset.dx = '1';
    var code = codeEl.textContent, langName = ((head.querySelector('span') || {}).textContent || '').trim().toLowerCase();
    var lang = RUN[langName] || null;
    if (!current || current.code !== code) {
      if (current && current.run) { api.stop(current.run.id); clearInterval(current.clock); }
      current = { code: code, con: Console(), run: null };
      current.con.el.hidden = true;
      current.con.inp.addEventListener('keydown', function (e) {
        if (e.key !== 'Enter' || !current.run || !current.run.id) return;
        var v = current.con.inp.value; current.con.inp.value = '';
        emit(current.con, 'in', v + '\n'); api.stdin(current.run.id, v + '\n');
      });
    }
    var cur = current; cur.lang = lang; cur.langName = langName;
    var bar = h('div', 'dx-bar');
    if (lang) {
      var rb = h('button', 'lc-btn dx-run', '▶ Exécuter sur cet ordinateur'); rb.type = 'button'; cur.runBtn = rb;
      rb.addEventListener('click', function () { if (cur.run) { api.stop(cur.run.id); } else execute(cur, lang, rb); });
      bar.appendChild(rb);
      cur.hint = h('span', 'dx-hint', ''); bar.appendChild(cur.hint); ready.then(function () { refreshBar(cur); });
      setBtn(cur, !!cur.run);
    }
    var sb = h('button', 'lc-btn', 'Enregistrer…'); sb.type = 'button'; sb.addEventListener('click', function () { save(cur); }); bar.appendChild(sb);
    head.parentNode.insertBefore(bar, pre);
    wrap.appendChild(cur.con.el);
  }

  function scan(root) {
    var w = root.querySelector ? root.querySelector('.lc-code-wrap') : null;
    if (root.classList && root.classList.contains('lc-code-wrap')) w = root;
    if (w) enhance(w);
  }
  new MutationObserver(function (list) {
    for (var i = 0; i < list.length; i++) for (var j = 0; j < list[i].addedNodes.length; j++) { var n = list[i].addedNodes[j]; if (n.nodeType === 1) scan(n); }
  }).observe(document.body, { childList: true, subtree: true });
  scan(document.body);
})();
