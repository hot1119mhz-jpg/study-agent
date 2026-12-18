/* STUDY AGENT 0.5 — 学習分析（純粋関数のみ。DOM・保存・通信に触れない）
 * ブラウザでは window.SAAnalysis、Node では module.exports として使える。
 * 結果は入力だけで決まる（乱数・現在時刻を使わない）。
 */
(function (root) {
  'use strict';

  var SLOW_MS = 20 * 1000;   // app.js と同じ「時間がかかった」の基準
  var RECENT_N = 10;         // 単元ごとの直近の回答数

  function median(arr) {
    if (!arr.length) return null;
    var s = arr.slice().sort(function (a, b) { return a - b; });
    var m = Math.floor(s.length / 2);
    return s.length % 2 ? s[m] : Math.round((s[m - 1] + s[m]) / 2);
  }

  /**
   * 単元別の正答率・誤答傾向・回答時間を集計する。
   * log: [{ts, day, id, unit, correct, ms, chosen, mode}]（mode='recheck' は同日確認なので除く）
   * qmap: {id: {unit, choices, answer}}（無くてもよい）
   * 返り値: { units: [{unit, n, correct, wrong, rate, recentRate, medianMs, avgMs, slowRate, weakScore, confusions}], total }
   *   confusions: その単元で多い誤答 [{id, chosen, count}]（多い順・最大3件）
   *   weakScore: 0〜1。大きいほど苦手。少数の回答で極端にならないよう (誤答+1)/(回答+2) を使い、遅さを少し加える
   */
  function analyze(log, qmap) {
    qmap = qmap || {};
    var byUnit = {}, order = [];
    (log || []).forEach(function (r) {
      if (!r || r.mode === 'recheck') return;
      var u = r.unit || (qmap[r.id] && qmap[r.id].unit) || '不明';
      if (!byUnit[u]) { byUnit[u] = { unit: u, rows: [] }; order.push(u); }
      byUnit[u].rows.push(r);
    });
    var total = { n: 0, correct: 0 };
    var units = order.map(function (u) {
      var rows = byUnit[u].rows;
      var n = rows.length;
      var c = rows.filter(function (r) { return r.correct; }).length;
      var ms = rows.map(function (r) { return r.ms; });
      var slow = rows.filter(function (r) { return r.ms >= SLOW_MS; }).length;
      var recent = rows.slice(-RECENT_N);
      var rc = recent.filter(function (r) { return r.correct; }).length;
      var conf = {}, confOrder = [];
      rows.forEach(function (r) {
        if (r.correct || r.chosen === null || r.chosen === undefined) return;
        var k = r.id + '#' + r.chosen;
        if (!conf[k]) { conf[k] = { id: r.id, chosen: r.chosen, count: 0 }; confOrder.push(k); }
        conf[k].count++;
      });
      var confusions = confOrder.map(function (k) { return conf[k]; })
        .sort(function (a, b) { return b.count - a.count || (a.id < b.id ? -1 : a.id > b.id ? 1 : a.chosen - b.chosen); })
        .slice(0, 3);
      total.n += n; total.correct += c;
      var slowRate = n ? slow / n : 0;
      return {
        unit: u, n: n, correct: c, wrong: n - c,
        rate: n ? c / n : null,
        recentRate: recent.length ? rc / recent.length : null,
        medianMs: median(ms),
        avgMs: n ? Math.round(ms.reduce(function (s, x) { return s + x; }, 0) / n) : null,
        slowRate: slowRate,
        weakScore: Math.round(((n - c + 1) / (n + 2) * 0.85 + slowRate * 0.15) * 1000) / 1000,
        confusions: confusions
      };
    });
    total.rate = total.n ? total.correct / total.n : null;
    return { units: units, total: total };
  }

  /** 苦手な順の単元（回答が minN 未満の単元は判断材料が少ないので後ろ） */
  function weakUnits(result, minN) {
    minN = minN || 3;
    return result.units.slice().sort(function (a, b) {
      var ea = a.n >= minN ? 1 : 0, eb = b.n >= minN ? 1 : 0;
      return (eb - ea) || (b.weakScore - a.weakScore) || (b.wrong - a.wrong) || (a.unit < b.unit ? -1 : a.unit > b.unit ? 1 : 0);
    });
  }

  /**
   * 復習（練習）候補を苦手な単元から順に並べる。
   * questions: [{id, unit}]（既習のもの）, progress: {id: {correct, wrong, box}}, result: analyze() の結果
   * 同じ単元が続きすぎないよう、苦手単元の順に 1 問ずつ取り出す（ラウンドロビン）。
   * 単元の中では「誤答率が高い → 誤答が多い → 箱が小さい → ID」の順。
   */
  function orderPractice(questions, progress, result) {
    var score = {};
    result.units.forEach(function (u) { score[u.unit] = u.weakScore; });
    function qWeak(p) { var n = p.correct + p.wrong; return n ? p.wrong / n : 0; }
    var groups = {}, unitOrder = [];
    questions.forEach(function (q) {
      if (!progress[q.id]) return;
      if (!groups[q.unit]) { groups[q.unit] = []; unitOrder.push(q.unit); }
      groups[q.unit].push(q);
    });
    unitOrder.sort(function (a, b) {
      var sa = score[a] === undefined ? 0.5 : score[a], sb = score[b] === undefined ? 0.5 : score[b];
      return (sb - sa) || (a < b ? -1 : a > b ? 1 : 0);
    });
    unitOrder.forEach(function (u) {
      groups[u].sort(function (a, b) {
        var pa = progress[a.id], pb = progress[b.id];
        return (qWeak(pb) - qWeak(pa)) || (pb.wrong - pa.wrong) || (pa.box - pb.box) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
      });
    });
    var out = [], left = true;
    for (var i = 0; left; i++) {
      left = false;
      unitOrder.forEach(function (u) { if (groups[u][i]) { out.push(groups[u][i]); left = true; } });
    }
    return out;
  }

  var api = { analyze: analyze, weakUnits: weakUnits, orderPractice: orderPractice, median: median, SLOW_MS: SLOW_MS };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.SAAnalysis = api;
})(typeof self !== 'undefined' ? self : this);
