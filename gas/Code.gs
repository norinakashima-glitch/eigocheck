/**
 * 英語チェック用の API（スプレッドシートに紐づけた Apps Script に貼る）
 * 漢字読みアプリ（kanjitest）の Code.gs をもとにした。API の形（ping・questions・log・history）は同じ
 *
 * はじめに1回だけ setup() を実行する。
 *   ・「問題」「結果」「作文」「回の結果」タブを作る
 *   ・アクセスキーを作って「実行ログ」に出す
 * そのあと「デプロイ → 新しいデプロイ → ウェブアプリ」で公開する
 * （実行するユーザー：自分、アクセスできるユーザー：全員）。
 * Code.gs を差しかえたら「デプロイを管理 → 編集 → 新バージョン」（URL がかわらない）。
 *
 * 名前・問題・記録はこのスプレッドシートにだけ置く。リポジトリ（公開）には入れない。
 */

var SHEET_Q = '問題';
var SHEET_R = '結果';
var SHEET_E = '作文';
var SHEET_S = '回の結果';
var TZ = 'Asia/Tokyo';

var Q_HEADERS = ['ID', '回', 'パート', '段階', '順', '形式', '指示', '指示_日本語', '読み上げ', '本文', '問い', '絵',
  '選択肢1', '選択肢2', '選択肢3', '選択肢4', '正解', '別の正解', 'ヒント', '語数の目安', '有効', 'メモ'];
var R_HEADERS = ['記録ID', '日時', '日付', '種類', '回', 'パート', '段階', '何問目', '問題ID', '形式', '答え', '正誤',
  '空らん', '回答時間(秒)', '再生回数', '押した位置', '早すぎたタップ', '語数'];
// 内容〜つづりの誤り・コメントは Claude が採点して入れる（毎月同じルーブリック）
var E_HEADERS = ['記録ID', '日時', '回', '問題ID', '課題', '本文', '語数', 'かかった時間(分)',
  '内容(0-5)', 'まとまり(0-5)', 'ことば(0-5)', 'つづり・句読点(0-5)', 'つづりの誤り', '盾', 'コメント'];
var S_HEADERS = ['回', 'パート', '状態', '届いた段階', '盾', '正解', '問題数', '空らん', '最初の日', '最後の日', '調子', '集計した日時'];

// 出題の決め方（check.js と同じ。変えるときは両方）
var STAGES = ['Pre A1', 'A1', 'A2', 'B1'];
var START_STAGE = 'A1';
var BLOCK = 4;
var PARTS = ['聞く', '読む', '語彙', '作文'];

/* ---------- はじめの準備 ---------- */

function setup() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  ss.setSpreadsheetTimeZone(TZ);
  var props = PropertiesService.getScriptProperties();
  props.setProperty('SHEET_ID', ss.getId());

  // 何も入っていないシートが1枚だけなら、それを「問題」にする
  var sheets = ss.getSheets();
  if (!ss.getSheetByName(SHEET_Q) && sheets.length === 1 && sheets[0].getLastRow() === 0) {
    sheets[0].setName(SHEET_Q);
  }
  ensureSheet_(ss, SHEET_Q, Q_HEADERS);
  ensureSheet_(ss, SHEET_R, R_HEADERS);
  ensureSheet_(ss, SHEET_E, E_HEADERS);
  ensureSheet_(ss, SHEET_S, S_HEADERS);

  var key = props.getProperty('ACCESS_KEY');
  if (!key) {
    key = Utilities.getUuid().replace(/-/g, '').slice(0, 16);
    props.setProperty('ACCESS_KEY', key);
  }
  console.log('アクセスキー：' + key);
  console.log('問題タブの問題：' + countQuestions_() + '問');
}

/** アクセスキーをもう一度見たいとき */
function showKey() {
  console.log('アクセスキー：' + PropertiesService.getScriptProperties().getProperty('ACCESS_KEY'));
}

function ensureSheet_(ss, name, headers) {
  var sh = ss.getSheetByName(name) || ss.insertSheet(name);
  var lastCol = sh.getLastColumn();
  var cur = lastCol ? sh.getRange(1, 1, 1, lastCol).getValues()[0].map(String) : [];
  if (cur.join('') === '') {
    sh.getRange(1, 1, 1, headers.length).setValues([headers]).setFontWeight('bold');
    sh.setFrozenRows(1);
  } else {
    headers.forEach(function (h) {
      if (cur.indexOf(h) < 0) {
        sh.getRange(1, cur.length + 1).setValue(h).setFontWeight('bold');
        cur.push(h);
      }
    });
  }
  return sh;
}

/* ---------- API ---------- */

function doGet() {
  return ContentService.createTextOutput('ok');
}

function doPost(e) {
  var out;
  try {
    var body = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    var key = PropertiesService.getScriptProperties().getProperty('ACCESS_KEY');
    if (!key || body.key !== key) return json_({ ok: false, error: 'bad-key' });
    switch (body.action) {
      case 'ping': out = { ok: true, questions: countQuestions_() }; break;
      case 'questions': out = { ok: true, items: readQuestions_() }; break;
      case 'log':
        out = { ok: true, ids: writeResults_(body.rows || []) };
        maybeUpdateSummary_(body.rows || []);
        break;
      case 'history': out = { ok: true, rows: readHistory_() }; break;
      default: out = { ok: false, error: 'unknown-action' };
    }
  } catch (err) {
    out = { ok: false, error: String((err && err.message) || err) };
  }
  return json_(out);
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

function book_() {
  var id = PropertiesService.getScriptProperties().getProperty('SHEET_ID');
  return id ? SpreadsheetApp.openById(id) : SpreadsheetApp.getActiveSpreadsheet();
}

function headerMap_(sh) {
  var heads = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0];
  var map = {};
  heads.forEach(function (h, i) { map[String(h).trim()] = i; });
  return map;
}

function rowsOf_(name) {
  var sh = book_().getSheetByName(name);
  if (!sh || sh.getLastRow() < 2) return { map: sh ? headerMap_(sh) : {}, rows: [], sheet: sh };
  return {
    map: headerMap_(sh),
    rows: sh.getRange(2, 1, sh.getLastRow() - 1, sh.getLastColumn()).getValues(),
    sheet: sh
  };
}

// 「2027-01」はシートが日付にかえてしまうことがあるので、年-月にもどす
function round_(v) {
  if (v instanceof Date) return Utilities.formatDate(v, TZ, 'yyyy-MM');
  return str_(v);
}

function str_(v) {
  if (v instanceof Date) return Utilities.formatDate(v, TZ, 'yyyy-MM-dd');
  return v === null || v === undefined ? '' : String(v).trim();
}

function normStage_(s) {
  var t = String(s || '').replace(/\s+/g, '').toUpperCase();
  if (t === 'PREA1') return 'Pre A1';
  return STAGES.indexOf(t) >= 0 ? t : '';
}

function countQuestions_() {
  return readQuestions_().length;
}

function readQuestions_() {
  var t = rowsOf_(SHEET_Q);
  var m = t.map;
  var get = function (r, h) { return m[h] === undefined ? '' : str_(r[m[h]]); };
  var items = [];
  t.rows.forEach(function (r) {
    var active = m['有効'] === undefined ? true : r[m['有効']];
    if (active === false || String(active).toUpperCase() === 'FALSE') return;
    var q = {
      id: get(r, 'ID'),
      round: m['回'] === undefined ? '' : round_(r[m['回']]),
      part: get(r, 'パート'),
      stage: normStage_(get(r, '段階')),
      order: Number(get(r, '順')) || 0,
      format: get(r, '形式') || '選ぶ',
      instr: get(r, '指示'),
      instrJa: get(r, '指示_日本語'),
      audio: get(r, '読み上げ'),
      text: get(r, '本文'),
      prompt: get(r, '問い'),
      pic: get(r, '絵'),
      choices: [get(r, '選択肢1'), get(r, '選択肢2'), get(r, '選択肢3'), get(r, '選択肢4')].filter(String),
      answer: get(r, '正解'),
      alts: get(r, '別の正解').split(/[|｜,、]/).map(function (s) { return s.trim(); }).filter(String),
      hint: get(r, 'ヒント'),
      minWords: Number(get(r, '語数の目安')) || 0
    };
    if (!q.id || !q.round || PARTS.indexOf(q.part) < 0) return;
    if (q.part !== '作文' && !q.stage) return;
    if (q.format === '選ぶ' && (q.choices.length < 2 || !q.answer)) return;
    if (q.format === '書く' && !q.answer) return;
    items.push(q);
  });
  return items;
}

function writeResults_(rows) {
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    var ss = book_();
    var sh = ss.getSheetByName(SHEET_R) || ensureSheet_(ss, SHEET_R, R_HEADERS);
    var es = ss.getSheetByName(SHEET_E) || ensureSheet_(ss, SHEET_E, E_HEADERS);
    var map = headerMap_(sh);
    var emap = headerMap_(es);
    var have = {};
    if (sh.getLastRow() > 1) {
      sh.getRange(2, map['記録ID'] + 1, sh.getLastRow() - 1, 1).getValues().forEach(function (r) { have[r[0]] = true; });
    }
    var prompts = null;
    var width = sh.getLastColumn(), ewidth = es.getLastColumn();
    var out = [], eout = [], ids = [];
    rows.forEach(function (x) {
      if (!x || !x.id) return;
      ids.push(String(x.id));
      if (have[x.id]) return;
      have[x.id] = true;
      var isMood = x.kind === 'mood';
      var isEssay = x.format === '作文';
      var row = new Array(width).fill('');
      var set = function (h, v) { if (map[h] !== undefined) row[map[h]] = v; };
      set('記録ID', String(x.id));
      set('日時', x.ts ? new Date(x.ts) : new Date());
      set('日付', String(x.date || ''));
      set('種類', isMood ? '調子' : '答え');
      set('回', "'" + String(x.round || ''));   // 日付にかわらないように文字で入れる
      set('パート', String(x.part || ''));
      set('段階', String(x.stage || ''));
      set('何問目', Number(x.qno) || '');
      set('問題ID', String(x.qid || ''));
      set('形式', String(x.format || ''));
      set('答え', isEssay ? '（作文タブ）' : String(x.answer || ''));
      set('正誤', isMood || isEssay ? '' : x.correct ? '正解' : '不正解');
      set('空らん', x.blank ? '空らん' : '');
      set('回答時間(秒)', isMood ? '' : Math.round((Number(x.ms) || 0) / 100) / 10);
      set('再生回数', x.plays ? Number(x.plays) : '');
      set('押した位置', Number(x.pos) || '');
      set('早すぎたタップ', x.blocked === undefined ? '' : Number(x.blocked) || 0);
      set('語数', isEssay ? Number(x.words) || 0 : '');
      out.push(row);
      if (isEssay) {
        if (!prompts) {
          prompts = {};
          readQuestions_().forEach(function (q) { prompts[q.id] = [q.instr, q.prompt].filter(String).join(' / '); });
        }
        var erow = new Array(ewidth).fill('');
        var eset = function (h, v) { if (emap[h] !== undefined) erow[emap[h]] = v; };
        eset('記録ID', String(x.id));
        eset('日時', x.ts ? new Date(x.ts) : new Date());
        eset('回', "'" + String(x.round || ''));
        eset('問題ID', String(x.qid || ''));
        eset('課題', prompts[x.qid] || '');
        eset('本文', String(x.answer || ''));
        eset('語数', Number(x.words) || 0);
        eset('かかった時間(分)', Math.round((Number(x.ms) || 0) / 6000) / 10);
        eout.push(erow);
      }
    });
    if (out.length) sh.getRange(sh.getLastRow() + 1, 1, out.length, width).setValues(out);
    if (eout.length) es.getRange(es.getLastRow() + 1, 1, eout.length, ewidth).setValues(eout);
    return ids;
  } finally {
    lock.releaseLock();
  }
}

function readHistory_() {
  var t = rowsOf_(SHEET_R);
  var m = t.map;
  return t.rows.map(function (r) {
    var get = function (h) { return m[h] === undefined ? '' : r[m[h]]; };
    var ts = get('日時');
    return {
      id: str_(get('記録ID')),
      ts: ts instanceof Date ? ts.toISOString() : str_(ts),
      date: str_(get('日付')),
      kind: str_(get('種類')) === '調子' ? 'mood' : 'answer',
      round: round_(get('回')),
      part: str_(get('パート')),
      stage: str_(get('段階')),
      qno: Number(get('何問目')) || 0,
      qid: str_(get('問題ID')),
      format: str_(get('形式')),
      answer: str_(get('答え')),
      correct: str_(get('正誤')) === '正解',
      blank: !!str_(get('空らん')),
      ms: Math.round((Number(get('回答時間(秒)')) || 0) * 1000),
      plays: Number(get('再生回数')) || 0,
      words: Number(get('語数')) || 0
    };
  }).filter(function (x) { return x.id; });
}

/* ---------- 回の結果（パートごとの届いた段階と盾） ---------- */

/** 手で集計しなおしたいときに実行する */
function updateSummary() {
  console.log('集計しました：' + updateSummary_() + '行');
}

// パートが終わったら（または前の集計から20分たったら）作りなおす
function maybeUpdateSummary_(rows) {
  try {
    var props = PropertiesService.getScriptProperties();
    var last = Number(props.getProperty('SUMMARY_AT')) || 0;
    if (Date.now() - last < 2 * 60 * 1000 && rows.length < 2) return;
    updateSummary_();
  } catch (err) {
    PropertiesService.getScriptProperties().setProperty('SUMMARY_ERROR', String((err && err.message) || err));
  }
}

function updateSummary_() {
  var qs = readQuestions_();
  var recs = readHistory_();
  var rounds = {};
  qs.forEach(function (q) { rounds[q.round] = true; });
  var out = [];
  Object.keys(rounds).sort().forEach(function (round) {
    PARTS.forEach(function (part) {
      var items = qs.filter(function (q) { return q.round === round && q.part === part; });
      if (!items.length) return;
      var mine = recs.filter(function (r) { return r.round === round && r.part === part; });
      var answers = mine.filter(function (r) { return r.kind === 'answer'; });
      var moods = mine.filter(function (r) { return r.kind === 'mood'; }).map(function (r) { return r.answer; });
      var pl = plan_(qs, answers, round, part);
      var correct = 0, blank = 0, total = 0;
      pl.path.forEach(function (b) { correct += b.correct; blank += b.blank; total += b.total; });
      var days = answers.map(function (r) { return r.date; }).filter(String).sort();
      out.push([
        "'" + round, part,
        pl.done ? 'おわり' : answers.length ? 'とちゅう' : 'まだ',
        part === '作文' ? '' : pl.done ? (pl.reached || 'なし') : '',
        part === '作文' || !pl.done ? '' : shield_(pl.reached),
        part === '作文' ? '' : correct, part === '作文' ? answers.length : total, blank,
        days[0] || '', days[days.length - 1] || '', moods.join(' '), new Date()
      ]);
    });
  });
  var ss = book_();
  var sh = ss.getSheetByName(SHEET_S) || ensureSheet_(ss, SHEET_S, S_HEADERS);
  if (sh.getLastRow() > 1) sh.getRange(2, 1, sh.getLastRow() - 1, sh.getLastColumn()).clearContent();
  if (out.length) sh.getRange(2, 1, out.length, S_HEADERS.length).setValues(out);
  PropertiesService.getScriptProperties().setProperty('SUMMARY_AT', String(Date.now()));
  return out.length;
}

function shield_(reached) {
  var i = STAGES.indexOf(reached);
  return i < 0 ? 1 : i + 2;
}

// check.js の plan と同じ（作文は全部答えたら終わり）
function plan_(qs, answers, round, part) {
  var by = {};
  answers.forEach(function (r) { if (r.qid && !by[r.qid]) by[r.qid] = r; });
  var items = qs.filter(function (q) { return q.round === round && q.part === part; }).sort(function (a, b) {
    return (a.order - b.order) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  });
  if (part === '作文') {
    return { done: items.length > 0 && items.every(function (q) { return by[q.id]; }), path: [], reached: '' };
  }
  var stage = START_STAGE, wentDown = false, reached = '', path = [];
  for (;;) {
    var block = items.filter(function (q) { return q.stage === stage; }).slice(0, BLOCK);
    if (!block.length) return { done: path.length > 0, path: path, reached: reached };
    if (block.some(function (q) { return !by[q.id]; })) return { done: false, path: path, reached: reached };
    var correct = 0, blank = 0;
    block.forEach(function (q) { if (by[q.id].correct) correct++; if (by[q.id].blank) blank++; });
    var passed = correct >= Math.ceil(block.length * 3 / 4);
    path.push({ stage: stage, correct: correct, blank: blank, total: block.length, passed: passed });
    var idx = STAGES.indexOf(stage);
    if (passed) {
      if (idx > STAGES.indexOf(reached)) reached = stage;
      if (wentDown || idx === STAGES.length - 1) break;
      stage = STAGES[idx + 1];
    } else if (stage === START_STAGE && !wentDown && idx > 0) {
      wentDown = true;
      stage = STAGES[idx - 1];
    } else {
      break;
    }
  }
  return { done: true, path: path, reached: reached };
}
