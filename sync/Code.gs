/**
 * STUDY AGENT 0.5 — 記録の共有サーバー（Google Apps Script・スプレッドシートに紐づけて使う）
 *
 *   子どもの端末  --POST-->  このスクリプト  --> シート「log」（学習履歴）/「state」（最新状態）
 *   保護者の端末  --GET--->  このスクリプト  --> {ok, meta:{state, receivedAt, appVersion}, log}
 *
 * 守ること
 *   - 学習履歴は消さない。reset（全件の送り直し）を受けたら、今のシートを「log_old_日時」に退避してから作り直す。
 *   - 同じ回答を二度書かない（ts + id + mode で重複を除く）。再送・二重送信・通信切断後の再試行に耐える。
 *   - 同時に来た送信は LockService で 1 件ずつ処理する。
 *   - 受け取る形は厳しく検査し、想定外の値は保存しない。
 *   - 秘密情報・個人名はこのファイルに書かない。ウェブアプリの URL は合言葉として扱い、公開しない。
 *
 * 設定方法は SETUP.md を参照。
 */

var SA_APP = 'STUDY AGENT';
var SA_PROTOCOL = 1;
var SA_MAX_BODY = 2000000;      // 2MB まで
var SA_MAX_ROWS = 500;          // クライアントの SYNC_BATCH と同じ
var SA_LOG = 'log';
var SA_STATE = 'state';
var SA_HEADER = ['ts', 'day', 'id', 'unit', 'correct', 'ms', 'chosen', 'mode'];
var SA_CHUNK = 40000;           // セル 1 つの上限（50,000 文字）より小さく分ける
var SA_PROP_ID = 'SA_SHEET_ID'; // スクリプト プロパティに保存するスプレッドシート ID
var SA_NOT_SET_UP = 'セットアップ未実行（SETUP.md の「setup を実行」）';

/**
 * 最初に 1 回だけ、Apps Script のエディタで実行する（SETUP.md 手順 1-4）。
 * ウェブアプリとして動くときは getActiveSpreadsheet() が使えないため（Google の公式説明）、
 * ここで親スプレッドシートの ID を保存し、doGet / doPost は ID で開く。
 */
function setup() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  if (!ss) throw new Error('スプレッドシートの「拡張機能 → Apps Script」から開いたエディタで実行してください');
  PropertiesService.getScriptProperties().setProperty(SA_PROP_ID, ss.getId());
  saLogSheet_(ss);
  Logger.log('設定完了：このスプレッドシートに記録します');
  return ss.getId();
}

/** ウェブアプリ実行中に使うスプレッドシート。未設定なら null */
function saSpreadsheet_() {
  var id = PropertiesService.getScriptProperties().getProperty(SA_PROP_ID);
  return id ? SpreadsheetApp.openById(id) : null;
}

function doPost(e) {
  return saJson_(saHandlePost_(e && e.postData ? e.postData.contents : ''));
}

function doGet() {
  return saJson_(saHandleGet_());
}

// ---------------------------------------------------------------------------
// 本体（テストから直接呼べるよう、Apps Script 固有の入出力と分けている）
// ---------------------------------------------------------------------------
function saHandlePost_(text) {
  if (typeof text !== 'string' || !text || text.length > SA_MAX_BODY) return { ok: false, error: 'bad size' };
  var body;
  try { body = JSON.parse(text); } catch (err) { return { ok: false, error: 'bad json' }; }
  var v = saValidateBody_(body);
  if (!v.ok) return v;

  var lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) return { ok: false, error: 'busy' };
  try {
    var ss = saSpreadsheet_();
    if (!ss) return { ok: false, error: SA_NOT_SET_UP };
    var sheet = saLogSheet_(ss);
    if (body.reset === true) {
      // 退避してから新しいシートを作る（削除しない）
      if (sheet.getLastRow() > 1) {
        var base = SA_LOG + '_old_' + Utilities.formatDate(new Date(), 'Etc/UTC', "yyyyMMdd'T'HHmmss'Z'");
        var name = base;
        for (var n = 2; ss.getSheetByName(name); n++) name = base + '_' + n;   // 同じ秒に 2 回来ても上書きしない
        sheet.setName(name);
        sheet = saLogSheet_(ss);
      }
    }
    var seen = saExistingKeys_(sheet);
    var add = [];
    v.rows.forEach(function (r) {
      var k = saKey_(r.ts, r.id, r.mode);
      if (seen[k]) return;
      seen[k] = true;
      add.push([r.ts, r.day, r.id, r.unit, r.correct ? 'TRUE' : 'FALSE', String(r.ms), r.chosen === null ? '' : String(r.chosen), r.mode]);
    });
    if (add.length) {
      var range = sheet.getRange(sheet.getLastRow() + 1, 1, add.length, SA_HEADER.length);
      range.setNumberFormat('@');   // 日付や TRUE を勝手に変換させない
      range.setValues(add);
    }
    saWriteState_(ss, { state: body.state, receivedAt: new Date().toISOString(), appVersion: String(body.appVersion || '').slice(0, 20) });
    return { ok: true, added: add.length, total: sheet.getLastRow() - 1 };
  } finally {
    lock.releaseLock();
  }
}

function saHandleGet_() {
  var ss = saSpreadsheet_();
  if (!ss) return { ok: false, error: SA_NOT_SET_UP };
  var meta = saReadState_(ss);
  var sheet = ss.getSheetByName(SA_LOG);
  var log = [];
  if (sheet && sheet.getLastRow() > 1) {
    sheet.getRange(2, 1, sheet.getLastRow() - 1, SA_HEADER.length).getDisplayValues().forEach(function (c) {
      log.push({ ts: c[0], day: c[1], id: c[2], unit: c[3], correct: c[4] === 'TRUE', ms: Number(c[5]),
        chosen: c[6] === '' ? null : Number(c[6]), mode: c[7] });
    });
  }
  return { ok: true, meta: meta, log: log };
}

// ---------------------------------------------------------------------------
// 検査
// ---------------------------------------------------------------------------
function saIsDay_(s) { return typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s); }
function saSafeId_(s) { return typeof s === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(s); }

function saValidateBody_(b) {
  if (!b || typeof b !== 'object' || b.app !== SA_APP || b.v !== SA_PROTOCOL) return { ok: false, error: 'bad app' };
  if (!Array.isArray(b.log) || b.log.length > SA_MAX_ROWS) return { ok: false, error: 'bad log' };
  if (!b.state || typeof b.state !== 'object' || Array.isArray(b.state)) return { ok: false, error: 'bad state' };
  var rows = [];
  for (var i = 0; i < b.log.length; i++) {
    var r = b.log[i];
    if (!r || typeof r.ts !== 'string' || r.ts.length > 40 || isNaN(Date.parse(r.ts)) || !saIsDay_(r.day) || !saSafeId_(r.id) ||
        typeof r.correct !== 'boolean' || typeof r.ms !== 'number' || !isFinite(r.ms) || r.ms < 0 ||
        !(r.chosen === null || r.chosen === undefined || (r.chosen >= 0 && r.chosen <= 3 && r.chosen % 1 === 0)) ||
        typeof r.mode !== 'string' || !/^[a-z]{1,16}$/.test(r.mode)) {
      return { ok: false, error: 'bad row ' + i };
    }
    rows.push({ ts: r.ts, day: r.day, id: r.id, unit: typeof r.unit === 'string' ? r.unit.slice(0, 100) : '',
      correct: r.correct, ms: Math.round(r.ms), chosen: r.chosen === undefined ? null : r.chosen, mode: r.mode });
  }
  return { ok: true, rows: rows };
}

// ---------------------------------------------------------------------------
// シート操作
// ---------------------------------------------------------------------------
function saKey_(ts, id, mode) { return ts + '|' + id + '|' + mode; }

function saLogSheet_(ss) {
  var sh = ss.getSheetByName(SA_LOG);
  if (!sh) {
    sh = ss.insertSheet(SA_LOG);
    sh.getRange(1, 1, 1, SA_HEADER.length).setValues([SA_HEADER]);
  }
  return sh;
}

function saExistingKeys_(sheet) {
  var seen = {};
  var n = sheet.getLastRow() - 1;
  if (n <= 0) return seen;
  sheet.getRange(2, 1, n, SA_HEADER.length).getDisplayValues().forEach(function (c) { seen[saKey_(c[0], c[2], c[7])] = true; });
  return seen;
}

function saWriteState_(ss, meta) {
  var sh = ss.getSheetByName(SA_STATE) || ss.insertSheet(SA_STATE);
  var s = JSON.stringify(meta);
  var parts = [];
  for (var i = 0; i < s.length; i += SA_CHUNK) parts.push([s.slice(i, i + SA_CHUNK)]);
  sh.clearContents();
  var range = sh.getRange(1, 1, parts.length, 1);
  range.setNumberFormat('@');
  range.setValues(parts);
}

function saReadState_(ss) {
  var sh = ss.getSheetByName(SA_STATE);
  if (!sh || sh.getLastRow() < 1) return null;
  var s = sh.getRange(1, 1, sh.getLastRow(), 1).getDisplayValues().map(function (c) { return c[0]; }).join('');
  try { return JSON.parse(s); } catch (err) { return null; }
}

function saJson_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}
