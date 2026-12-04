/* 래더 연습장: editor, simulator, lessons. Depends on engine.js (window.PLC). */
(function () {
  'use strict';
  var P = window.PLC, N = P.N, LS = 'plc-trainer.v1';
  var view = document.getElementById('view');
  var S = {
    tab: 'ladder', programs: {}, curId: null, tool: 'sel', sel: null, run: null,
    lessons: {}, steps: {}, taskOpen: true, db: null, sync: 'wait', loaded: false,
    undo: [], redo: [], toast: '', confirmDel: null, grade: null, showAns: {}, ansAsk: null
  };

  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
  function uid() { return 'p' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6); }
  function emptyRow() { return new Array(N + 1).fill(''); }
  function cur() { return S.programs[S.curId] || null; }
  function body(tok) { return String(tok || '').replace(/^\|/, ''); }
  function hasV(tok) { return String(tok || '').charAt(0) === '|'; }

  /* ---------- storage ---------- */
  function loadLocal() {
    try {
      var j = JSON.parse(localStorage.getItem(LS) || 'null');
      if (!j) return;
      S.programs = j.programs || {}; S.curId = j.curId || null; S.steps = j.steps || {};
      S.lessons = j.lessons || {}; S.tab = j.tab || 'ladder';
      Object.keys(S.programs).forEach(function (id) { var p = S.programs[id]; p.rows = (p.rows || []).map(P.normRow); p.names = p.names || {}; });
    } catch (e) { }
  }
  function saveLocal() {
    try { localStorage.setItem(LS, JSON.stringify({ programs: S.programs, curId: S.curId, steps: S.steps, lessons: S.lessons, tab: S.tab })); } catch (e) { }
  }
  function toDoc(p) {
    return { name: p.name, updated: p.updated, lesson: p.lesson || '', passed: !!p.passed, names: p.names || {}, rows: p.rows.map(function (r) { return r.join(','); }) };
  }
  function fromDoc(id, d) {
    return { id: id, name: d.name || '이름 없음', updated: d.updated || 0, lesson: d.lesson || '', passed: !!d.passed, names: d.names || {}, rows: (d.rows || []).map(P.normRow), synced: true };
  }
  var busy = {}, again = {}, timers = {};
  function queueSync(id) {
    if (!S.db) return;
    clearTimeout(timers[id]);
    timers[id] = setTimeout(function () { syncNow(id); }, 1200);
  }
  function syncNow(id) {
    var p = S.programs[id];
    if (!S.db || !p) return;
    if (busy[id]) { again[id] = true; return; }
    busy[id] = true;
    var stamp = p.updated;
    setSync('saving');
    S.db.doc('programs/' + id).set(toDoc(p)).then(function () {
      if (S.programs[id] && S.programs[id].updated === stamp) S.programs[id].synced = true;
      saveLocal(); setSync('ok');
    }, function () { setSync('local'); }).then(function () {
      busy[id] = false;
      if (again[id]) { again[id] = false; syncNow(id); }
    });
  }
  function setSync(s) {
    S.sync = s;
    var el = document.getElementById('sync');
    if (el) { el.className = 'sync ' + s; el.textContent = { wait: '불러오는 중', ok: '저장됨', saving: '저장 중', local: '이 기기에만 저장됨', off: '이 기기에만 저장됨' }[s]; }
  }
  function touch(p) { p.updated = Date.now(); p.synced = false; saveLocal(); queueSync(p.id); }

  function mergeRemote(snap) {
    var remote = {};
    snap.docs.forEach(function (d) { if (d.exists) remote[d.id] = d.data(); });
    Object.keys(remote).forEach(function (id) {
      var r = remote[id], l = S.programs[id];
      if (!l || (r.updated || 0) > (l.updated || 0)) { S.programs[id] = fromDoc(id, r); if (id === S.curId) { S.undo = []; S.redo = []; } }
      else if ((l.updated || 0) > (r.updated || 0)) { l.synced = false; queueSync(id); }
      else l.synced = true;
    });
    Object.keys(S.programs).forEach(function (id) {
      if (remote[id]) return;
      if (S.programs[id].synced) { if (!snap.metadata || !snap.metadata.fromCache) delete S.programs[id]; }
      else queueSync(id);
    });
    if (!S.programs[S.curId]) S.curId = Object.keys(S.programs)[0] || null;
    saveLocal();
  }
  function initDb() {
    var done = false;
    function finish() { if (done) return; done = true; S.loaded = true; ensureProgram(); if (S.sync === 'wait') setSync('off'); if (!S.run) render(); }
    setTimeout(finish, 10000);
    if (!(window.claude && typeof window.claude.use === 'function')) {
      var first = !Object.keys(S.programs).length;
      var gl = fetch('lessons.json').then(function (r) { return r.json(); }).then(function (L) { S.lessons = L; }).catch(function () { });
      var gp = first ? fetch('programs.json').then(function (r) { return r.json(); }).then(function (D) {
        Object.keys(D).forEach(function (id) { S.programs[id] = fromDoc(id, D[id]); });
        var ids = Object.keys(S.programs).sort(function (a, b) { return (S.programs[b].updated || 0) - (S.programs[a].updated || 0); });
        S.curId = ids[0] || null;
      }).catch(function () { }) : Promise.resolve();
      Promise.all([gl, gp]).then(function () { saveLocal(); setSync('off'); finish(); });
      return;
    }
    window.claude.use('db').then(function (db) {
      if (!db) { setSync('off'); return finish(); }
      S.db = db;
      db.collection('lessons').onSnapshot(function (snap) {
        if (snap.metadata && snap.metadata.fromCache && !snap.size) return;
        var L = {};
        snap.docs.forEach(function (d) { if (d.exists) L[d.id] = JSON.parse(JSON.stringify(d.data())); });
        S.lessons = L; saveLocal();
        if (!S.run) render();
      }, function () { });
      return db.collection('programs').get().then(function (snap) { mergeRemote(snap); setSync('ok'); finish(); });
    }).catch(function () { setSync('off'); finish(); });
  }

  /* ---------- programs ---------- */
  function newProgram(name, lessonId, rows, names) {
    var p = { id: uid(), name: name, updated: Date.now(), lesson: lessonId || '', names: names || {}, rows: (rows || []).map(P.normRow), synced: false };
    while (p.rows.length < 8) p.rows.push(emptyRow());
    S.programs[p.id] = p;
    return p;
  }
  function ensureProgram() {
    if (Object.keys(S.programs).length) { if (!cur()) S.curId = Object.keys(S.programs)[0]; return; }
    var p = newProgram('자기유지 회로 (예제)', '', ['X0, |/X1, @Y40', 'Y40'], { X0: '기동 버튼', X1: '정지 버튼', Y40: '모터' });
    S.curId = p.id; saveLocal(); queueSync(p.id);
  }
  function openProgram(id) { stopRun(); S.grade = null; S.ansAsk = null; S.curId = id; S.undo = []; S.redo = []; S.sel = null; S.tab = 'ladder'; saveLocal(); render(); }
  function edit(fn) {
    var p = cur(); if (!p) return;
    S.undo.push(JSON.stringify(p.rows)); if (S.undo.length > 100) S.undo.shift();
    S.redo = []; S.grade = null;
    fn(p); touch(p); render();
  }
  function setBody(p, r, c, b) { p.rows[r][c] = (hasV(p.rows[r][c]) ? '|' : '') + b; }
  function autofill(p, r) {
    var last = -1, i;
    for (i = 0; i < N; i++) if (body(p.rows[r][i]) !== '') last = i;
    if (last >= 0) for (i = last + 1; i < N; i++) if (body(p.rows[r][i]) === '') setBody(p, r, i, '-');
  }

  /* ---------- drawing ---------- */
  function cellSvg(cell, pl, pr, cond) {
    var w = function (on, x1, x2) { return '<line class="w' + (on ? ' on' : '') + '" x1="' + x1 + '" y1="36" x2="' + x2 + '" y2="36"/>'; };
    if (!cell.t) return '';
    if (cell.t === 'h') return w(pr, 0, 68);
    if (cell.err) return w(pl, 0, 14) + w(false, 54, 68) + '<rect class="bad" x="14" y="24" width="40" height="24" rx="3"/><text class="lb bad" x="34" y="16">' + esc(cell.label || cell.body) + '</text><text class="lb bad" x="34" y="41">?</text>';
    if (cell.t === 'cmp') {
      return w(pl, 0, 3) + w(pr, 65, 68) + '<rect class="s box' + (cond ? ' cf' : '') + '" x="3" y="24" width="62" height="24" rx="2"/>' +
        '<text class="lb sm" x="34" y="40">' + esc(cell.s1.key + cell.op + cell.s2.key) + '</text>';
    }
    var h = w(pl, 0, 22) + w(pr, 46, 68);
    if (cond) h += '<rect class="cf" x="23" y="25" width="22" height="22"/>';
    h += '<line class="s" x1="22" y1="24" x2="22" y2="48"/><line class="s" x1="46" y1="24" x2="46" y2="48"/>';
    if (cell.t === 'b') h += '<line class="s" x1="27" y1="46" x2="41" y2="26"/>';
    if (cell.t === 'p') h += '<path class="s thin" d="M34 45V28M29 33l5-6 5 6"/>';
    if (cell.t === 'f') h += '<path class="s thin" d="M34 27v17M29 39l5 6 5-6"/>';
    return h + '<text class="lb" x="34" y="16">' + esc(cell.dev.key) + '</text>';
  }
  function outSvg(o, pw, st) {
    if (!o) return '';
    var w = function (on, x1, x2) { return '<line class="w' + (on ? ' on' : '') + '" x1="' + x1 + '" y1="36" x2="' + x2 + '" y2="36"/>'; };
    var h = w(pw, 0, 16) + w(false, 134, 150), sub = '';
    if (o.err) return h + '<rect class="bad" x="16" y="24" width="118" height="24" rx="3"/><text class="lb bad" x="75" y="40">' + esc(o.text) + ' ?</text>';
    if (o.kind === 'coil') {
      if (pw) h += '<rect class="cf" x="22" y="25" width="106" height="22" rx="10"/>';
      h += '<path class="s" d="M26 24Q14 36 26 48M124 24Q136 36 124 48"/>';
      if (st && (o.dev.p === 'T' || o.dev.p === 'C')) sub = (st.words[o.dev.key] || 0) + ' / ' + (o.k.p === 'K' ? o.k.n : (st.words[o.k.key] || 0));
    } else {
      h += '<rect class="s box' + (pw ? ' cf' : '') + '" x="16" y="24" width="118" height="24" rx="2"/>';
      if (st) { var d = o.a[o.a.length - 1]; if (d && d.p === 'D') sub = d.key + ' = ' + (st.words[d.key] || 0); else if (d && d.p === 'C') sub = d.key + ' = ' + (st.words[d.key] || 0); }
    }
    h += '<text class="lb" x="75" y="40">' + esc(o.text) + '</text>';
    if (sub) h += '<text class="lb val" x="75" y="57">' + esc(sub) + '</text>';
    return h;
  }
  function gridHtml(rows, o) {
    o = o || {};
    var comp = o.comp || P.compile(rows), st = o.st || null, h = '<div class="lad' + (o.ro ? ' ro' : '') + '">';
    var last = o.upto != null ? Math.min(o.upto, rows.length - 1) : rows.length - 1;
    for (var r = 0; r <= last; r++) {
      var row = comp.rows[r], Pr = st && st.P[r] || null, Cr = st && st.cond[r] || null;
      var cls = 'lrow';
      if (o.from != null) cls += (r >= o.from && r <= o.to) ? ' hi' : ' dim';
      h += '<div class="' + cls + '"><div class="no">' + (r + 1) + '</div>';
      for (var c = 0; c <= N; c++) {
        var isSel = o.sel && o.sel.r === r && o.sel.c === c;
        var vline = row.v[c] && r < last ? '<i class="vl' + (Pr && Pr[c] ? ' on' : '') + '"></i>' : '';
        if (c < N) {
          h += '<div class="cell' + (isSel ? ' sel' : '') + '" data-r="' + r + '" data-c="' + c + '">' + vline +
            '<svg viewBox="0 0 68 58" aria-hidden="true">' + cellSvg(row.cells[c], Pr && Pr[c], Pr && Pr[c + 1], Cr && Cr[c]) + '</svg></div>';
        } else {
          h += '<div class="cell out' + (isSel ? ' sel' : '') + '" data-r="' + r + '" data-c="' + N + '">' + vline +
            '<svg viewBox="0 0 150 58" aria-hidden="true">' + outSvg(row.out, st && st.on[r], st) + '</svg></div>';
        }
      }
      h += '</div>';
    }
    return h + '</div>';
  }

  var TOOLS = [
    ['sel', '선택', '<path class="s thin" d="M8 3l10 9-5 1 3 6-2 1-3-6-3 3z"/>'],
    ['a', 'a접점', '<path class="s" d="M0 11h8M18 11h8M8 4v14M18 4v14"/>'],
    ['b', 'b접점', '<path class="s" d="M0 11h8M18 11h8M8 4v14M18 4v14M10 17l6-12"/>'],
    ['p', '상승', '<path class="s" d="M0 11h8M18 11h8M8 4v14M18 4v14"/><path class="s thin" d="M13 17V6M10 9l3-4 3 4"/>'],
    ['f', '하강', '<path class="s" d="M0 11h8M18 11h8M8 4v14M18 4v14"/><path class="s thin" d="M13 5v11M10 13l3 4 3-4"/>'],
    ['cmp', '비교', '<rect class="s thin" x="2" y="4" width="22" height="14" rx="1"/><path class="s thin" d="M9 9h8M9 13h8"/>'],
    ['h', '가로선', '<path class="s" d="M1 11h24"/>'],
    ['v', '세로선', '<path class="s" d="M13 1v20"/>'],
    ['coil', '코일', '<path class="s" d="M0 11h5M21 11h5M9 4Q3 11 9 18M17 4Q23 11 17 18"/>'],
    ['ins', '명령', '<path class="s" d="M0 11h4M22 11h4"/><rect class="s" x="4" y="4" width="18" height="14" rx="1"/>'],
    ['del', '지우개', '<path class="s thin" d="M5 17h16M9 17l-4-4 9-9 6 6-7 7"/>']
  ];

  var KEYS = { a: 'F5', b: 'F6', p: 'sF7', f: 'sF8', h: 'F9', v: 'sF9', coil: 'F7', ins: 'F8', del: 'Del' };

  /* ---------- views ---------- */
  function render() {
    document.querySelectorAll('[data-tab]').forEach(function (b) { b.setAttribute('aria-selected', b.dataset.tab === S.tab ? 'true' : 'false'); });
    var p = cur();
    document.getElementById('pname').textContent = S.tab === 'ladder' && p ? p.name : '';
    setSync(S.sync);
    if (S.tab === 'ladder') view.innerHTML = ladderView();
    else if (S.tab === 'programs') view.innerHTML = programsView();
    else if (S.tab === 'lessons') view.innerHTML = lessonsView();
    else if (S.tab === 'exams') view.innerHTML = examsView();
    else view.innerHTML = helpView();
    showToast(); fit();
    var g = document.getElementById('grid'); if (g) g.setAttribute('data-ink', 'g');
    if (window.INK) window.INK.attach(S.tab === 'ladder' && S.curId ? 'p-' + S.curId : 'tab-' + S.tab);
  }
  function fit() {
    document.querySelectorAll('.scroll').forEach(function (sc) {
      var lad = sc.firstElementChild;
      if (!lad || !lad.classList.contains('lad')) return;
      lad.style.zoom = Math.max(0.62, Math.min(1, (sc.clientWidth - 14) / 724));
    });
  }
  window.addEventListener('resize', fit);
  function showToast() {
    var t = document.getElementById('toast');
    t.textContent = S.toast; t.hidden = !S.toast;
  }
  function toast(m) {
    S.toast = m; showToast();
    clearTimeout(toast.t); toast.t = setTimeout(function () { S.toast = ''; showToast(); }, 3200);
  }

  function lessonHtml(p) {
    var L = p && p.lesson && S.lessons[p.lesson];
    if (!L) return '';
    var steps = L.steps || [], k = Math.max(0, Math.min(S.steps[p.lesson] || 0, steps.length - 1)), s = steps[k];
    var h = '<section class="lesson"><details class="task"' + (S.taskOpen ? ' open' : '') + '><summary><span class="eyebrow">' + esc(L.date || '') + (L.kind === 'exam' ? '' : ' 과제') + '</span><b>' + esc(L.title) + '</b></summary>';
    if (L.intro) h += '<p>' + esc(L.intro) + '</p>';
    if (L.conditions && L.conditions.length) h += '<ol class="cond">' + L.conditions.map(function (c) { return '<li>' + esc(c) + '</li>'; }).join('') + '</ol>';
    h += chartHtml(L);
    if (L.io && L.io.length) h += '<div class="iotab">' + L.io.map(function (i) { return '<span><code>' + esc(i.d) + '</code>' + esc(i.n) + '</span>'; }).join('') + '</div>';
    h += '</details>';
    if (L.kind === 'exam') return h + examPanel(p, L) + '</section>';
    h += explainHtml(L);
    if (s) {
      h += '<div class="guide"><div class="ghead"><span class="eyebrow">따라하기 ' + (k + 1) + ' / ' + steps.length + '</span><b>' + esc(s.t) + '</b></div><p>' + esc(s.e) + '</p>' +
        '<div class="scroll ref">' + gridHtml((L.rows || []).map(P.normRow), { ro: true, upto: s.to, from: s.from, to: s.to }) + '</div>' +
        '<div class="gbtn"><button class="btn" data-act="step" data-d="-1"' + (k === 0 ? ' disabled' : '') + '>이전</button>' +
        '<button class="btn pri" data-act="step" data-d="1"' + (k >= steps.length - 1 ? ' disabled' : '') + '>다음 단계</button>' +
        '<button class="btn" data-act="ref-run">정답 돌려보기</button>' + nextBtn(p.lesson, k >= steps.length - 1) + '</div></div>';
    }
    return h + '</section>';
  }

  /* Timing chart: simulate the reference ladder with L.chart.s (inputs) and draw L.chart.show signals. */
  function chartData(L) {
    var c = L.chart, prog = P.compile((L.rows || []).map(P.normRow)), st = P.createState();
    var show = c.show.map(function (k) { return P.parseDev(k); }), rows = show.map(function () { return []; }), t = 0;
    function sample() { show.forEach(function (d, i) { rows[i].push(P.bitVal(st, d) ? 1 : 0); }); }
    sample();
    String(c.s).trim().split(/\s+/).forEach(function (tok) {
      var m;
      if (/^\d+$/.test(tok)) { for (var i = 0; i < +tok / 10; i++) { P.scan(prog, st, 10); t += 10; if (t % 100 === 0) sample(); } }
      else if ((m = /^([A-Z]+[0-9A-F]*)=([01])$/.exec(tok))) { var d = P.parseDev(m[1]); st.bits[d.key] = m[2] === '1'; }
    });
    return { rows: rows, n: rows[0].length, show: c.show };
  }
  function chartHtml(L) {
    if (!L.chart || !L.chart.show || !L.rows) return '';
    var D; try { D = chartData(L); } catch (e) { return ''; }
    var names = ioNames(L), PX = L.chart.px || 6, LW = 52, RH = 46, W = LW + (D.n - 1) * PX + 12, H = D.rows.length * RH + 22;
    var g = '';
    for (var s = 0; s * 10 < D.n; s++) {
      var x = LW + s * 10 * PX;
      g += '<line x1="' + x + '" y1="4" x2="' + x + '" y2="' + (H - 18) + '" class="tg"/>';
      if (s % (PX >= 6 ? 1 : 2) === 0) g += '<text x="' + x + '" y="' + (H - 5) + '" class="tl">' + s + '</text>';
    }
    D.rows.forEach(function (r, i) {
      var y0 = i * RH + 36, y1 = i * RH + 14, pts = [], k;
      for (k = 0; k < r.length; k++) {
        var x = LW + k * PX, y = r[k] ? y1 : y0;
        if (k && r[k] !== r[k - 1]) pts.push(x + ',' + (r[k - 1] ? y1 : y0));
        pts.push(x + ',' + y);
      }
      var key = D.show[i], isOut = /^Y/.test(key);
      g += '<text x="4" y="' + (y0 - 4) + '" class="sl">' + key + '</text>';
      if (names[P.parseDev(key).key]) g += '<text x="4" y="' + (y0 + 8) + '" class="sn">' + esc(names[P.parseDev(key).key]).slice(0, 6) + '</text>';
      g += '<polyline points="' + pts.join(' ') + '" class="wv' + (isOut ? ' out' : '') + '"/>';
      for (k = 0; k < r.length; k++) {
        if (r[k] && (k === 0 || !r[k - 1])) {
          var e = k; while (e < r.length && r[e]) e++;
          var len = (e - k) / 10;
          if (e < r.length && len >= 0.3) g += '<text x="' + (LW + (k + e) / 2 * PX) + '" y="' + (y1 - 3) + '" class="dl">' + (len < 1 ? Math.round(len * 10) / 10 : Math.round(len * 2) / 2) + 's</text>';
        }
      }
    });
    return '<div class="tchart"><span class="eyebrow">타임차트 · 가로 눈금 1초</span><div class="scroll"><svg width="' + W + '" height="' + H + '" viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="타임차트">' + g + '</svg></div></div>';
  }
  function explainHtml(L) {
    if (!(L.roles && L.roles.length) && !(L.flow && L.flow.length) && !L.key) return '';
    var h = '<details class="task explain"' + (S.explainOpen === false ? '' : ' open') + '><summary><span class="eyebrow">설명</span><b>이 회로 이해하기</b></summary>';
    if (L.key) h += '<p class="keyline">' + esc(L.key) + '</p>';
    if (L.roles && L.roles.length) h += '<h4 class="xh">누가 무슨 일을 하나</h4><dl class="roles">' + L.roles.map(function (r) { return '<dt><code>' + esc(r.d) + '</code></dt><dd>' + esc(r.n) + '</dd>'; }).join('') + '</dl>';
    if (L.flow && L.flow.length) h += '<h4 class="xh">순서대로 따라가 보기</h4><ol class="flow">' + L.flow.map(function (f) { return '<li>' + esc(f) + '</li>'; }).join('') + '</ol>';
    return h + '</details>';
  }
  function nextBtn(id, last) {
    var L = S.lessons[id]; if (!last || !L || !L.ch) return '';
    var ids = Object.keys(S.lessons).filter(function (k) { return S.lessons[k].kind !== 'exam' && S.lessons[k].ch; }).sort(function (x, y) { var A = S.lessons[x], B = S.lessons[y]; return (A.ch - B.ch) || (A.step - B.step); });
    var n = ids[ids.indexOf(id) + 1];
    return n ? '<button class="btn pri" data-act="practice" data-id="' + n + '">다음: ' + S.lessons[n].ch + '-' + S.lessons[n].step + ' ' + esc(S.lessons[n].title) + '</button>' : '';
  }
  function ioNames(L, withRoles) {
    var names = {};
    if (withRoles) (L.roles || []).forEach(function (i) { var d = P.parseDev(i.d); if (d) names[d.key] = i.n; });
    (L.io || []).forEach(function (i) { var d = P.parseDev(i.d); if (d) names[d.key] = i.n; });
    return names;
  }
  function examPanel(p, L) {
    var g = S.grade && S.grade.id === p.id ? S.grade : null;
    var h = '<div class="guide"><div class="ghead"><span class="eyebrow">시험 모드</span><b>조건만 보고 아래에 래더를 그리세요</b></div>' +
      '<p>입출력 번호는 위 표와 똑같이 써야 채점돼요. 내부 릴레이(M), 타이머(T), 카운터(C), D 번호는 자유예요.</p>' +
      '<div class="gbtn"><button class="btn pri" data-act="grade">채점하기</button>' +
      '<button class="btn" data-act="ans">' + (S.showAns[p.id] ? '정답 숨기기' : (S.ansAsk === p.id ? '정말 볼까요? 한 번 더 누르기' : '정답 보기')) + '</button>' +
      (S.showAns[p.id] ? '<button class="btn" data-act="ref-run">정답 돌려보기</button>' : '') + '</div>';
    if (g) {
      if (g.err) h += '<ul class="checks"><li class="err">' + esc(g.err) + '</li></ul>';
      else {
        var okN = g.res.filter(function (r) { return r.ok; }).length;
        h += '<p class="score ' + (okN === g.res.length ? 'pass' : 'fail') + '">' + (okN === g.res.length ? '합격' : '불합격') + ' · ' + okN + ' / ' + g.res.length + ' 통과</p><ul class="tests">' +
          g.res.map(function (r) { return '<li class="' + (r.ok ? 'ok' : 'ng') + '"><b>' + (r.ok ? '통과' : '실패') + '</b><span>' + esc(r.n) + (r.ok ? '' : '<em>' + esc(r.msg) + '</em>') + '</span></li>'; }).join('') + '</ul>';
      }
    } else if (p.passed) h += '<p class="score pass">이전에 합격한 문제예요</p>';
    if (S.showAns[p.id]) h += '<div class="scroll ref">' + gridHtml((L.rows || []).map(P.normRow), { ro: true }) + '</div>' + (L.note ? '<p>' + esc(L.note) + '</p>' : '');
    h += '</div>';
    if (S.showAns[p.id]) h += explainHtml(L);
    return h;
  }
  function gradeNow(p, L) {
    var comp = P.compile(p.rows), errs = P.check(comp).filter(function (m) { return m.level === 'err'; });
    if (errs.length) return { id: p.id, err: '빨간 오류를 먼저 고쳐주세요: ' + errs[0].m };
    var names = ioNames(L);
    var res = (L.tests || []).map(function (t) {
      var r = P.runTest(comp, t.s), msg = '';
      if (!r.ok) {
        var nm = (names[r.dev] ? names[r.dev] + '(' + r.dev + ')' : r.dev), at = (r.t / 1000).toFixed(1) + '초 시점: ';
        if (r.blink) msg = at + nm + '이(가) 깜빡여야 하는데 계속 ' + (r.stuck ? 'ON' : 'OFF') + '이에요';
        else if (r.word) msg = at + nm + ' 값이 ' + r.want + '이어야 하는데 ' + r.got + '이에요';
        else msg = at + nm + '이(가) ' + (r.want ? 'ON' : 'OFF') + '이어야 하는데 ' + (r.want ? 'OFF' : 'ON') + '이에요';
      }
      return { n: t.n, ok: r.ok, msg: msg };
    });
    return { id: p.id, res: res };
  }
  function examsView() {
    var ids = Object.keys(S.lessons).filter(function (k) { return S.lessons[k].kind === 'exam'; });
    var h = '<div class="listhead"><h2>시험</h2>' + (ids.length ? '<button class="btn pri" data-act="random">랜덤 출제</button>' : '') + '</div>';
    if (!ids.length) return h + '<p class="empty">아직 시험 문제가 없어요.</p>';
    h += '<p class="tip">조건만 보고 래더를 그린 뒤 채점하기를 누르면, 조건마다 입력을 넣어 보고 출력이 맞는지 자동으로 확인해요.</p>';
    var g = byCh(ids);
    Object.keys(g).sort(function (x, y) { return x - y; }).forEach(function (c) { h += chHead(c) + '<ul class="cards">'; g[c].forEach(function (id) {
      var L = S.lessons[id], mine = Object.keys(S.programs).filter(function (k) { return S.programs[k].lesson === id; })[0], pass = mine && S.programs[mine].passed;
      h += '<li class="card' + (pass ? ' cur' : '') + '"><div class="cmain"><span class="eyebrow">' + esc(L.date || '') + (pass ? ' · 합격' : '') + '</span><b>' + esc(L.title) + '</b><span class="meta">' + esc(L.intro || '') + '</span>' +
        (L.tags ? '<span class="tags">' + L.tags.map(function (t) { return '<i>' + esc(t) + '</i>'; }).join('') + '</span>' : '') + '</div><div class="cbtn">' +
        '<button class="btn pri" data-act="practice" data-id="' + id + '">' + (mine ? '이어서 풀기' : '시험 보기') + '</button>' +
        (mine ? '<button class="btn" data-act="retry" data-id="' + id + '">새로 풀기</button>' : '') + '</div></li>';
    }); h += '</ul>'; });
    return h;
  }

  function ladderView() {
    var p = cur();
    if (!p) return '<p class="empty">' + (S.loaded ? '프로그램이 없어요.' : '불러오는 중…') + '</p>';
    if (S.run) return runView();
    var comp = P.compile(p.rows), msgs = P.check(comp);
    var h = lessonHtml(p);
    if (p.lesson && S.lessons[p.lesson]) h += '<h2 class="mine">내 래더</h2>';
    h += '<div class="bar"><div class="tools" role="toolbar" aria-label="도구">' + TOOLS.map(function (t) {
      return '<button class="tool" data-tool="' + t[0] + '" aria-pressed="' + (S.tool === t[0]) + '"><svg viewBox="0 0 26 22" aria-hidden="true">' + t[2] + '</svg><span>' + t[1] + '</span><small>' + (KEYS[t[0]] || '&nbsp;') + '</small></button>';
    }).join('') + '</div><div class="ops">' +
      '<button class="btn" data-act="undo"' + (S.undo.length ? '' : ' disabled') + '>실행취소</button>' +
      '<button class="btn" data-act="redo"' + (S.redo.length ? '' : ' disabled') + '>다시실행</button>' +
      '<button class="btn" data-act="row-ins">행 삽입</button><button class="btn" data-act="row-add">행 추가</button><button class="btn" data-act="row-del">행 삭제</button>' +
      '<button class="btn run" data-act="run">▶ 시뮬레이션</button></div></div>';
    h += '<div class="scroll sheet" id="grid">' + gridHtml(p.rows, { comp: comp, sel: S.sel }) + '</div>';
    h += '<p class="tip">' + toolTip() + '</p>';
    if (msgs.length) h += '<ul class="checks">' + msgs.map(function (m) { return '<li class="' + m.level + '">' + esc(m.m) + '</li>'; }).join('') + '</ul>';
    return h;
  }
  function toolTip() {
    switch (S.tool) {
      case 'sel': return '칸을 눌러 선택하고, 한 번 더 누르면 수정해요. 행 삽입과 삭제는 선택한 행에 적용돼요.';
      case 'h': return '칸을 누르면 가로선을 놓거나 지워요.';
      case 'v': return '누른 칸의 왼쪽 모서리에서 아래 행으로 세로선을 놓거나 지워요. OR 회로를 묶을 때 써요.';
      case 'coil': return '행 아무 곳이나 누르면 그 행 맨 오른쪽에 코일을 놓아요. 타이머는 T0 K30, 카운터는 C0 K5.';
      case 'ins': return '행을 누르고 SET M0, RST C0, MOV K5 D0, MC N0 M100, MCR N0처럼 입력해요.';
      case 'del': return '누른 칸의 접점, 선, 출력을 지워요. 빈 칸을 누르면 세로선을 지워요.';
      default: return '놓을 칸을 누르고 디바이스 번호를 입력해요.';
    }
  }

  function nameOf(run, key) { return run.names[key] || ''; }
  function runView() {
    var run = S.run, d = run.dev, h = '';
    h += '<section class="sim"><div class="simbar"><span class="led' + (run.paused ? ' paused' : '') + '"></span><b>' + (run.paused ? '일시정지' : 'RUN') + '</b>' +
      '<span class="clock"><span id="simt">0.0</span> s</span>' + (run.ref ? '<span class="refnote">정답 래더 실행 중</span>' : '') +
      '<span class="grow"></span><button class="btn" data-act="pause">' + (run.paused ? '계속' : '일시정지') + '</button>' +
      (run.paused ? '<button class="btn" data-act="scan1">1스캔</button>' : '') +
      '<button class="btn stop" data-act="stop">■ 정지</button></div>';
    h += '<div class="iogrid"><div class="grp"><h3>입력 <small>누르는 동안 ON, 고정을 누르면 계속 ON</small></h3><div class="xs">';
    if (!d.X.length) h += '<p class="none">X 입력이 없어요</p>';
    d.X.forEach(function (x) {
      h += '<div class="xin"><button class="xb" data-x="' + x.key + '"><code>' + x.key + '</code><span>' + esc(nameOf(run, x.key)) + '</span></button>' +
        '<button class="latch" data-latch="' + x.key + '" aria-pressed="' + !!run.latch[x.key] + '">고정</button></div>';
    });
    h += '</div></div><div class="grp"><h3>출력</h3><div class="ys">';
    if (!d.Y.length) h += '<p class="none">Y 출력이 없어요</p>';
    d.Y.forEach(function (y) { h += '<div class="lamp" data-bit="' + y.key + '"><i></i><code>' + y.key + '</code><span>' + esc(nameOf(run, y.key)) + '</span></div>'; });
    h += '</div></div>';
    if (d.M.length || d.T.length || d.C.length || d.D.length) {
      h += '<div class="grp wide"><h3>내부 디바이스</h3><div class="regs">';
      d.M.forEach(function (m) { h += '<span class="chip" data-bit="' + m.key + '"><code>' + m.key + '</code></span>'; });
      d.T.concat(d.C).forEach(function (t) {
        h += '<span class="chip reg" data-bit="' + t.key + '"><code>' + t.key + '</code><b data-word="' + t.key + '">0</b>' + (t.k ? '<em>/ ' + (t.k.p === 'K' ? t.k.n : t.k.key) + '</em>' : '') + '</span>';
      });
      d.D.forEach(function (x) { h += '<span class="chip reg"><code>' + x.key + '</code><b data-word="' + x.key + '">0</b><em data-hex="' + x.key + '">H0000</em><em class="bin" data-bin="' + x.key + '">0000 0000 0000 0000</em></span>'; });
      h += '</div></div>';
    }
    h += '</div></section><div class="scroll sheet mon" id="grid"></div>';
    return h;
  }
  function drawRun() {
    var run = S.run; if (!run) return;
    var g = document.getElementById('grid'); if (!g) return;
    var html = gridHtml(run.rows, { comp: run.comp, st: run.st, ro: true });
    if (html !== run.lastHtml) { g.innerHTML = html; run.lastHtml = html; fit(); }
    var st = run.st, t = document.getElementById('simt');
    if (t) t.textContent = (st.t / 1000).toFixed(1);
    view.querySelectorAll('[data-bit]').forEach(function (el) { el.classList.toggle('on', P.bitVal(st, P.parseDev(el.dataset.bit))); });
    view.querySelectorAll('[data-word]').forEach(function (el) { var v = String(st.words[el.dataset.word] || 0); if (el.textContent !== v) el.textContent = v; });
    view.querySelectorAll('[data-bin]').forEach(function (el) { var v = ((st.words[el.dataset.bin] || 0) & 0xFFFF).toString(2).padStart(16, '0').replace(/(\d{4})(?=\d)/g, '$1 '); if (el.textContent !== v) el.textContent = v; });
    view.querySelectorAll('[data-hex]').forEach(function (el) { var v = 'H' + (((st.words[el.dataset.hex] || 0) & 0xFFFF).toString(16).toUpperCase().padStart(4, '0')); if (el.textContent !== v) el.textContent = v; });
    view.querySelectorAll('.xb').forEach(function (el) { el.classList.toggle('on', !!st.bits[el.dataset.x]); });
  }
  function applyInputs() {
    var run = S.run;
    run.dev.X.forEach(function (x) { run.st.bits[x.key] = !!(run.press[x.key] || run.latch[x.key]); });
  }
  function tick(ts) {
    var run = S.run; if (!run) return;
    if (!run.paused) {
      run.acc += Math.min(ts - run.last, 250);
      while (run.acc >= 10) { applyInputs(); P.scan(run.comp, run.st, 10); run.acc -= 10; }
    }
    run.last = ts;
    if (ts - run.drawn > 60) { run.drawn = ts; drawRun(); }
    run.raf = requestAnimationFrame(tick);
  }
  function startRun(rows, names, ref) {
    var comp = P.compile(rows), errs = P.check(comp).filter(function (m) { return m.level === 'err'; });
    if (errs.length) { toast('빨간 오류를 먼저 고쳐주세요: ' + errs[0].m); return; }
    S.run = { rows: rows, comp: comp, st: P.createState(), dev: P.devices(comp), names: names || {}, ref: !!ref, press: {}, latch: {}, paused: false, acc: 0, last: performance.now(), drawn: 0, lastHtml: '' };
    render(); drawRun();
    S.run.raf = requestAnimationFrame(tick);
  }
  function stopRun() { if (S.run) { cancelAnimationFrame(S.run.raf); S.run = null; } }

  function fmtDate(ms) { var d = new Date(ms); return (d.getMonth() + 1) + '월 ' + d.getDate() + '일'; }
  function programsView() {
    var ids = Object.keys(S.programs).sort(function (a, b) { return S.programs[b].updated - S.programs[a].updated; });
    var h = '<div class="listhead"><h2>내 프로그램</h2><button class="btn pri" data-act="new">+ 새 프로그램</button></div><ul class="cards">';
    ids.forEach(function (id) {
      var p = S.programs[id], used = p.rows.filter(function (r) { return r.some(function (t) { return t !== ''; }); }).length;
      h += '<li class="card' + (id === S.curId ? ' cur' : '') + '"><div class="cmain"><b>' + esc(p.name) + '</b><span class="meta">' + fmtDate(p.updated) + ' 수정 · ' + used + '행' +
        (p.lesson && S.lessons[p.lesson] ? ' · 과제 연습' : '') + '</span></div><div class="cbtn">' +
        '<button class="btn pri" data-act="open" data-id="' + id + '">열기</button><button class="btn" data-act="rename" data-id="' + id + '">이름</button>' +
        '<button class="btn" data-act="dup" data-id="' + id + '">복제</button>' +
        '<button class="btn danger" data-act="delp" data-id="' + id + '">' + (S.confirmDel === id ? '정말 삭제' : '삭제') + '</button></div></li>';
    });
    return h + '</ul>';
  }
  var CH = {
    1: ['접점과 자기유지', 'a접점, b접점, 버튼 떼도 유지되는 회로'],
    2: ['상승·하강 펄스', '누르는 순간, 떼는 순간 한 번만'],
    3: ['타이머', 'ON 딜레이, OFF 딜레이, 깜빡이, 순서대로 켜기'],
    4: ['카운터', '횟수 세고 RST로 지우기'],
    5: ['MC / MCR', '여러 줄을 한꺼번에 살리고 끊기'],
    6: ['MOV와 비교', '숫자 넣기, 숫자 보고 판단하기'],
    7: ['산술과 변환', '+ - × ÷, BMOV, FMOV, BCD'],
    8: ['타임차트 응용', '수업 문제, 지금까지 배운 것 섞기']
  };
  function byCh(ids) {
    var g = {};
    ids.forEach(function (id) { var c = S.lessons[id].ch || 99; (g[c] = g[c] || []).push(id); });
    Object.keys(g).forEach(function (c) { g[c].sort(function (x, y) { return (S.lessons[x].step || 0) - (S.lessons[y].step || 0) || (S.lessons[y].order || 0) - (S.lessons[x].order || 0); }); });
    return g;
  }
  function chHead(c) {
    var t = CH[c];
    return '<div class="chhead"><span class="chno">' + (t ? 'CH ' + c : '기타') + '</span><div><b>' + (t ? esc(t[0]) : '새로 추가된 과제') + '</b>' + (t ? '<span class="meta">' + esc(t[1]) + '</span>' : '') + '</div></div>';
  }
  function lessonsView() {
    var ids = Object.keys(S.lessons).filter(function (k) { return S.lessons[k].kind !== 'exam'; });
    var h = '<div class="listhead"><h2>연습 과제</h2></div>';
    if (!ids.length) return h + '<p class="empty">아직 과제가 없어요. Claude에게 그날 과제 사진을 올리면 여기에 따라하기 연습이 추가돼요.</p>';
    h += '<p class="tip">CH 1부터 순서대로 하면 돼요. 각 챕터 끝에 같은 내용의 시험이 시험 탭에 있어요.</p>';
    var g = byCh(ids);
    Object.keys(g).sort(function (x, y) { return x - y; }).forEach(function (c) {
      h += chHead(c) + '<ul class="cards">';
      g[c].forEach(function (id) {
        var L = S.lessons[id], mine = Object.keys(S.programs).filter(function (k) { return S.programs[k].lesson === id; })[0];
        h += '<li class="card' + (mine ? ' cur' : '') + '"><div class="cmain"><span class="eyebrow">' + (L.ch ? L.ch + '-' + L.step : '') + (L.date ? ' · ' + esc(L.date) : '') + (mine ? ' · 연습함' : '') + '</span><b>' + esc(L.title) + '</b><span class="meta">' + esc(L.intro || '') + '</span>' +
          (L.tags ? '<span class="tags">' + L.tags.map(function (t) { return '<i>' + esc(t) + '</i>'; }).join('') + '</span>' : '') + '</div><div class="cbtn">' +
          '<button class="btn pri" data-act="practice" data-id="' + id + '">' + (mine ? '이어서 연습' : '연습 시작') + '</button></div></li>';
      });
      h += '</ul>';
    });
    return h;
  }
  function helpView() {
    var rows = [
      ['a접점 / b접점', 'X0', '디바이스가 ON일 때 통하는 접점 / OFF일 때 통하는 접점'],
      ['상승 / 하강 펄스', 'X0', 'OFF→ON 또는 ON→OFF로 바뀌는 순간 1스캔만 통해요'],
      ['비교', '>= D0 K5', '두 값을 비교해서 참이면 통해요. = <> > >= < <='],
      ['코일', 'Y40, M0', '조건이 ON인 동안만 ON'],
      ['타이머', 'T0 K30', '0.1초 단위. K30은 3초. 조건이 끊기면 0으로 돌아가요'],
      ['카운터', 'C0 K5', '조건이 OFF→ON 될 때마다 1씩 세고, 설정값이 되면 접점 ON. RST C0으로 지워요'],
      ['SET / RST', 'SET M0', '한 번 켜지면 RST 할 때까지 유지'],
      ['MOV / MOVP', 'MOV K5 D0', '값을 D 레지스터로 복사. P가 붙으면 상승 순간 한 번만'],
      ['INC / DEC', 'INCP D0', '1 더하기 / 빼기. P 없이 쓰면 스캔마다 계속 변해요'],
      ['MC / MCR', 'MC N0 M100', 'MC 조건이 OFF면 MCR N0까지의 회로를 모선에서 끊어요. 코일과 타이머는 꺼지고 SET, 카운터 값은 유지'],
      ['PLS / PLF', 'PLS M0', '조건의 상승 / 하강 순간 1스캔만 ON'],
      ['적산 타이머', 'ST0 K1200', '조건이 꺼져도 현재값이 남아 있다가 다시 켜지면 이어서 세는 타이머. 다 세면 접점이 계속 ON. RST ST0으로만 0이 돼요'],
      ['덧셈 / 뺄셈', '+P K10 D10', 'Ⓢ와 Ⓓ를 더해 다시 Ⓓ에. 3개를 쓰면 +P K10 D0 D10 → D10 = 10 + D0. 결과는 -32768~32767, 넘으면 반대쪽으로 돌아가요'],
      ['곱셈', '*P D0 D1 D10', 'D0 × D1 결과를 D10(아래 16비트)과 D11(위 16비트) 두 칸에 32비트로 저장. D11을 다른 데 쓰면 안 돼요'],
      ['나눗셈', '/P D0 D1 D10', '정수 나눗셈. D10에 몫, D11에 나머지. 3÷2는 1.5가 아니라 몫 1, 나머지 1'],
      ['BMOV', 'BMOVP D0 D10 K3', 'D0~D2 세 칸을 D10~D12로 한꺼번에 복사'],
      ['FMOV', 'FMOVP K0 D0 K10', '같은 값 하나를 D0~D9 열 칸에 채우기. 주로 한꺼번에 0으로 지울 때'],
      ['CML', 'CMLP D0 D1', 'D0의 비트를 전부 뒤집어(0↔1) D1에. 1의 보수'],
      ['BCD / BIN', 'BCDP D0 D1', 'BCD: 2진수 → BCD 코드(표시기 출력용, 0~9999). BIN: BCD 코드 → 2진수(디지털 스위치 입력용)'],
      ['특수 릴레이', 'SM400', 'SM400 항상 ON, SM401 항상 OFF, SM402 첫 스캔만 ON, SM410~413은 0.1, 0.2, 1, 2초 클록']
    ];
    var roles = [
      ['타이머 (T)', '<b>시간을 재는 장치.</b> 앞 조건이 ON인 동안 0.1초마다 현재값이 1씩 올라가고, 설정값(K30이면 3초)에 도달하면 T 접점이 붙어요. 조건이 끊기면 현재값이 0으로 돌아가요. 쓰임: 몇 초 뒤에 켜기(ON 딜레이), 손 뗀 뒤 몇 초 더 켜두기(OFF 딜레이), 타이머 2개로 깜빡이기, 순차 기동. 비교 접점(>= T0 K30)으로 현재값을 읽으면 타이머 하나로 여러 시점을 잡을 수 있어요.'],
      ['MC / MCR', '<b>회로 묶음의 메인 스위치.</b> MC N0 M100부터 MCR N0까지가 한 구간이에요. MC 조건이 ON이면 구간 안 회로가 평소처럼 돌고, OFF면 구간 전체가 모선에서 떨어진 것처럼 돼요. 이때 일반 코일과 타이머는 꺼지고(타이머 0), SET한 것과 카운터 값은 그대로 남아요. 쓰임: 운전준비·자동/수동 선택처럼 여러 줄을 한 번에 살리고 죽일 때. MC와 MCR의 N 번호를 꼭 맞춰야 해요.'],
      ['MOV', '<b>숫자를 옮겨 담는 명령.</b> MOV Ⓢ Ⓓ는 Ⓢ(상수 K/H 또는 D)의 값을 Ⓓ(D 레지스터)로 복사해요. 원래 값은 그대로 남아요(잘라내기 아님). Ⓓ에는 상수가 올 수 없어요. 쓰임: 타이머/카운터 설정값 바꾸기(T0 D0), 단수·모드 번호 넣기, 값 초기화(MOV K0 D0). 앞에 D가 붙으면 32비트(DMOV), 뒤에 P가 붙으면 누른 순간 한 번만 실행(MOVP).']
    ];
    return '<div class="listhead"><h2>이건 무슨 역할?</h2></div><table class="help roles"><tbody>' + roles.map(function (r) { return '<tr><th>' + r[0] + '</th><td>' + r[1] + '</td></tr>'; }).join('') + '</tbody></table>' +
      '<div class="listhead"><h2>명령어 입력법</h2></div><table class="help"><tbody>' + rows.map(function (r) {
      return '<tr><th>' + r[0] + '</th><td><code>' + r[1] + '</code></td><td>' + r[2] + '</td></tr>';
    }).join('') + '</tbody></table><p class="tip">X와 Y 번호는 16진수예요 (X1B, Y5A). 이 시뮬레이터는 1스캔을 10ms로 계산해요.</p>' +
      '<div class="listhead"><h2>키보드 단축키</h2></div><table class="help"><tbody>' + [
        ['F5 / F6', 'a접점 / b접점'], ['Shift+F5 / Shift+F6', 'a접점 / b접점 병렬(OR): 윗줄과 세로선으로 묶어서 놓기'],
        ['Shift+F7 / Shift+F8', '상승 펄스 / 하강 펄스 접점'], ['Alt+F7 / Alt+F8', '상승 / 하강 펄스 병렬(OR)'],
        ['F7', '코일 (타이머, 카운터 포함)'], ['F8', '명령 (SET, RST, MOV, MC 등)'],
        ['F9 / Ctrl+F9', '가로선 놓기 / 지우기'], ['Shift+F9 / Ctrl+F10', '세로선 놓기 / 지우기 (커서 왼쪽 모서리에서 아래로)'],
        ['방향키', '커서 이동'], ['Enter 또는 F2', '커서 칸 수정'], ['Delete', '커서 칸 지우기'],
        ['Shift+Insert / Shift+Delete', '행 삽입 / 행 삭제'], ['Ctrl+Z / Ctrl+Y', '실행취소 / 다시실행'], ['Esc', '입력창 닫기, 시뮬레이션 정지']
      ].map(function (r) { return '<tr><th><code>' + r[0] + '</code></th><td>' + r[1] + '</td></tr>'; }).join('') +
      '</tbody></table><p class="tip">GX Works 기본 키 배열을 따랐어요. 칸을 한 번 눌러 커서를 둔 뒤에 쓰면 돼요.</p>';
  }

  /* ---------- dialog ---------- */
  var dlg = document.getElementById('dlg'), dval = document.getElementById('dval'), dname = document.getElementById('dname'), D = null;
  function openDlg(cfg) {
    D = cfg;
    document.getElementById('dtitle').textContent = cfg.title;
    document.getElementById('dhint').textContent = cfg.hint || '';
    document.getElementById('dchips').innerHTML = (cfg.chips || []).map(function (c) { return '<button type="button" class="chipbtn" data-chip="' + esc(c) + '">' + esc(c) + '</button>'; }).join('');
    dval.value = cfg.value || ''; dval.placeholder = cfg.placeholder || '';
    dval.classList.toggle('raw', !!cfg.raw);
    document.getElementById('dnamewrap').hidden = !cfg.name;
    dname.value = cfg.nameValue || '';
    document.getElementById('ddel').hidden = !cfg.del;
    document.getElementById('derr').textContent = '';
    dlg.hidden = false;
    dval.focus(); dval.select();
  }
  function closeDlg() { dlg.hidden = true; D = null; }
  document.getElementById('dform').addEventListener('submit', function (e) {
    e.preventDefault(); if (!D) return;
    var v = dval.value.trim(); if (!D.raw) v = v.toUpperCase();
    var err = D.validate ? D.validate(v) : null;
    if (err) { document.getElementById('derr').textContent = err; return; }
    var cfg = D; closeDlg(); cfg.ok(v, dname.value.trim());
  });
  document.getElementById('dcancel').addEventListener('click', closeDlg);
  document.getElementById('ddel').addEventListener('click', function () { var cfg = D; closeDlg(); if (cfg && cfg.del) cfg.del(); });
  dlg.addEventListener('click', function (e) { if (e.target === dlg) closeDlg(); });
  document.getElementById('dchips').addEventListener('click', function (e) {
    var b = e.target.closest('[data-chip]'); if (!b || !D) return;
    var c = b.dataset.chip, v = dval.value.toUpperCase().trim();
    if (D.chipMode === 'prefix') dval.value = c + v.replace(/^[A-Z]+/, '');
    else if (D.chipMode === 'word') { var rest = v.split(/\s+/).slice(1).join(' '); dval.value = c + ' ' + rest; }
    else dval.value = c;
    dval.focus();
  });

  var PRE = { a: '', b: '/', p: 'P:', f: 'F:' }, TNAME = { a: 'a접점', b: 'b접점', p: '상승 펄스 접점', f: '하강 펄스 접점' };
  function setName(p, key, name) { if (name) p.names[key] = name; else delete p.names[key]; }
  function contactDlg(kind, r, c, curKey, branch) {
    var p = cur();
    openDlg({
      title: TNAME[kind] + (branch ? ' 병렬(OR)' : '') + ' · ' + (r + 1) + '행 ' + (c + 1) + '칸', hint: branch ? '윗줄과 세로선으로 묶어서 놓아요. X와 Y는 16진수예요.' : '디바이스 번호를 입력하세요. X와 Y는 16진수예요.', placeholder: 'X0',
      value: curKey || '', chips: ['X', 'Y', 'M', 'T', 'C', 'SM'], chipMode: 'prefix', name: true, nameValue: curKey ? (p.names[curKey] || '') : '',
      validate: function (v) { var pc = P.parseCell(PRE[kind] + v); return pc.t && !pc.err ? null : '접점은 X0, Y40, M0, T0, C0, SM400처럼 입력해요'; },
      ok: function (v, nm) {
        edit(function (p) {
          var d = P.parseDev(v); setBody(p, r, c, PRE[kind] + d.key); if (nm || p.names[d.key]) setName(p, d.key, nm);
          if (branch && r > 0) {
            [c, c + 1].forEach(function (x) { if (x > 0 && !hasV(p.rows[r - 1][x])) p.rows[r - 1][x] = '|' + p.rows[r - 1][x]; });
          }
          S.sel = { r: r, c: Math.min(c + 1, N) };
        });
      },
      del: curKey ? function () { edit(function (p) { setBody(p, r, c, ''); }); } : null
    });
  }
  function cmpDlg(r, c, curVal) {
    openDlg({
      title: '비교 접점 · ' + (r + 1) + '행 ' + (c + 1) + '칸', hint: '기호, 값1, 값2 순서로 띄어 써요. 예: >= D0 K5', placeholder: '= D0 K5',
      value: curVal || '= ', chips: ['=', '<>', '>', '>=', '<', '<='], chipMode: 'word',
      validate: function (v) { var pc = P.parseCell(v); return pc.t === 'cmp' && !pc.err ? null : '예: = D0 K5 (D, T, C, K만 가능)'; },
      ok: function (v) { edit(function (p) { var pc = P.parseCell(v); setBody(p, r, c, pc.op + ' ' + pc.s1.key + ' ' + pc.s2.key); }); },
      del: curVal ? function () { edit(function (p) { setBody(p, r, c, ''); }); } : null
    });
  }
  function outDlg(kind, r, curText) {
    var p = cur(), isCoil = kind === 'coil', cd = isCoil && curText ? P.parseOut('@' + curText) : null;
    openDlg({
      title: (isCoil ? '코일' : '명령') + ' · ' + (r + 1) + '행 출력',
      hint: isCoil ? '타이머는 0.1초 단위예요. T0 K30은 3초.' : 'SET M0 · MOVP K5 D0 · +P K10 D0 D10 · *P D0 D1 D10 · BMOVP D0 D10 K3 · FMOVP K0 D0 K10 · BCDP D0 D1',
      placeholder: isCoil ? 'Y40' : 'SET M0', value: curText || '',
      chips: isCoil ? ['Y40', 'M0', 'T0 K30', 'ST0 K100', 'C0 K5'] : P.CHIPS, chipMode: isCoil ? 'set' : 'word',
      name: isCoil, nameValue: cd && cd.dev ? (p.names[cd.dev.key] || '') : '',
      validate: function (v) {
        var o = P.parseOut('@' + v);
        if (!o.kind) return '값을 입력하세요';
        if (o.err) return o.err;
        if (isCoil && o.kind !== 'coil') return '명령은 명령 도구로 넣어요';
        if (!isCoil && o.kind !== 'ins') return '코일은 코일 도구로 넣어요';
        return null;
      },
      ok: function (v, nm) {
        edit(function (p) {
          var o = P.parseOut('@' + v);
          setBody(p, r, N, '@' + o.text); autofill(p, r);
          if (isCoil && (nm || p.names[o.dev.key])) setName(p, o.dev.key, nm);
        });
      },
      del: curText ? function () { edit(function (p) { setBody(p, r, N, ''); }); } : null
    });
  }
  function editAt(r, c) {
    var p = cur();
    if (c === N) { var o = P.parseOut(p.rows[r][N]); if (o.kind) outDlg(o.kind === 'ins' ? 'ins' : 'coil', r, o.text); return; }
    var pc = P.parseCell(p.rows[r][c]);
    if (pc.t === 'cmp') cmpDlg(r, c, pc.err ? pc.body : pc.op + ' ' + pc.s1.key + ' ' + pc.s2.key);
    else if (pc.t && pc.t !== 'h') contactDlg(pc.t, r, c, pc.dev ? pc.dev.key : (pc.label || ''));
  }
  function onCell(r, c) {
    var p = cur(); if (!p) return;
    var was = S.sel && S.sel.r === r && S.sel.c === c, tok = p.rows[r][c], b = body(tok);
    S.sel = { r: r, c: c };
    var t = S.tool;
    if (t === 'sel') { if (was && b && b !== '-') editAt(r, c); else render(); return; }
    if (t === 'coil' || t === 'ins') {
      var o = P.parseOut(p.rows[r][N]), same = o.kind === (t === 'ins' ? 'ins' : 'coil');
      render(); outDlg(t, r, same ? o.text : ''); return;
    }
    if (t === 'del') {
      if (b) edit(function (p) { setBody(p, r, c, ''); });
      else if (hasV(tok)) edit(function (p) { p.rows[r][c] = ''; });
      else render();
      return;
    }
    if (t === 'v') {
      if (c === 0) { render(); toast('첫 칸 왼쪽은 모선이라 세로선이 필요 없어요. 한 칸 오른쪽을 눌러보세요.'); return; }
      edit(function (p) {
        p.rows[r][c] = hasV(tok) ? b : '|' + b;
        if (r === p.rows.length - 1) p.rows.push(emptyRow());
      });
      return;
    }
    if (c === N) { render(); toast('맨 오른쪽 칸에는 코일이나 명령만 놓을 수 있어요.'); return; }
    if (t === 'h') { edit(function (p) { setBody(p, r, c, b === '-' ? '' : '-'); }); return; }
    var pc = P.parseCell(tok);
    render();
    if (t === 'cmp') cmpDlg(r, c, pc.t === 'cmp' && !pc.err ? pc.op + ' ' + pc.s1.key + ' ' + pc.s2.key : '');
    else contactDlg(t, r, c, pc.dev && 'abpf'.indexOf(pc.t) >= 0 ? pc.dev.key : '');
  }

  /* ---------- actions ---------- */
  var ACT = {
    undo: function () { var p = cur(); if (!S.undo.length) return; S.redo.push(JSON.stringify(p.rows)); p.rows = JSON.parse(S.undo.pop()); touch(p); render(); },
    redo: function () { var p = cur(); if (!S.redo.length) return; S.undo.push(JSON.stringify(p.rows)); p.rows = JSON.parse(S.redo.pop()); touch(p); render(); },
    'row-add': function () { edit(function (p) { var r = S.sel ? S.sel.r + 1 : p.rows.length; p.rows.splice(r, 0, emptyRow()); if (S.sel) S.sel = { r: r, c: S.sel.c }; }); },
    'row-ins': function () { edit(function (p) { p.rows.splice(S.sel ? S.sel.r : 0, 0, emptyRow()); }); },
    'row-del': function () {
      if (!S.sel) { toast('지울 행의 칸을 먼저 선택하세요.'); return; }
      edit(function (p) { p.rows.splice(S.sel.r, 1); if (!p.rows.length) p.rows.push(emptyRow()); S.sel = null; });
    },
    run: function () { var p = cur(); startRun(p.rows, p.names, false); },
    stop: function () { stopRun(); render(); },
    pause: function () { var run = S.run; run.paused = !run.paused; render(); run.lastHtml = ''; drawRun(); },
    scan1: function () { applyInputs(); P.scan(S.run.comp, S.run.st, 10); drawRun(); },
    step: function (el) { var p = cur(); S.steps[p.lesson] = Math.max(0, (S.steps[p.lesson] || 0) + (+el.dataset.d)); saveLocal(); render(); },
    grade: function () {
      var p = cur(), L = S.lessons[p.lesson];
      S.grade = gradeNow(p, L);
      var all = S.grade.res && S.grade.res.every(function (r) { return r.ok; });
      if (all && !p.passed) { p.passed = true; touch(p); }
      render();
    },
    ans: function () {
      var p = cur();
      if (S.showAns[p.id]) { S.showAns[p.id] = false; S.ansAsk = null; }
      else if (S.ansAsk !== p.id) S.ansAsk = p.id;
      else { S.showAns[p.id] = true; S.ansAsk = null; }
      render();
    },
    random: function () {
      var ids = Object.keys(S.lessons).filter(function (k) { return S.lessons[k].kind === 'exam'; });
      var open = ids.filter(function (id) { return !Object.keys(S.programs).some(function (k) { return S.programs[k].lesson === id && S.programs[k].passed; }); });
      var pool = open.length ? open : ids;
      if (!open.length) toast('전부 합격했어요. 합격한 문제 중에서 다시 뽑았어요.');
      ACT.practice({ dataset: { id: pool[Math.floor(Math.random() * pool.length)] } });
    },
    retry: function (el) {
      var id = el.dataset.id, L = S.lessons[id];
      Object.keys(S.programs).forEach(function (k) {
        if (S.programs[k].lesson !== id) return;
        delete S.programs[k];
        if (S.db) S.db.doc('programs/' + k).delete().catch(function () { });
      });
      var p = newProgram(L.title, id, [], ioNames(L)); touch(p); S.grade = null; openProgram(p.id); window.scrollTo(0, 0);
    },
    'ref-run': function () {
      var p = cur(), L = S.lessons[p.lesson], names = ioNames(L, true);
      startRun((L.rows || []).map(P.normRow), names, true);
      window.scrollTo(0, 0);
    },
    'new': function () {
      openDlg({ title: '새 프로그램', hint: '이름을 정하세요.', raw: true, value: fmtDate(Date.now()) + ' 연습', validate: function (v) { return v ? null : '이름을 입력하세요'; },
        ok: function (v) { var p = newProgram(v); touch(p); openProgram(p.id); } });
    },
    open: function (el) { openProgram(el.dataset.id); },
    rename: function (el) {
      var p = S.programs[el.dataset.id];
      openDlg({ title: '이름 바꾸기', raw: true, value: p.name, validate: function (v) { return v ? null : '이름을 입력하세요'; }, ok: function (v) { p.name = v; touch(p); render(); } });
    },
    dup: function (el) {
      var s = S.programs[el.dataset.id], p = newProgram(s.name + ' 복사', '', JSON.parse(JSON.stringify(s.rows)), JSON.parse(JSON.stringify(s.names)));
      touch(p); render();
    },
    delp: function (el) {
      var id = el.dataset.id;
      if (S.confirmDel !== id) { S.confirmDel = id; render(); return; }
      S.confirmDel = null;
      delete S.programs[id];
      if (S.db) S.db.doc('programs/' + id).delete().catch(function () { });
      if (S.curId === id) { S.curId = Object.keys(S.programs)[0] || null; S.undo = []; S.redo = []; }
      ensureProgram(); saveLocal(); render();
    },
    practice: function (el) {
      var id = el.dataset.id, L = S.lessons[id];
      var mine = Object.keys(S.programs).filter(function (k) { return S.programs[k].lesson === id; })[0];
      if (!mine) {
        var names = {};
        (L.io || []).forEach(function (i) { var d = P.parseDev(i.d); if (d) names[d.key] = i.n; });
        var p = newProgram(L.title, id, [], names); touch(p); mine = p.id;
      }
      openProgram(mine); window.scrollTo(0, 0);
    }
  };

  document.addEventListener('click', function (e) {
    var el;
    if ((el = e.target.closest('[data-tab]'))) { stopRun(); S.tab = el.dataset.tab; S.confirmDel = null; saveLocal(); render(); return; }
    if ((el = e.target.closest('[data-tool]'))) { S.tool = el.dataset.tool; render(); return; }
    if ((el = e.target.closest('[data-latch]'))) {
      if (!S.run) return;
      var k = el.dataset.latch; S.run.latch[k] = !S.run.latch[k]; el.setAttribute('aria-pressed', !!S.run.latch[k]); return;
    }
    if ((el = e.target.closest('[data-act]'))) { if (!el.disabled && ACT[el.dataset.act]) ACT[el.dataset.act](el); return; }
    if (!S.run && S.tab === 'ladder' && (el = e.target.closest('#grid .cell'))) onCell(+el.dataset.r, +el.dataset.c);
  });
  function press(e, on) {
    var el = e.target.closest && e.target.closest('.xb');
    if (!el || !S.run) return;
    S.run.press[el.dataset.x] = on;
    if (on) { try { el.setPointerCapture(e.pointerId); } catch (x) { } e.preventDefault(); }
  }
  view.addEventListener('pointerdown', function (e) { press(e, true); });
  view.addEventListener('pointerup', function (e) { press(e, false); });
  view.addEventListener('pointercancel', function (e) { press(e, false); });
  view.addEventListener('lostpointercapture', function (e) { press(e, false); });
  view.addEventListener('contextmenu', function (e) { if (e.target.closest('.xb')) e.preventDefault(); });
  view.addEventListener('toggle', function (e) { var c = e.target.classList; if (!c) return; if (c.contains('explain')) S.explainOpen = e.target.open; else if (c.contains('task')) S.taskOpen = e.target.open; }, true);

  document.addEventListener('keydown', function (e) {
    if (!dlg.hidden) { if (e.key === 'Escape') { closeDlg(); e.preventDefault(); } return; }
    var t = e.target;
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA')) return;
    if (S.tab !== 'ladder' || !cur()) return;
    if (S.run) { if (e.key === 'Escape') { ACT.stop(); e.preventDefault(); } return; }
    var p = cur();
    if (!S.sel) S.sel = { r: 0, c: 0 };
    var r = Math.min(S.sel.r, p.rows.length - 1), c = S.sel.c, k = e.key, sh = e.shiftKey, ct = e.ctrlKey || e.metaKey, al = e.altKey, done = true;
    S.sel = { r: r, c: c };
    var tok = p.rows[r][c], b = body(tok);
    function contact(kind, branch) {
      if (c === N) { render(); toast('맨 오른쪽 칸에는 코일이나 명령만 놓을 수 있어요.'); return; }
      if (branch && r === 0) { render(); toast('병렬 접점은 2행부터 놓을 수 있어요.'); return; }
      var pc = P.parseCell(tok);
      render(); contactDlg(kind, r, c, pc.dev && 'abpf'.indexOf(pc.t) >= 0 ? pc.dev.key : '', branch);
    }
    function out(kind) { var o = P.parseOut(p.rows[r][N]); render(); outDlg(kind, r, o.kind === kind ? o.text : ''); }
    function setV(on) {
      if (c === 0) { render(); toast('첫 칸 왼쪽은 모선이라 세로선이 필요 없어요.'); return; }
      if (hasV(tok) === on) { render(); return; }
      edit(function (p) { p.rows[r][c] = (on ? '|' : '') + b; if (on && r === p.rows.length - 1) p.rows.push(emptyRow()); });
    }
    if (k === 'F5') contact('a', sh);
    else if (k === 'F6') contact('b', sh);
    else if (k === 'F7') { if (sh) contact('p'); else if (al) contact('p', true); else out('coil'); }
    else if (k === 'F8') { if (sh) contact('f'); else if (al) contact('f', true); else out('ins'); }
    else if (k === 'F9') {
      if (sh) setV(true);
      else if (ct) { if (b === '-') edit(function (p) { setBody(p, r, c, ''); }); }
      else if (c === N) toast('맨 오른쪽 칸에는 코일이나 명령만 놓을 수 있어요.');
      else edit(function (p) { setBody(p, r, c, '-'); S.sel = { r: r, c: c + 1 }; });
    }
    else if (k === 'F10' && ct) setV(false);
    else if (k === 'Delete' && sh) ACT['row-del']();
    else if (k === 'Insert' && sh) ACT['row-ins']();
    else if (k === 'Delete' || k === 'Backspace') { if (b) edit(function (p) { setBody(p, r, c, ''); }); }
    else if (k === 'Enter' || k === 'F2') { if (b && b !== '-') editAt(r, c); }
    else if (k === 'ArrowLeft') { S.sel = { r: r, c: Math.max(0, c - 1) }; render(); }
    else if (k === 'ArrowRight') { S.sel = { r: r, c: Math.min(N, c + 1) }; render(); }
    else if (k === 'ArrowUp') { S.sel = { r: Math.max(0, r - 1), c: c }; render(); }
    else if (k === 'ArrowDown') { S.sel = { r: Math.min(p.rows.length - 1, r + 1), c: c }; render(); }
    else if (ct && k.toLowerCase() === 'z') ACT.undo();
    else if (ct && k.toLowerCase() === 'y') ACT.redo();
    else done = false;
    if (done) e.preventDefault();
  });

  /* ---------- boot ---------- */
  loadLocal();
  if (Object.keys(S.programs).length) { S.loaded = true; if (!cur()) S.curId = Object.keys(S.programs)[0]; }
  render();
  initDb();
})();
