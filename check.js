/*
 * 出題の決め方（画面を持たない計算だけ。テストは test/check.test.js）
 *
 * - 1回（月1回）は4つのパート：聞く・読む・語彙・作文
 * - 聞く・読む・語彙は段階（Pre A1 → A1 → A2 → B1）を、4問ずつのかたまりで出す
 *   A1 から始めて、かたまりの4問中3問以上正解なら次の段階へ。そうでなければそのパートは終わり
 *   A1 で2問以下のときだけ、Pre A1 のかたまりをやって終わる
 * - どこまで進んだかは、端末に別に保存せず、記録（答えた問題）から毎回たどりなおす
 *   （途中でやめても続きから。端末をかえても、シートの記録から同じところに戻れる）
 * - 作文は段階なし。その回の作文の問題を順に全部
 * - 盾（1〜5）は届いた段階で決める：なし 1、Pre A1 2、A1 3、A2 4、B1 5
 */
(function (root) {
  'use strict';

  var STAGES = ['Pre A1', 'A1', 'A2', 'B1'];
  var START_STAGE = 'A1';
  var BLOCK = 4;
  var PARTS = [
    { id: '聞く', en: 'Listening', ja: 'きく', icon: '🎧', staged: true },
    { id: '読む', en: 'Reading', ja: 'よむ', icon: '📖', staged: true },
    { id: '語彙', en: 'Words & Spelling', ja: 'ことば・つづり', icon: '🔤', staged: true },
    { id: '作文', en: 'Writing', ja: 'かく', icon: '✏️', staged: false }
  ];
  var FORMAT_CHOICE = '選ぶ';
  var FORMAT_TYPE = '書く';
  var FORMAT_ESSAY = '作文';
  var KIND_ANSWER = 'answer';
  var KIND_MOOD = 'mood';

  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function localDate(d) {
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  }

  // シートの書き方のゆれ（PreA1、pre a1、ａ１ など）をそろえる
  function normStage(s) {
    var t = String(s || '').replace(/[Ａ-Ｚａ-ｚ０-９]/g, function (c) {
      return String.fromCharCode(c.charCodeAt(0) - 0xFEE0);
    }).replace(/\s+/g, '').toUpperCase();
    if (t === 'PREA1') return 'Pre A1';
    return STAGES.indexOf(t) >= 0 ? t : '';
  }
  function partOf(id) {
    for (var i = 0; i < PARTS.length; i++) if (PARTS[i].id === id) return PARTS[i];
    return null;
  }

  // いちばん新しい回（「2027-01」のような文字。大きいほど新しい）
  function latestRound(questions) {
    var r = '';
    (questions || []).forEach(function (q) { if (q.round && q.round > r) r = q.round; });
    return r;
  }

  function byOrder(a, b) {
    var x = Number(a.order) || 0, y = Number(b.order) || 0;
    if (x !== y) return x - y;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  }

  function partItems(questions, round, part) {
    return (questions || []).filter(function (q) { return q.round === round && q.part === part; }).sort(byOrder);
  }

  function blockItems(questions, round, part, stage) {
    return partItems(questions, round, part).filter(function (q) { return normStage(q.stage) === stage; }).slice(0, BLOCK);
  }

  // かたまりの合格ライン：4問なら3問。問題が少ないときも4分の3（切り上げ）
  function passMark(n) { return Math.ceil(n * 3 / 4); }

  function answersFor(records, round, part) {
    var by = {};
    (records || []).forEach(function (r) {
      if (r.kind && r.kind !== KIND_ANSWER) return;
      if (r.round !== round || r.part !== part || !r.qid) return;
      if (!by[r.qid]) by[r.qid] = r;   // 同じ問題を2回答えていたら、はじめの答え
    });
    return by;
  }

  /*
   * 次に出す問題。返すもの：
   *   done      このパートが終わったか
   *   item      次の問題（done のときは null）
   *   stage     いまの段階
   *   pos/size  かたまりの中の何問目（0から）と、かたまりの問題数
   *   path      終わったかたまり [{stage, correct, blank, total, passed}]
   *   reached   届いた段階（どこも合格していなければ ''）
   *   answered  このパートで答えた数
   */
  function plan(questions, records, round, part) {
    var by = answersFor(records, round, part);
    var answered = Object.keys(by).length;
    var p = partOf(part);
    if (p && !p.staged) {
      var all = partItems(questions, round, part);
      for (var i = 0; i < all.length; i++) {
        if (!by[all[i].id]) {
          return { done: false, item: all[i], stage: '', pos: i, size: all.length, path: [], reached: '', answered: answered };
        }
      }
      return { done: all.length > 0, item: null, stage: '', pos: all.length, size: all.length, path: [], reached: '', answered: answered };
    }

    var stage = START_STAGE, wentDown = false, reached = '', path = [];
    for (;;) {
      var items = blockItems(questions, round, part, stage);
      if (!items.length) {
        // その段階の問題がない：A1 がないなら出せるものがない。上の段階がないなら、そこで終わり
        return { done: path.length > 0, item: null, stage: stage, pos: 0, size: 0, path: path, reached: reached, answered: answered };
      }
      for (var k = 0; k < items.length; k++) {
        if (!by[items[k].id]) {
          return { done: false, item: items[k], stage: stage, pos: k, size: items.length, path: path, reached: reached, answered: answered };
        }
      }
      var correct = 0, blank = 0;
      items.forEach(function (q) { var r = by[q.id]; if (r.correct) correct++; if (r.blank) blank++; });
      var passed = correct >= passMark(items.length);
      path.push({ stage: stage, correct: correct, blank: blank, total: items.length, passed: passed });
      var idx = STAGES.indexOf(stage);
      if (passed) {
        if (STAGES.indexOf(stage) > STAGES.indexOf(reached)) reached = stage;
        if (wentDown || idx === STAGES.length - 1) break;
        stage = STAGES[idx + 1];
      } else if (stage === START_STAGE && !wentDown && idx > 0) {
        wentDown = true;
        stage = STAGES[idx - 1];
      } else {
        break;
      }
    }
    return { done: true, item: null, stage: stage, pos: 0, size: 0, path: path, reached: reached, answered: answered };
  }

  function shield(reached) {
    var i = STAGES.indexOf(reached);
    return i < 0 ? 1 : i + 2;
  }

  // 4つのパートの進みぐあい（ホームと親のメニュー用）
  function summary(questions, records, round) {
    return PARTS.map(function (p) {
      var pl = plan(questions, records, round, p.id);
      var hasItems = partItems(questions, round, p.id).length > 0;
      var status = !hasItems ? 'なし' : pl.done ? 'おわり' : pl.answered ? 'とちゅう' : 'まだ';
      var correct = 0, blank = 0, total = 0;
      pl.path.forEach(function (b) { correct += b.correct; blank += b.blank; total += b.total; });
      return {
        part: p, status: status, reached: pl.reached, path: pl.path, answered: pl.answered,
        shield: p.staged && pl.done ? shield(pl.reached) : 0,
        correct: correct, blank: blank, total: total
      };
    });
  }

  /* ---------- 書く問題の採点 ---------- */
  // 大文字小文字、前後と間の空白、ゆれやすい記号、文の終わりの . ! ? は気にしない
  function normAnswer(s) {
    return String(s || '')
      .replace(/[Ａ-Ｚａ-ｚ０-９]/g, function (c) { return String.fromCharCode(c.charCodeAt(0) - 0xFEE0); })
      .replace(/[‘’`´]/g, "'")
      .replace(/[“”]/g, '"')
      .replace(/\s+/g, ' ')
      .trim()
      .replace(/[.!?]+$/, '')
      .trim()
      .toLowerCase();
  }
  function checkTyped(text, q) {
    var a = normAnswer(text);
    if (!a) return false;
    return [q.answer].concat(q.alts || []).some(function (x) { return x && normAnswer(x) === a; });
  }

  function wordCount(text) {
    return String(text || '').split(/\s+/).filter(function (w) { return /[A-Za-z0-9]/.test(w); }).length;
  }

  // 「a _ _ _ _ (5)」のようなヒント。シートのヒントの列に「first」と書いたときに作る
  function letterHint(answer) {
    var w = String(answer || '').trim();
    if (!w) return '';
    var rest = [];
    for (var i = 1; i < w.length; i++) rest.push(w[i] === ' ' ? ' ' : '_');
    return w[0] + ' ' + rest.join(' ') + '  (' + w.replace(/\s/g, '').length + ')';
  }

  function shuffle(arr, rng) {
    var a = arr.slice();
    rng = rng || Math.random;
    for (var i = a.length - 1; i > 0; i--) {
      var j = Math.floor(rng() * (i + 1));
      var t = a[i]; a[i] = a[j]; a[j] = t;
    }
    return a;
  }

  // 選択肢：正解と誤答を混ぜる。Yes／No は順番をかえない
  function choicesFor(q, rng) {
    var list = (q.choices || []).filter(String).map(function (t) { return { text: t, correct: normAnswer(t) === normAnswer(q.answer) }; });
    var yn = list.length === 2 && list.every(function (c) { return /^(yes|no)$/i.test(c.text); });
    return yn ? list : shuffle(list, rng);
  }

  // 選択肢がぜんぶ絵文字（文字なし）なら、大きく出す
  function isPictureChoices(list) {
    return list.length > 0 && list.every(function (c) { return !/[A-Za-z0-9\u3040-\u30ff\u4e00-\u9fff]/.test(c.text); });
  }

  // 読み上げの文：「A: …」「B: …」で話す人をかえる。1行ずつ
  function audioLines(text) {
    return String(text || '').split(/\n|\|/).map(function (l) { return l.trim(); }).filter(String).map(function (l) {
      var m = l.match(/^([A-Z][A-Za-z]*)\s*:\s*(.+)$/);
      return m ? { who: m[1], text: m[2] } : { who: '', text: l };
    });
  }

  function escapeHtml(s) {
    return String(s === undefined || s === null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  // 問題文の ___（下線3つ以上）を空らんの印にする
  function gapHtml(text) {
    return escapeHtml(text).replace(/_{3,}/g, '<span class="gap" aria-label="blank">&nbsp;</span>').replace(/\n/g, '<br>');
  }

  var api = {
    STAGES: STAGES, START_STAGE: START_STAGE, BLOCK: BLOCK, PARTS: PARTS,
    FORMAT_CHOICE: FORMAT_CHOICE, FORMAT_TYPE: FORMAT_TYPE, FORMAT_ESSAY: FORMAT_ESSAY,
    KIND_ANSWER: KIND_ANSWER, KIND_MOOD: KIND_MOOD,
    localDate: localDate, normStage: normStage, partOf: partOf, latestRound: latestRound,
    partItems: partItems, blockItems: blockItems, passMark: passMark, plan: plan, shield: shield, summary: summary,
    normAnswer: normAnswer, checkTyped: checkTyped, wordCount: wordCount, letterHint: letterHint,
    shuffle: shuffle, choicesFor: choicesFor, isPictureChoices: isPictureChoices, audioLines: audioLines,
    escapeHtml: escapeHtml, gapHtml: gapHtml
  };
  root.EnglishCheck = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof self !== 'undefined' ? self : this);
