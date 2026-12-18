/* STUDY AGENT 0.5.1 — 模擬データによる検証（ブラウザで実行）
 * 1. analysis.js の単体テスト（決定論的な模擬データ）
 * 2. sync/Code.gs を模擬スプレッドシート上で動かすテスト
 * 3. 実際の index.html / app.js を iframe で動かし、送受信を模擬サーバーと往復させる結合テスト
 */
(function () {
  'use strict';
  // 本番データの保護（Codex 指摘 P2）：このテストは localStorage を書き換え・全消去する。
  // localStorage はオリジン単位なので、学習アプリと同じオリジン（公開サイトや子どもの端末）で開くと記録が消える。
  // tests/serve.ps1 の 127.0.0.1 / localhost 以外では、ストレージに一切触れずに止まる。
  if (!/^(127\.0\.0\.1|localhost)$/.test(location.hostname)) {
    var s0 = document.getElementById('summary');
    s0.textContent = '停止：このテストは 127.0.0.1 / localhost 専用です（学習記録を守るため、この場所では実行しません）。';
    s0.className = 'fail';
    window.__TEST_DONE = { pass: 0, fail: 0, refused: true };
    return;
  }
  var out = document.getElementById('out');
  var results = [];
  function log(ok, name, detail) {
    results.push({ ok: ok, name: name, detail: detail || '' });
    var li = document.createElement('li');
    li.className = ok ? 'pass' : 'fail';
    li.textContent = (ok ? 'PASS ' : 'FAIL ') + name + (detail ? ' — ' + detail : '');
    out.appendChild(li);
  }
  function check(cond, name, detail) { log(!!cond, name, cond ? '' : detail); return !!cond; }
  function eq(a, b, name) { var sa = JSON.stringify(a), sb = JSON.stringify(b); return check(sa === sb, name, 'got ' + sa + ' / want ' + sb); }
  function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
  function waitFor(fn, ms, what) {
    var t0 = Date.now();
    return new Promise(function (resolve, reject) {
      (function tick() {
        var v; try { v = fn(); } catch (e) { v = false; }
        if (v) return resolve(v);
        if (Date.now() - t0 > (ms || 8000)) return reject(new Error('timeout: ' + (what || fn)));
        setTimeout(tick, 20);
      })();
    });
  }

  // -------------------------------------------------------------------------
  // 模擬データ（乱数は固定シードの LCG。実データは使わない）
  // -------------------------------------------------------------------------
  function lcg(seed) { var s = seed >>> 0; return function () { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; }; }
  var MOCK_Q = [];
  ['A', 'B', 'C'].forEach(function (u) { for (var i = 1; i <= 4; i++) MOCK_Q.push({ id: 'mock-' + u.toLowerCase() + i, unit: '模擬' + u }); });
  // 単元A: ほぼ正解・速い / 単元B: よく間違える（選択肢2に偏る）/ 単元C: 正解が多いが遅い
  function mockLog(n, seed) {
    var r = lcg(seed), rows = [], t0 = Date.UTC(2026, 11, 1, 9, 0, 0);
    for (var i = 0; i < n; i++) {
      var q = MOCK_Q[i % MOCK_Q.length], u = q.unit;
      var correct = u === '模擬A' ? r() < 0.9 : u === '模擬B' ? r() < 0.3 : r() < 0.8;
      var ms = u === '模擬C' ? 21000 + Math.floor(r() * 9000) : 3000 + Math.floor(r() * 6000);
      var ts = new Date(t0 + i * 60000).toISOString();
      rows.push({ ts: ts, day: ts.slice(0, 10), id: q.id, unit: u, correct: correct, ms: ms,
        chosen: correct ? 0 : (u === '模擬B' ? 2 : 1 + (i % 3)), mode: i % 5 === 4 ? 'new' : 'review' });
    }
    return rows;
  }
  function mockProgress(rows) {
    var p = {};
    rows.forEach(function (x) {
      var e = p[x.id] || (p[x.id] = { box: 0, due: '2026-12-20', correct: 0, wrong: 0, last: x.day, lastCorrect: false, mastered: null });
      if (x.correct) { e.correct++; e.box = Math.min(4, e.box + 1); } else { e.wrong++; e.box = 0; }
      e.last = x.day; e.lastCorrect = x.correct;
    });
    return p;
  }
  function mockData(n, seed) {
    var rows = mockLog(n, seed);
    return { schema: 1, progress: mockProgress(rows), log: rows, days: {}, settings: { allowUnverified: false }, badges: {}, best: 0 };
  }

  // -------------------------------------------------------------------------
  // 1. analysis.js
  // -------------------------------------------------------------------------
  function testAnalysis() {
    var A = window.SAAnalysis;
    if (!check(A, 'analysis.js が読み込まれる')) return;
    var rows = mockLog(60, 7);
    var res = A.analyze(rows.concat([{ ts: '2026-12-02T00:00:00Z', day: '2026-12-02', id: 'mock-a1', unit: '模擬A', correct: false, ms: 1000, chosen: 3, mode: 'recheck' }]));
    eq(res.total.n, 60, '同日確認（recheck）は集計から除く');
    var by = {}; res.units.forEach(function (u) { by[u.unit] = u; });
    eq(Object.keys(by).sort(), ['模擬A', '模擬B', '模擬C'], '単元ごとに集計される');
    check(by['模擬A'].rate > 0.7 && by['模擬B'].rate < 0.5, '正答率：Aは高くBは低い', JSON.stringify([by['模擬A'].rate, by['模擬B'].rate]));
    check(by['模擬C'].medianMs >= 20000 && by['模擬A'].medianMs < 10000, '回答時間：Cは中央値20秒以上・Aは10秒未満');
    eq(by['模擬C'].slowRate, 1, '20秒以上の割合：Cは100%');
    eq(by['模擬B'].confusions[0] && by['模擬B'].confusions[0].chosen, 2, '誤答傾向：Bは選択肢2の誤答が最多');
    check(by['模擬B'].confusions.length <= 3, '誤答傾向は最大3件');
    eq(A.weakUnits(res, 3)[0].unit, '模擬B', '最も苦手な単元はB');
    check(by['模擬C'].weakScore > by['模擬A'].weakScore, '遅い単元Cは同程度の正答率のAより苦手寄り',
      JSON.stringify([by['模擬A'].weakScore, by['模擬C'].weakScore]));
    eq(A.median([5, 1, 3]), 3, 'median 奇数'); eq(A.median([4, 1, 3, 2]), 3, 'median 偶数（四捨五入）'); eq(A.median([]), null, 'median 空');
    var empty = A.analyze([]);
    check(empty.total.n === 0 && empty.total.rate === null && empty.units.length === 0, '履歴が空でもエラーにならない');

    var prog = mockProgress(rows);
    var o1 = A.orderPractice(MOCK_Q, prog, res).map(function (q) { return q.id; });
    var o2 = A.orderPractice(MOCK_Q.slice().reverse(), prog, A.analyze(rows)).map(function (q) { return q.id; });
    eq(o1, o2, '復習の出題順は入力の並びによらず同じ（決定論的）');
    eq(o1.length, 12, '既習の全問が候補に入る');
    eq(MOCK_Q.filter(function (q) { return q.id === o1[0]; })[0].unit, '模擬B', '最初の復習問題は最も苦手な単元Bから');
    var units3 = o1.slice(0, 3).map(function (id) { return MOCK_Q.filter(function (q) { return q.id === id; })[0].unit; });
    eq(units3.slice().sort(), ['模擬A', '模擬B', '模擬C'], '先頭3問は単元が偏らない（苦手順に1問ずつ）');
    var unseen = A.orderPractice(MOCK_Q, {}, res);
    eq(unseen.length, 0, '未習の問題は練習候補に入らない');
  }

  // -------------------------------------------------------------------------
  // 2. Apps Script の模擬環境
  // -------------------------------------------------------------------------
  var SS = null;
  function MockSheet(ss, name) { this.ss = ss; this.name = name; this.cells = []; this.unformattedWrites = 0; }
  MockSheet.prototype.getName = function () { return this.name; };
  MockSheet.prototype.setName = function (n) {
    if (this.ss.sheets.some(function (s) { return s !== this && s.name === n; }, this)) throw new Error('同名のシートがあります: ' + n);
    this.name = n; return this;
  };
  MockSheet.prototype.getLastRow = function () { return this.cells.length; };
  MockSheet.prototype.clearContents = function () { this.cells = []; return this; };
  MockSheet.prototype.getRange = function (r, c, nr, nc) { return new MockRange(this, r, c, nr || 1, nc || 1); };
  function MockRange(sh, r, c, nr, nc) { this.sh = sh; this.r = r; this.c = c; this.nr = nr; this.nc = nc; this.fmt = null; }
  MockRange.prototype.setNumberFormat = function (f) { this.fmt = f; return this; };
  MockRange.prototype.setValues = function (v) {
    if (v.length !== this.nr || v.some(function (row) { return row.length !== this.nc; }, this)) throw new Error('範囲と値の大きさが違います');
    if (this.fmt !== '@' && this.r > 1) this.sh.unformattedWrites++;
    for (var i = 0; i < this.nr; i++) {
      var row = this.sh.cells[this.r - 1 + i] || (this.sh.cells[this.r - 1 + i] = []);
      for (var j = 0; j < this.nc; j++) {
        var x = v[i][j];
        if (typeof x === 'string' && x.length > 50000) throw new Error('セルの上限（50,000文字）を超えました');
        row[this.c - 1 + j] = String(x);
      }
    }
    return this;
  };
  MockRange.prototype.getDisplayValues = function () {
    var out = [];
    for (var i = 0; i < this.nr; i++) {
      var row = this.sh.cells[this.r - 1 + i] || [], o = [];
      for (var j = 0; j < this.nc; j++) o.push(row[this.c - 1 + j] === undefined ? '' : row[this.c - 1 + j]);
      out.push(o);
    }
    return out;
  };
  var ssSeq = 0;
  function MockSS() { this.sheets = []; this.id = 'mock-sheet-' + (++ssSeq); }
  MockSS.prototype.getId = function () { return this.id; };
  MockSS.prototype.getSheetByName = function (n) { return this.sheets.filter(function (s) { return s.name === n; })[0] || null; };
  MockSS.prototype.insertSheet = function (n) {
    if (this.getSheetByName(n)) throw new Error('同名のシートがあります: ' + n);
    var s = new MockSheet(this, n); this.sheets.push(s); return s;
  };
  // 実環境と同じく、ウェブアプリ実行中（EDITOR=false）は getActiveSpreadsheet() を使えない（Codex 指摘 P1）
  var EDITOR = false, PROPS = {};
  window.SpreadsheetApp = {
    getActiveSpreadsheet: function () {
      if (!EDITOR) throw new Error('模擬：ウェブアプリ実行中は getActiveSpreadsheet() を使えません');
      return SS;
    },
    openById: function (id) { if (SS && SS.getId() === id) return SS; throw new Error('模擬：ID が見つかりません ' + id); }
  };
  window.PropertiesService = { getScriptProperties: function () { return {
    getProperty: function (k) { return Object.prototype.hasOwnProperty.call(PROPS, k) ? PROPS[k] : null; },
    setProperty: function (k, v) { PROPS[k] = String(v); return this; } }; } };
  window.Logger = { log: function () {} };
  /** 新しい模擬スプレッドシートを用意し、エディタから setup() を 1 回実行した状態にする */
  function newSS() {
    SS = new MockSS(); PROPS = {};
    EDITOR = true;
    try { setup(); } finally { EDITOR = false; }
  }
  window.LockService = { getScriptLock: function () { return { tryLock: function () { return true; }, releaseLock: function () {} }; } };
  // 秒単位の名前で衝突を起こしやすくするため、常に同じ値を返す
  window.Utilities = { formatDate: function () { return '20261218T000000Z'; } };
  window.ContentService = { MimeType: { JSON: 'json' }, createTextOutput: function (s) {
    return { s: s, setMimeType: function () { return this; }, getContent: function () { return this.s; } }; } };

  function logRows() { var s = SS.getSheetByName('log'); return s ? s.cells.length - 1 : 0; }
  function post(obj) { return JSON.parse(doPost({ postData: { contents: typeof obj === 'string' ? obj : JSON.stringify(obj) } }).getContent()); }
  function body(rows, reset) { return { app: 'STUDY AGENT', v: 1, appVersion: 'test', sentAt: '2026-12-18T00:00:00Z', reset: !!reset, log: rows, state: { progress: {}, days: {}, badges: {}, best: 0, settings: {} } }; }

  function testServer() {
    // setup 前：ウェブアプリからは記録先が分からないので、何も書かずに拒否する
    SS = new MockSS(); PROPS = {};
    var g0 = JSON.parse(doGet().getContent()), p0 = post(body(mockLog(1, 1), true));
    check(g0.ok === false && /セットアップ未実行/.test(g0.error), 'setup 前：GET は「セットアップ未実行」で拒否', JSON.stringify(g0));
    check(p0.ok === false && /セットアップ未実行/.test(p0.error) && logRows() === 0, 'setup 前：POST も拒否し、何も書き込まない', JSON.stringify(p0));
    var threw = false; try { setup(); } catch (e) { threw = true; }
    check(threw && !PROPS.SA_SHEET_ID, 'setup はエディタ以外（ウェブアプリ実行中）では保存しない');
    EDITOR = true; var savedId; try { savedId = setup(); } finally { EDITOR = false; }
    check(savedId === SS.getId() && PROPS.SA_SHEET_ID === SS.getId() && SS.getSheetByName('log'), 'setup：記録先の ID を保存し、log シートを作る');

    var g = JSON.parse(doGet().getContent());
    check(g.ok === true && g.meta === null && g.log.length === 0, 'GET：まだ記録がなければ meta=null・空の履歴');
    var rows = mockLog(20, 3);
    var r1 = post(body(rows, true));
    check(r1.ok && r1.added === 20 && logRows() === 20, 'POST：20件を保存', JSON.stringify(r1));
    var r2 = post(body(rows.slice(10).concat(mockLog(25, 3).slice(20)), false));
    check(r2.ok && r2.added === 5 && logRows() === 25, '重複：同じ回答の再送は保存しない（新しい5件だけ追加）', JSON.stringify(r2));
    eq(SS.getSheetByName('log').unformattedWrites, 0, 'シートへの書き込みは文字列書式（日付・真偽の自動変換を防ぐ）');
    var back = JSON.parse(doGet().getContent());
    eq(back.log, mockLog(25, 3), 'GET：保存した履歴が型も含めて元どおりに戻る');
    check(back.meta && back.meta.state && back.meta.receivedAt, 'GET：最新状態と受信時刻を返す');

    var before = logRows();
    [
      ['不正なJSON', '{bad'],
      ['別アプリ', JSON.stringify({ app: 'OTHER', v: 1, log: [], state: {} })],
      ['不正な行', JSON.stringify(body([{ ts: 'x', day: '2026-12-01', id: 'a', unit: '', correct: true, ms: 1, chosen: 0, mode: 'review' }]))],
      ['IDに記号', JSON.stringify(body([{ ts: '2026-12-01T00:00:00Z', day: '2026-12-01', id: '=IMPORTXML(1)', unit: '', correct: true, ms: 1, chosen: 0, mode: 'review' }]))],
      ['501件', JSON.stringify(body(mockLog(501, 1)))],
      ['空', '']
    ].forEach(function (c) { var r = post(c[1]); check(r.ok === false, '拒否：' + c[0], JSON.stringify(r)); });
    eq(logRows(), before, '拒否した送信では何も書き込まない');

    // リセット：消さずに退避。同じ秒に2回来ても衝突しない
    post(body(mockLog(3, 9), true));
    post(body(mockLog(2, 9), true));
    var olds = SS.sheets.filter(function (s) { return /^log_old_/.test(s.name); });
    eq(olds.map(function (s) { return s.cells.length - 1; }), [25, 3], 'リセット：以前の履歴は log_old_* に退避して残る（同じ秒の2回目も別名）');
    eq(logRows(), 2, 'リセット後の log は送り直した分だけ');

    // 大きな状態（セル上限を超える）も分割して往復できる
    var big = {}; for (var i = 0; i < 1500; i++) big['mock-q' + i] = { box: 1, due: '2026-12-20', correct: 3, wrong: 1, last: '2026-12-10', lastCorrect: true, mastered: null };
    var b = body([], false); b.state.progress = big;
    check(post(b).ok, '状態が5万文字を超えても保存できる', String(JSON.stringify(big).length));
    eq(Object.keys(JSON.parse(doGet().getContent()).meta.state.progress).length, 1500, '分割保存した状態を元どおりに読める');
  }

  // -------------------------------------------------------------------------
  // 3. 実アプリ（index.html / app.js）との結合テスト
  // -------------------------------------------------------------------------
  var URL_OK = 'https://script.google.com/macros/s/TEST_ONLY_NOT_REAL/exec';
  var FAKE = window.FAKE = { mode: 'ok', posts: [], gets: 0,
    fetch: function (u, o) {
      var m = FAKE.mode;
      return sleep(5).then(function () {
        if (m === 'down') throw new TypeError('Failed to fetch (模擬：圏外)');
        var text;
        if (o && o.method === 'POST') { FAKE.posts.push(JSON.parse(o.body)); text = doPost({ postData: { contents: o.body } }).getContent(); }
        else { FAKE.gets++; text = doGet().getContent(); }
        if (m === 'lost') throw new TypeError('Failed to fetch (模擬：保存後に切断)');
        return new Response(text, { status: 200, headers: { 'Content-Type': 'application/json' } });
      });
    } };
  var INJECT = '<base href="/">' +
    '<script>(function(){var real=window.fetch.bind(window);' +
    'window.fetch=function(u,o){return String(u).indexOf("https://script.google.com/")===0?parent.FAKE.fetch(u,o):real(u,o)};' +
    'Object.defineProperty(navigator,"serviceWorker",{configurable:true,value:{register:function(){return Promise.reject(new Error("sw off"))}}});' +
    '})();<\/script>';
  var indexHtml = null;
  function openApp() {
    return (indexHtml ? Promise.resolve(indexHtml) : fetch('../index.html', { cache: 'no-store' }).then(function (r) { return r.text(); }))
      .then(function (html) {
        indexHtml = html;
        var f = document.createElement('iframe');
        f.srcdoc = html.replace('<head>', '<head>' + INJECT);
        document.getElementById('frames').appendChild(f);
        return waitFor(function () { return f.contentWindow && f.contentWindow.__SA && f.contentWindow.__SA.questions.length; }, 8000, 'app load')
          .then(function () { return f; });
      });
  }
  function closeApp(f) { f.remove(); }
  function setLS(k, v) { localStorage.setItem(k, JSON.stringify(v)); }
  function realQ(w, i) { return { q: w.__SA.questions[i], kind: 'review' }; }

  function testE2E() {
    var A, W, seed = mockData(30, 11), seedLog = JSON.stringify(seed.log);
    localStorage.clear();
    setLS('sa_data_v1', seed);
    setLS('sa_sync_cfg_v1', { role: 'child', url: URL_OK });
    newSS(); FAKE.mode = 'ok'; FAKE.posts = [];
    return openApp().then(function (f) {
      A = f; W = f.contentWindow;
      return waitFor(function () { return W.__SA._syncState.acked === 30 && logRows() === 30; }, 8000, '初回送信');
    }).then(function () {
      log(true, '結合：起動時に既存の履歴30件を自動送信（操作不要）');
      eq(JSON.stringify(W.__SA.data.log), seedLog, '結合：既存の学習履歴は送信で変化しない');
      eq(JSON.stringify(JSON.parse(localStorage.getItem('sa_data_v1')).log), seedLog, '結合：保存済みの学習履歴も変化しない');
      check(FAKE.posts[0].reset === true, '結合：初回は reset=true（共有先を作り直す）');

      W.__SA.recordAnswer(realQ(W, 0), W.__SA.questions[0].answer, 3000, 'normal');
      return waitFor(function () { return logRows() === 31; }, 6000, '回答後の自動送信');
    }).then(function () {
      log(true, '結合：回答すると自動で送信される（デバウンス後）');

      FAKE.mode = 'down';
      W.__SA.recordAnswer(realQ(W, 1), 0, 4000, 'normal');
      W.__SA._pushSync(false);
      return waitFor(function () { return W.__SA._syncState.lastErr; }, 4000, '圏外エラー');
    }).then(function () {
      check(logRows() === 31 && W.__SA._syncState.acked === 31 && W.__SA.data.log.length === 32, '切断：送れなくても手元の履歴は残り、未送信として保持');
      FAKE.mode = 'ok';
      W.__SA._pushSync(false);
      return waitFor(function () { return logRows() === 32 && !W.__SA._syncState.lastErr; }, 4000, '再試行');
    }).then(function () {
      log(true, '再試行：通信が戻ると未送信分が届く');

      FAKE.mode = 'lost';
      W.__SA.recordAnswer(realQ(W, 2), 1, 5000, 'normal');
      W.__SA._pushSync(false);
      return waitFor(function () { return W.__SA._syncState.lastErr && logRows() === 33; }, 4000, '保存後の切断');
    }).then(function () {
      check(W.__SA._syncState.acked === 32, '保存後に応答が失われると、端末は未送信のまま扱う');
      FAKE.mode = 'ok';
      W.__SA._pushSync(false);
      return waitFor(function () { return W.__SA._syncState.acked === 33 && !W.__SA._syncState.lastErr; }, 4000, '再送');
    }).then(function () {
      eq(logRows(), 33, '重複：再送しても共有先で二重にならない');

      W.__SA.recordAnswer(realQ(W, 3), 0, 3000, 'normal');
      W.__SA.recordAnswer(realQ(W, 4), 0, 3000, 'normal');
      W.__SA._pushSync(false); W.__SA._pushSync(false);
      return waitFor(function () { return W.__SA._syncState.acked === 35 && logRows() === 35; }, 6000, '連続送信');
    }).then(function () {
      log(true, '連続送信：送信中の再送要求は後でまとめて送る（取りこぼし・重複なし）');
      var childLog = JSON.stringify(W.__SA.data.log);
      closeApp(A);

      // 保護者の端末
      setLS('sa_sync_cfg_v1', { role: 'parent', url: URL_OK });
      localStorage.removeItem('sa_data_v1');   // 保護者の端末には子どもの学習記録はない
      return openApp().then(function (f) {
        var P = f.contentWindow;
        P.document.getElementById('btnParent').click();
        return waitFor(function () { return P.__SA._childView || P.__SA._childErr; }, 6000, '保護者の受信').then(function () {
          check(!P.__SA._childErr, '保護者：受信エラーなし', P.__SA._childErr);
          eq(JSON.stringify(P.__SA._childView.data.log), childLog, '保護者：子どもの履歴35件をそのまま受け取る');
          var txt = P.document.getElementById('pChildBody').textContent;
          check(txt.indexOf('単元別の分析') >= 0 && txt.indexOf('時間(中央値)') >= 0, '保護者：子どもの記録の単元別分析を表示');
          check(P.document.getElementById('pAnalysis').textContent.indexOf('まだ回答がありません') >= 0, '保護者：自分の端末の分析は空と表示');
          closeApp(f);
        });
      });
    }).then(function () {
      // 500件を超える履歴は分割して送る
      localStorage.clear();
      setLS('sa_data_v1', mockData(1200, 5));
      setLS('sa_sync_cfg_v1', { role: 'child', url: URL_OK });
      newSS(); FAKE.posts = [];
      return openApp();
    }).then(function (f) {
      var C = f.contentWindow;
      return waitFor(function () { return C.__SA._syncState.acked === 1200; }, 10000, '1200件').then(function () {
        eq(logRows(), 1200, '分割送信：1200件がすべて届く');
        eq(FAKE.posts.map(function (p) { return [p.log.length, p.reset]; }), [[500, true], [500, false], [200, false]], '分割送信：500件ずつ、reset は最初だけ');
        closeApp(f);
      });
    }).then(function () {
      // 端末の初期化（記録が消えた・機種変更）でも共有先の履歴は失わない
      localStorage.removeItem('sa_data_v1');
      localStorage.removeItem('sa_sync_state_v1');
      FAKE.posts = [];
      return openApp();
    }).then(function (f) {
      return waitFor(function () { return FAKE.posts.length >= 1 && logRows() === 0; }, 6000, '空の端末からの reset').then(function () {
        var old = SS.sheets.filter(function (s) { return /^log_old_/.test(s.name); });
        check(old.length === 1 && old[0].cells.length - 1 === 1200, '端末初期化：共有先の1200件は log_old_* に退避され消えない');
        closeApp(f);
      });
    }).then(function () {
      // テストモード中は送らない
      localStorage.clear();
      setLS('sa_data_v1', mockData(5, 2));
      setLS('sa_sync_cfg_v1', { role: 'child', url: URL_OK });
      setLS('sa_testcfg_v1', { enabled: true, date: '2026-12-18' });
      FAKE.posts = [];
      return openApp();
    }).then(function (f) {
      return sleep(2500).then(function () {
        eq(FAKE.posts.length, 0, 'テストモード中は送信しない');
        closeApp(f);
      });
    }).then(function () {
      // 追加セットは苦手な単元から出す（実アプリの buildMission）
      localStorage.clear();
      return openApp();
    }).then(function (f) {
      var W2 = f.contentWindow, qs = W2.__SA.questions;
      var units = []; qs.forEach(function (q) { if (units.indexOf(q.unit) < 0) units.push(q.unit); });
      var weak = units[units.length - 1];
      // 全問を一度解いた状態を作り、最後の単元だけ間違えさせる（日付はテストモードで固定）
      var d = { schema: 1, progress: {}, log: [], days: {}, settings: { allowUnverified: true }, badges: {}, best: 0 };
      qs.forEach(function (q, i) {
        var ok = q.unit !== weak;
        d.progress[q.id] = { box: ok ? 1 : 0, due: '2099-01-01', correct: ok ? 1 : 0, wrong: ok ? 0 : 1, last: '2026-12-10', lastCorrect: ok, mastered: null };
        d.log.push({ ts: new Date(Date.UTC(2026, 11, 10, 0, 0, i)).toISOString(), day: '2026-12-10', id: q.id, unit: q.unit, correct: ok, ms: 4000, chosen: ok ? q.answer : (q.answer + 1) % 4, mode: 'new' });
      });
      d.days['2026-12-18'] = { newCount: 10, answered: 0, missionDone: true };
      localStorage.setItem('sa_data_v1', JSON.stringify(d));
      closeApp(f);
      return openApp().then(function (g) {
        var m = g.contentWindow.__SA.buildMission('extra');
        check(m.length > 0 && m[0].kind === 'practice' && m[0].q.unit === weak, '出題：追加セットの最初の練習問題は苦手単元（' + weak + '）',
          m.length ? m[0].kind + '/' + m[0].q.unit : 'empty');
        var m2 = g.contentWindow.__SA.buildMission('extra');
        eq(m.map(function (x) { return x.q.id; }), m2.map(function (x) { return x.q.id; }), '出題：同じ記録からは同じ問題順（決定論的）');
        eq(g.contentWindow.__SA.buildMission('normal').length, 0, '出題：通常ミッション（期限なし・新規枠使用済み）は従来どおり0問');
        closeApp(g);
      });
    });
  }

  // -------------------------------------------------------------------------
  function finish(err) {
    if (err) log(false, '実行が中断しました', String(err && err.stack || err));
    localStorage.clear();
    var fail = results.filter(function (r) { return !r.ok; }).length;
    var s = document.getElementById('summary');
    s.textContent = (fail ? 'FAIL' : 'PASS') + '：' + (results.length - fail) + '/' + results.length + ' 件合格';
    s.className = fail ? 'fail' : 'pass';
    window.__TEST_DONE = { pass: results.length - fail, fail: fail, failures: results.filter(function (r) { return !r.ok; }) };
  }

  fetch('../sync/Code.gs', { cache: 'no-store' }).then(function (r) { return r.text(); }).then(function (src) {
    (0, eval)(src);   // Code.gs の関数をグローバルに定義
    testAnalysis();
    testServer();
    return testE2E();
  }).then(function () { finish(); }, finish);
})();
