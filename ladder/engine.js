/* PLC ladder engine: parsing, scan execution, checks. No DOM. */
(function (root) {
  'use strict';
  var N = 8; // contact columns per row; index N is the output column
  var MN = ['SET', 'RST', 'MOV', 'MOVP', 'INC', 'INCP', 'DEC', 'DECP', 'MC', 'MCR', 'PLS', 'PLF',
    '+', '+P', '-', '-P', '*', '*P', '/', '/P', 'BMOV', 'BMOVP', 'FMOV', 'FMOVP', 'CML', 'CMLP', 'BCD', 'BCDP', 'BIN', 'BINP'];
  var CHIPS = ['SET', 'RST', 'MOVP', 'INCP', 'DECP', 'MC', 'MCR', 'PLS', 'PLF', '+P', '-P', '*P', '/P', 'BMOVP', 'FMOVP', 'CMLP', 'BCDP', 'BINP'];
  var KDTC = ['K', 'D', 'T', 'C', 'ST'];

  function parseDev(s) {
    s = String(s == null ? '' : s).trim().toUpperCase();
    var m;
    if ((m = /^ST(\d+)$/.exec(s))) return { p: 'ST', n: +m[1], key: 'ST' + (+m[1]) };
    if ((m = /^SM(\d+)$/.exec(s))) return { p: 'SM', n: +m[1], key: 'SM' + (+m[1]) };
    if ((m = /^([XY])([0-9A-F]+)$/.exec(s))) {
      var n = parseInt(m[2], 16);
      return { p: m[1], n: n, key: m[1] + n.toString(16).toUpperCase() };
    }
    if ((m = /^([MTCDN])(\d+)$/.exec(s))) return { p: m[1], n: +m[2], key: m[1] + (+m[2]) };
    if ((m = /^K(-?\d+)$/.exec(s))) return { p: 'K', n: +m[1], key: 'K' + (+m[1]) };
    if ((m = /^H([0-9A-F]+)$/.exec(s))) return { p: 'K', n: parseInt(m[1], 16), key: s };
    return null;
  }
  function isBit(d) { return !!d && 'XYMTC'.indexOf(d.p) >= 0 && d.p.length === 1 || (!!d && (d.p === 'SM' || d.p === 'ST')); }
  function isWord(d) { return !!d && (d.p === 'K' || d.p === 'D' || d.p === 'T' || d.p === 'C' || d.p === 'ST'); }

  /* Cell token: optional leading "|" (vertical line at the cell's left edge, going down one row),
     then "" | "-" | "X0" | "/X0" | "P:X0" | "F:X0" | "= D0 K5" */
  function parseCell(tok) {
    tok = String(tok == null ? '' : tok).trim();
    var c = { v: false, t: null, raw: tok, err: null };
    if (tok.charAt(0) === '|') { c.v = true; tok = tok.slice(1).trim(); }
    c.body = tok;
    if (tok === '' || tok === '.') { c.body = ''; return c; }
    if (tok === '-') { c.t = 'h'; return c; }
    var m = /^(=|<>|>=|<=|>|<)\s*(\S+)\s+(\S+)$/.exec(tok);
    if (m) {
      c.t = 'cmp'; c.op = m[1]; c.s1 = parseDev(m[2]); c.s2 = parseDev(m[3]);
      if (!isWord(c.s1) || !isWord(c.s2)) c.err = '비교는 D, T, C, K만 쓸 수 있어요';
      return c;
    }
    var up = tok.toUpperCase(), d;
    if (up.charAt(0) === '/') { c.t = 'b'; d = up.slice(1); }
    else if (up.indexOf('P:') === 0) { c.t = 'p'; d = up.slice(2); }
    else if (up.indexOf('F:') === 0) { c.t = 'f'; d = up.slice(2); }
    else { c.t = 'a'; d = up; }
    c.dev = parseDev(d);
    if (!isBit(c.dev)) { c.err = '접점은 X, Y, M, T, C, SM만 쓸 수 있어요'; c.label = d; }
    return c;
  }

  /* Output token: optional "|", then "" or "@" + text.
     Coil: "Y40", "M0", "T0 K30", "C0 K5". Instruction: "SET M0", "MOV K5 D0", "MC N0 M100", "MCR N0" */
  function parseOut(tok) {
    tok = String(tok == null ? '' : tok).trim();
    var o = { v: false, kind: null, raw: tok, err: null, text: '' };
    if (tok.charAt(0) === '|') { o.v = true; tok = tok.slice(1).trim(); }
    if (tok.charAt(0) === '@') tok = tok.slice(1).trim();
    if (tok === '') return o;
    var w = tok.toUpperCase().split(/\s+/);
    if (w[0] === 'OUT') w.shift();
    o.text = w.join(' ');
    if (!w.length) { o.kind = 'coil'; o.err = '디바이스를 입력하세요'; return o; }
    var a = w.slice(1).map(parseDev);
    function need(n) { if (a.length !== n || a.some(function (x) { return !x; })) { o.err = w[0] + ' 형식이 맞지 않아요'; return false; } return true; }
    function p(i, set) { if (!o.err && set.indexOf(a[i].p) < 0) o.err = w[0] + ': ' + (i + 1) + '번째 값은 ' + set.join(', ') + '만 가능해요'; }
    if (MN.indexOf(w[0]) >= 0) {
      o.kind = 'ins'; o.m = w[0]; o.a = a;
      o.pulse = /P$/.test(w[0]) && w[0] !== 'PLS' && w[0] !== 'PLF' ? true : false;
      o.base = o.pulse ? w[0].slice(0, -1) : w[0];
      switch (o.base) {
        case 'SET': if (need(1)) p(0, ['Y', 'M']); break;
        case 'RST': if (need(1)) p(0, ['Y', 'M', 'T', 'C', 'D', 'ST']); break;
        case 'MOV': if (need(2)) { p(0, ['K', 'D', 'T', 'C']); p(1, ['D']); } break;
        case 'INC': case 'DEC': if (need(1)) p(0, ['D']); break;
        case 'MC': if (need(2)) { p(0, ['N']); p(1, ['M', 'Y']); } break;
        case 'MCR': if (need(1)) p(0, ['N']); break;
        case 'PLS': case 'PLF': if (need(1)) p(0, ['Y', 'M']); break;
        case '+': case '-':
          if (a.length === 2) { if (need(2)) { p(0, KDTC); p(1, ['D']); } }
          else if (need(3)) { p(0, KDTC); p(1, KDTC); p(2, ['D']); }
          break;
        case '*': case '/': if (need(3)) { p(0, KDTC); p(1, KDTC); p(2, ['D']); if (!o.err) o.extra = ['D' + (a[2].n + 1)]; } break;
        case 'BMOV': case 'FMOV':
          if (need(3)) {
            p(0, o.base === 'BMOV' ? ['D', 'T', 'C'] : KDTC); p(1, ['D']); p(2, ['K']);
            if (!o.err && (a[2].n < 1 || a[2].n > 64)) o.err = o.base + ': 개수 n은 K1~K64로 써요';
            if (!o.err) { o.extra = []; for (var q = 0; q < a[2].n; q++) { o.extra.push('D' + (a[1].n + q)); if (o.base === 'BMOV' && a[0].p === 'D') o.extra.push('D' + (a[0].n + q)); } }
          }
          break;
        case 'CML': case 'BCD': case 'BIN': if (need(2)) { p(0, KDTC); p(1, ['D']); } break;
      }
      return o;
    }
    o.kind = 'coil'; o.dev = parseDev(w[0]);
    if (!o.dev || ['Y', 'M', 'T', 'C', 'ST'].indexOf(o.dev.p) < 0) { o.err = '코일은 Y, M, T, ST, C만 쓸 수 있어요'; return o; }
    if (o.dev.p === 'T' || o.dev.p === 'C' || o.dev.p === 'ST') {
      o.k = w.length === 2 ? parseDev(w[1]) : null;
      if (!o.k || (o.k.p !== 'K' && o.k.p !== 'D')) o.err = o.dev.p + '는 설정값이 필요해요 (예: ' + o.dev.key + ' K30)';
    } else if (w.length !== 1) o.err = '코일에는 디바이스 하나만 써요';
    return o;
  }

  /* Accepts a comma string or token array, short form or full (N+1 tokens). Returns N+1 tokens. */
  function normRow(row) {
    var toks = Array.isArray(row) ? row.map(function (t) { return String(t == null ? '' : t).trim(); })
      : String(row == null ? '' : row).split(',').map(function (s) { return s.trim(); });
    var out = '', short = toks.length < N + 1;
    var oi = -1;
    for (var i = 0; i < toks.length; i++) if (/^\|?\s*@/.test(toks[i])) { oi = i; break; }
    if (oi >= 0) { out = toks[oi].replace(/\s+/g, ' ').replace(/^\|\s*@/, '|@'); toks = toks.slice(0, oi); }
    else if (toks.length >= N + 1) { out = toks[N]; }
    var cells = toks.slice(0, N).map(function (t) { return t === '.' ? '' : (t === '|.' ? '|' : t); });
    while (cells.length < N) cells.push('');
    if (short && oi >= 0 && out.indexOf('@') >= 0) {
      var last = -1;
      for (i = 0; i < N; i++) if (cells[i].replace(/^\|/, '') !== '') last = i;
      if (last >= 0) for (i = last + 1; i < N; i++) cells[i] = (cells[i].charAt(0) === '|' ? '|' : '') + '-';
    }
    cells.push(out);
    return cells;
  }

  function compile(rows) {
    var R = rows.map(function (row, r) {
      var t = normRow(row), cells = [], v = [];
      for (var c = 0; c < N; c++) { var pc = parseCell(t[c]); cells.push(pc); v.push(pc.v); }
      var out = parseOut(t[N]); v.push(out.v);
      v[0] = false;
      return { cells: cells, out: out.kind ? out : null, v: v };
    });
    if (R.length) for (var c = 0; c <= N; c++) R[R.length - 1].v[c] = false;
    var nets = [], a = 0;
    for (var r = 0; r < R.length; r++) {
      var linked = R[r].v.some(Boolean);
      if (!linked) { nets.push([a, r]); a = r + 1; }
    }
    return { rows: R, nets: nets };
  }

  function createState() {
    return { t: 0, scan: 0, bits: {}, words: {}, tacc: {}, edge: {}, P: [], cond: [], on: [] };
  }
  function bitVal(st, d) {
    if (d.p === 'SM') {
      switch (d.n) {
        case 400: return true;
        case 401: return false;
        case 402: return st.scan === 1;
        case 403: return st.scan !== 1;
        case 409: return st.scan % 2 === 0;
        case 410: return st.t % 100 >= 50;
        case 411: return st.t % 200 >= 100;
        case 412: return st.t % 1000 >= 500;
        case 413: return st.t % 2000 >= 1000;
      }
      return false;
    }
    return !!st.bits[d.key];
  }
  function wordVal(st, d) { return d.p === 'K' ? d.n : (st.words[d.key] || 0); }
  function wrap16(v) { return ((v + 32768) % 65536 + 65536) % 65536 - 32768; }

  function evalCell(cell, st, r, c) {
    if (cell.err) return false;
    switch (cell.t) {
      case 'h': return true;
      case 'a': return bitVal(st, cell.dev);
      case 'b': return !bitVal(st, cell.dev);
      case 'p': case 'f': {
        var k = 'c' + r + '_' + c, cur = bitVal(st, cell.dev), prev = !!st.edge[k];
        st.edge[k] = cur;
        return cell.t === 'p' ? (cur && !prev) : (!cur && prev);
      }
      case 'cmp': {
        var x = wordVal(st, cell.s1), y = wordVal(st, cell.s2);
        switch (cell.op) {
          case '=': return x === y; case '<>': return x !== y;
          case '>': return x > y; case '<': return x < y;
          case '>=': return x >= y; case '<=': return x <= y;
        }
      }
    }
    return false;
  }

  function execOut(o, pw, st, mc, dt, r) {
    if (o.err) return mc;
    var ek = 'o' + r, prev = !!st.edge[ek], rise = pw && !prev;
    st.edge[ek] = pw;
    if (o.kind === 'coil') {
      var d = o.dev;
      if (d.p === 'ST') {
        var lim2 = wordVal(st, o.k), acc2 = (st.tacc[d.key] || 0) + (pw ? dt : 0);
        if (acc2 > lim2 * 100) acc2 = lim2 * 100;
        st.tacc[d.key] = acc2;
        st.words[d.key] = Math.floor(acc2 / 100);
        st.bits[d.key] = acc2 >= lim2 * 100;
      } else if (d.p === 'T') {
        var lim = wordVal(st, o.k), acc = pw ? (st.tacc[d.key] || 0) + dt : 0;
        st.tacc[d.key] = acc;
        st.words[d.key] = Math.max(0, Math.min(Math.floor(acc / 100), lim));
        st.bits[d.key] = pw && acc >= lim * 100;
      } else if (d.p === 'C') {
        var k = wordVal(st, o.k), cnt = st.words[d.key] || 0;
        if (st.cres && st.cres[d.key]) { delete st.cres[d.key]; if (pw) rise = true; }
        if (rise && cnt < k) cnt++;
        st.words[d.key] = cnt;
        st.bits[d.key] = cnt >= k;
      } else st.bits[d.key] = pw;
      return mc;
    }
    var a = o.a, go = o.pulse ? rise : pw;
    switch (o.base) {
      case 'SET': if (pw) st.bits[a[0].key] = true; break;
      case 'RST':
        if (pw) {
          var k0 = a[0].key;
          if (a[0].p !== 'D') st.bits[k0] = false;
          if (a[0].p === 'T' || a[0].p === 'ST') { st.tacc[k0] = 0; st.words[k0] = 0; }
          if (a[0].p === 'C' || a[0].p === 'D') st.words[k0] = 0;
          if (a[0].p === 'C') { st.cres = st.cres || {}; st.cres[k0] = true; }
        }
        break;
      case 'MOV': if (go) st.words[a[1].key] = wrap16(wordVal(st, a[0])); break;
      case '+': case '-':
        if (go) {
          var x1, x2, dk;
          if (a.length === 2) { x1 = wordVal(st, a[1]); x2 = wordVal(st, a[0]); dk = a[1].key; }
          else { x1 = wordVal(st, a[0]); x2 = wordVal(st, a[1]); dk = a[2].key; }
          st.words[dk] = wrap16(o.base === '+' ? x1 + x2 : x1 - x2);
        }
        break;
      case '*':
        if (go) { var pr = wordVal(st, a[0]) * wordVal(st, a[1]); st.words[a[2].key] = wrap16(pr & 0xFFFF); st.words['D' + (a[2].n + 1)] = wrap16((pr >> 16) & 0xFFFF); }
        break;
      case '/':
        if (go) {
          var dd = wordVal(st, a[0]), dv = wordVal(st, a[1]);
          if (dv !== 0) { st.words[a[2].key] = wrap16((dd / dv) | 0); st.words['D' + (a[2].n + 1)] = wrap16(dd % dv); }
        }
        break;
      case 'BMOV':
        if (go) {
          var buf = [];
          for (var q = 0; q < a[2].n; q++) buf.push(st.words[a[0].p + (a[0].n + q)] || 0);
          for (q = 0; q < a[2].n; q++) st.words['D' + (a[1].n + q)] = buf[q];
        }
        break;
      case 'FMOV':
        if (go) { var fv = wrap16(wordVal(st, a[0])); for (var q2 = 0; q2 < a[2].n; q2++) st.words['D' + (a[1].n + q2)] = fv; }
        break;
      case 'CML': if (go) st.words[a[1].key] = wrap16(~wordVal(st, a[0])); break;
      case 'BCD':
        if (go) {
          var bv = wordVal(st, a[0]);
          if (bv >= 0 && bv <= 9999) { var h = 0; for (var sh = 0; sh < 16; sh += 4) { h |= (bv % 10) << sh; bv = Math.floor(bv / 10); } st.words[a[1].key] = wrap16(h); }
        }
        break;
      case 'BIN':
        if (go) {
          var cv = wordVal(st, a[0]) & 0xFFFF, res = 0, ok = true;
          for (var sh2 = 12; sh2 >= 0; sh2 -= 4) { var dg = (cv >> sh2) & 15; if (dg > 9) ok = false; res = res * 10 + dg; }
          if (ok) st.words[a[1].key] = res;
        }
        break;
      case 'INC': if (go) st.words[a[0].key] = wrap16((st.words[a[0].key] || 0) + 1); break;
      case 'DEC': if (go) st.words[a[0].key] = wrap16((st.words[a[0].key] || 0) - 1); break;
      case 'PLS': st.bits[a[0].key] = rise; break;
      case 'PLF': st.bits[a[0].key] = !pw && prev; break;
      case 'MC':
        if (mc === null && pw) st.bits[a[1].key] = true;
        else { st.bits[a[1].key] = false; if (mc === null) mc = a[0].n; }
        break;
      case 'MCR': if (mc !== null && a[0].n <= mc) mc = null; break;
    }
    return mc;
  }

  /* Solve node power for one network. force=true treats every element as conducting (structure check). */
  function solveNet(prog, a, b, P, cond, st, railOn, force) {
    var R = prog.rows, r, c;
    for (r = a; r <= b; r++) { P[r] = new Array(N + 1).fill(false); P[r][0] = railOn; cond[r] = new Array(N).fill(false); }
    for (c = 0; c < N; c++) {
      for (r = a; r <= b; r++) {
        var cell = R[r].cells[c], ok = false;
        if (cell.t) ok = force ? true : evalCell(cell, st, r, c);
        cond[r][c] = ok;
        P[r][c + 1] = P[r][c] && ok;
      }
      r = a;
      while (r <= b) {
        var e = r, any = P[r][c + 1];
        while (e < b && R[e].v[c + 1]) { e++; any = any || P[e][c + 1]; }
        if (any) for (var k = r; k <= e; k++) P[k][c + 1] = true;
        r = e + 1;
      }
    }
  }

  function scan(prog, st, dt) {
    st.scan++;
    var mc = null, P = [], cond = [], on = [];
    for (var i = 0; i < prog.nets.length; i++) {
      var a = prog.nets[i][0], b = prog.nets[i][1];
      solveNet(prog, a, b, P, cond, st, mc === null, false);
      for (var r = a; r <= b; r++) {
        var o = prog.rows[r].out;
        on[r] = false;
        if (o) { on[r] = P[r][N]; mc = execOut(o, P[r][N], st, mc, dt, r); }
      }
    }
    st.P = P; st.cond = cond; st.on = on;
    st.t += dt;
  }

  function check(prog) {
    var msgs = [], coils = {}, mcN = 0, mcrN = 0, R = prog.rows;
    R.forEach(function (row, r) {
      row.cells.forEach(function (cell, c) { if (cell.err) msgs.push({ r: r, level: 'err', m: (r + 1) + '행 ' + (c + 1) + '칸: ' + cell.err }); });
      var o = row.out;
      if (!o) return;
      if (o.err) { msgs.push({ r: r, level: 'err', m: (r + 1) + '행 출력: ' + o.err }); return; }
      if (o.kind === 'coil') { (coils[o.dev.key] = coils[o.dev.key] || []).push(r + 1); }
      if (o.kind === 'ins' && o.base === 'MC') mcN++;
      if (o.kind === 'ins' && o.base === 'MCR') mcrN++;
    });
    Object.keys(coils).forEach(function (k) {
      if (coils[k].length > 1) msgs.push({ r: coils[k][1] - 1, level: 'warn', m: k + ' 코일이 ' + coils[k].join(', ') + '행에 중복돼요 (이중코일: 마지막 것만 적용)' });
    });
    if (mcN !== mcrN) msgs.push({ r: 0, level: 'warn', m: 'MC ' + mcN + '개, MCR ' + mcrN + '개: 짝이 맞지 않아요' });
    var P = [], cond = [];
    prog.nets.forEach(function (n) {
      solveNet(prog, n[0], n[1], P, cond, null, true, true);
      for (var r = n[0]; r <= n[1]; r++) {
        var o = R[r].out, has = R[r].cells.some(function (c) { return c.t; });
        if (o && !o.err && !(o.kind === 'ins' && o.base === 'MCR') && !P[r][N])
          msgs.push({ r: r, level: 'warn', m: (r + 1) + '행: 출력이 왼쪽 모선까지 선으로 이어져 있지 않아요' });
        if (!o && has) {
          var linked = R[r].v.some(Boolean) || (r > 0 && R[r - 1].v.some(Boolean));
          if (!linked) msgs.push({ r: r, level: 'warn', m: (r + 1) + '행: 출력도 세로선도 없어서 어디에도 연결되지 않아요' });
        }
      }
    });
    return msgs;
  }

  function devices(prog) {
    var seen = {}, out = { X: [], Y: [], M: [], T: [], C: [], D: [] };
    function add(d, k) {
      if (d && d.p === 'ST') d = { p: 'T', n: 1000 + d.n, key: d.key };
      if (!d || !out[d.p]) return;
      if (!seen[d.key]) { seen[d.key] = { key: d.key, n: d.n }; out[d.p].push(seen[d.key]); }
      if (k) seen[d.key].k = k;
    }
    prog.rows.forEach(function (row) {
      row.cells.forEach(function (c) { if (c.err) return; add(c.dev); add(c.s1); add(c.s2); });
      var o = row.out;
      if (!o || o.err) return;
      if (o.kind === 'coil') { add(o.dev, o.k || null); add(o.k); }
      else { o.a.forEach(function (d) { add(d); }); (o.extra || []).forEach(function (k) { add(parseDev(k)); }); }
    });
    Object.keys(out).forEach(function (p) { out[p].sort(function (x, y) { return x.n - y.n; }); });
    return out;
  }

  /* Test script tokens: "300" run ms, "X0=1" set input, "Y40?1" expect bit, "D0?3" expect word, "Y41!2000" must blink within ms */
  function runTest(prog, script) {
    var st = createState(), toks = String(script).trim().split(/\s+/), m, d, got;
    function run(ms, watch) {
      var seen = { on: false, off: false };
      for (var i = 0; i < ms / 10; i++) { scan(prog, st, 10); if (watch) { if (bitVal(st, watch)) seen.on = true; else seen.off = true; } }
      return seen;
    }
    for (var i = 0; i < toks.length; i++) {
      var tok = toks[i];
      if (/^\d+$/.test(tok)) run(+tok);
      else if ((m = /^([A-Z]+[0-9A-F]*)=([01])$/.exec(tok))) { d = parseDev(m[1]); st.bits[d.key] = m[2] === '1'; }
      else if ((m = /^([A-Z]+[0-9A-F]*)\?(-?\d+)$/.exec(tok))) {
        d = parseDev(m[1]);
        if (d.p === 'D') { got = st.words[d.key] || 0; if (got !== +m[2]) return { ok: false, t: st.t, dev: d.key, word: true, want: +m[2], got: got }; }
        else { got = bitVal(st, d); if (got !== (m[2] === '1')) return { ok: false, t: st.t, dev: d.key, want: m[2] === '1' }; }
      } else if ((m = /^([A-Z]+[0-9A-F]*)#(-?\d+)$/.exec(tok))) {
        d = parseDev(m[1]); got = st.words[d.key] || 0;
        if (got !== +m[2]) return { ok: false, t: st.t, dev: d.key, word: true, want: +m[2], got: got };
      } else if ((m = /^([A-Z]+[0-9A-F]*)!(\d+)$/.exec(tok))) {
        d = parseDev(m[1]); got = run(+m[2], d);
        if (!(got.on && got.off)) return { ok: false, t: st.t, dev: d.key, blink: true, stuck: got.on };
      }
    }
    return { ok: true };
  }

  root.PLC = {
    runTest: runTest,
    N: N, MN: MN, CHIPS: CHIPS, parseDev: parseDev, parseCell: parseCell, parseOut: parseOut, normRow: normRow,
    compile: compile, createState: createState, scan: scan, check: check, devices: devices, bitVal: bitVal
  };
})(typeof window !== 'undefined' ? window : globalThis);
