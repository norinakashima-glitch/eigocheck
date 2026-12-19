/*
 * English Check（月1回の英語チェック）の画面
 * 漢字読みアプリ（kanjitest）の app.js をもとにした。通信・記録・設定・親のメニュー・おためしは同じ作り
 * ちがうところ：
 *   - 4つのパート（聞く・読む・語彙・作文）を選んでやる。途中でやめても続きから
 *   - 1問ごとの正誤は出さない（答えたことに小さな演出）。まちがえたときの選びなおしもしない
 *   - 書く問題は「わからない」で空らんにできる。空らんは誤答と分けて記録する
 *   - 保存の名前は ec_ ではじめる（同じ github.io にある漢字アプリの記録とまざらないように）
 */
(function () {
  'use strict';

  var C = window.EnglishCheck;
  var S = window.KanjiSound;
  var FX = window.KanjiFx;
  var V = window.EnglishVoice;
  var KEYS = {
    config: 'ec_config',
    questions: 'ec_questions',
    log: 'ec_log',
    outbox: 'ec_outbox',
    demoDevice: 'ec_demo_device',
    reconciled: 'ec_reconciled',
    draft: 'ec_draft:'
  };
  var MOODS = [
    { face: '😀', label: 'げんき' },
    { face: '😐', label: 'ふつう' },
    { face: '😴', label: 'つかれた' }
  ];
  var INTRO = {
    '聞く': ['Listen and choose the answer.', 'えいごを きいて、こたえを えらぼう。1もんに 2かいまで きけるよ。'],
    '読む': ['Read and choose the answer.', 'よんで、こたえを えらぼう。'],
    '語彙': ['Write one word.', 'えいごの ことばを 1つ かこう。わからない ときは「わからない」で つぎへ すすめるよ。'],
    '作文': ['Look and write.', 'えを みて かこう。じかんは きに しなくて いいよ。']
  };
  var app = document.getElementById('app');
  var screen = '';
  var installPrompt = null;
  var esc = C.escapeHtml;

  /* ---------- ほぞん ---------- */
  function load(k, fallback) {
    try {
      var v = localStorage.getItem(k);
      return v ? JSON.parse(v) : fallback;
    } catch (e) { return fallback; }
  }
  function save(k, v) {
    try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch (e) { return false; }
  }
  function drop(k) { try { localStorage.removeItem(k); } catch (e) { /* なにもしない */ } }
  function today() { return C.localDate(new Date()); }
  function uuid() {
    if (window.crypto && crypto.randomUUID) return crypto.randomUUID();
    return 'r' + Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
  }
  // おためし専用の端末（親のスマホやPC）。答えても記録しない
  function isDemoDevice() { return load(KEYS.demoDevice, false) === true; }
  function getConfig() {
    var c = load(KEYS.config, null);
    return c && c.url && c.key ? c : null;
  }

  // せっていリンク（#u=...&k=...）で開いたときに保存する。# 以降はサーバーに送られない
  function readHashConfig() {
    var h = location.hash.slice(1);
    if (!h) return false;
    var p = new URLSearchParams(h);
    var u = p.get('u'), k = p.get('k');
    history.replaceState(null, '', location.pathname + location.search);
    if (u && k) {
      save(KEYS.config, { url: u, key: k });
      if (p.get('d') === '1') save(KEYS.demoDevice, true);
      return true;
    }
    return false;
  }

  /* ---------- つうしん ---------- */
  function api(action, extra, timeoutMs) {
    var cfg = getConfig();
    if (!cfg) return Promise.reject(new Error('no-config'));
    var body = Object.assign({ key: cfg.key, action: action }, extra || {});
    var ctrl = new AbortController();
    var timer = setTimeout(function () { ctrl.abort(); }, timeoutMs || 12000);
    // 文字列を送ると text/plain になり、Apps Script でも事前確認なしで通る
    return fetch(cfg.url, { method: 'POST', body: JSON.stringify(body), signal: ctrl.signal, redirect: 'follow' })
      .then(function (res) { return res.json(); })
      .then(function (d) {
        clearTimeout(timer);
        if (!d || !d.ok) throw new Error((d && d.error) || 'error');
        return d;
      }, function (e) { clearTimeout(timer); throw e; });
  }

  function questions() {
    var c = load(KEYS.questions, null);
    return c && c.items ? c.items : [];
  }
  function round() { return C.latestRound(questions()); }
  function refreshQuestions() {
    return api('questions').then(function (d) {
      save(KEYS.questions, { at: new Date().toISOString(), items: d.items || [] });
      return d.items || [];
    });
  }

  var syncing = null;
  function syncNow() {
    if (syncing) return syncing;
    if (!getConfig() || navigator.onLine === false) return Promise.resolve(false);
    var box = load(KEYS.outbox, []);
    if (!box.length) return Promise.resolve(true);
    var batch = box.slice(0, 100);
    syncing = api('log', { rows: batch }, 25000).then(function (d) {
      var ok = {};
      (d.ids || []).forEach(function (id) { ok[id] = true; });
      var rest = load(KEYS.outbox, []).filter(function (r) { return !ok[r.id]; });
      save(KEYS.outbox, rest);
      syncing = null;
      if (rest.length && batch.length === 100) return syncNow();
      return true;
    }).catch(function () { syncing = null; return false; });
    return syncing;
  }

  // シートの「結果」を正にして、端末の記録をそろえる（ひらいたとき1日1回。「おうちのひと」のボタンでは いつでも）
  // シートで消した記録は端末からも消え、シートにあって端末にない記録は足される（端末をかえても続きからできる）
  function reconcileLog(force) {
    if (!getConfig()) return Promise.reject(new Error('no-config'));
    var t = today();
    if (!force && load(KEYS.reconciled, '') === t && load(KEYS.log, []).length) return Promise.resolve(null);
    var before = {};
    load(KEYS.log, []).forEach(function (r) { before[r.id] = true; });
    return syncNow().then(function () { return api('history', {}, 25000); }).then(function (d) {
      var rows = d.rows || [];
      var keep = {};
      rows.forEach(function (r) { keep[r.id] = true; });
      var extra = load(KEYS.outbox, []).concat(load(KEYS.log, []).filter(function (r) { return !before[r.id]; }));
      var merged = rows.slice();
      extra.forEach(function (r) { if (!keep[r.id]) { keep[r.id] = true; merged.push(r); } });
      save(KEYS.log, merged);
      save(KEYS.reconciled, t);
      return merged.length;
    });
  }
  function loadHistory(force) {
    if (isDemoDevice()) return Promise.resolve(null);
    return reconcileLog(!!force).catch(function () { return null; });
  }

  /* ---------- きろく（おためしのときは、端末のメモリだけに置いて送らない） ---------- */
  var demoMode = false, demoOneTime = false, demoLog = [];
  function records() { return demoMode ? demoLog : load(KEYS.log, []); }
  function addRecord(rec) {
    if (demoMode) { demoLog.push(rec); return; }
    var log = load(KEYS.log, []);
    log.push(rec);
    save(KEYS.log, log);
    var box = load(KEYS.outbox, []);
    box.push(rec);
    save(KEYS.outbox, box);
    syncNow();
  }
  function startDemo(oneTime) {
    demoMode = true;
    demoOneTime = oneTime;
    demoLog = [];
    S.unlock();
    renderHome();
  }
  function stopDemo() {
    var back = demoOneTime;
    demoMode = isDemoDevice();
    demoOneTime = false;
    demoLog = [];
    if (back) renderParent(); else renderHome();
  }
  function demoBanner() {
    return '<div class="demo-banner" role="note"><span>おためし中：きろくしません</span>' +
      (isDemoDevice() && !demoOneTime ? '' : '<button class="text-btn" data-act="stop-demo">やめる</button>') + '</div>';
  }
  function bindDemo() {
    var b = app.querySelector('[data-act="stop-demo"]');
    if (b) b.addEventListener('click', stopDemo);
  }

  /* ---------- がめん：ホーム ---------- */
  function soundLabel() { return S.enabled() ? '🔊 おと オン' : '🔇 おと オフ'; }
  function fxLabel() { return FX.enabled() ? '✨ うごき オン' : '・ うごき オフ'; }

  function renderHome(notice) {
    if (reloadPending) { location.reload(); return; }
    screen = 'home';
    FX.clear();
    if (V) V.stop();
    var r = round();
    var body;
    if (!questions().length || !r) {
      body = '<p class="notice">もんだいを まだ よみこめていません。インターネットに つないで、もういちど ひらいてね。</p>' +
        '<button class="chunky go start" data-act="retry">よみこむ</button>';
    } else {
      var sum = C.summary(questions(), records(), r).filter(function (s) { return s.status !== 'なし'; });
      var left = sum.filter(function (s) { return s.status !== 'おわり'; }).length;
      body =
        (left === 0 ? '<p class="done-note">ALL CLEAR!<span>' + sum.length + 'つ ぜんぶ やりきった！</span></p>' : '') +
        '<ul class="parts">' + sum.map(function (s) {
          var tag = s.status === 'おわり' ? '<b class="tag done">✓ できた</b>' :
            s.status === 'とちゅう' ? '<b class="tag mid">つづきから</b>' : '<b class="tag">はじめる</b>';
          return '<li><button class="part-btn' + (s.status === 'おわり' ? ' is-done' : '') + '" data-part="' + esc(s.part.id) + '"' +
            (s.status === 'おわり' ? ' disabled' : '') + '>' +
            '<span class="picon" aria-hidden="true">' + s.part.icon + '</span>' +
            '<span class="pname">' + esc(s.part.en) + '<small>' + esc(s.part.ja) + '</small></span>' + tag + '</button></li>';
        }).join('') + '</ul>';
    }
    app.innerHTML =
      '<section class="home">' +
      (demoMode ? demoBanner() : '') +
      '<h1 class="title">English Check<small>えいごチェック' + (r ? '　' + esc(r) : '') + '</small></h1>' +
      (notice ? '<p class="notice">' + esc(notice) + '</p>' : '') +
      body +
      '<div class="foot">' +
      '<button class="text-btn" data-act="sound" aria-pressed="' + S.enabled() + '">' + soundLabel() + '</button>' +
      '<button class="text-btn" data-act="fx" aria-pressed="' + FX.enabled() + '">' + fxLabel() + '</button>' +
      '<button class="text-btn" data-act="parent">おうちのひと</button>' +
      '</div>' +
      '</section>';
    bindDemo();
    app.querySelectorAll('[data-part]').forEach(function (b) {
      b.addEventListener('click', function () { S.unlock(); startPart(b.getAttribute('data-part')); });
    });
    app.querySelectorAll('[data-act]').forEach(function (b) {
      b.addEventListener('click', function () {
        var a = b.getAttribute('data-act');
        if (a === 'sound') {
          S.setEnabled(!S.enabled());
          b.setAttribute('aria-pressed', String(S.enabled()));
          b.textContent = soundLabel();
          if (S.enabled()) S.play('correct');
        } else if (a === 'fx') {
          FX.setEnabled(!FX.enabled());
          b.setAttribute('aria-pressed', String(FX.enabled()));
          b.textContent = fxLabel();
          if (FX.active()) {
            var rc = b.getBoundingClientRect();
            FX.burst(rc.left + rc.width / 2, rc.top + rc.height / 2, 12, 80, 600);
          }
        } else if (a === 'parent') renderParent();
        else if (a === 'retry') {
          b.disabled = true;
          refreshQuestions().then(function () { renderHome(); },
            function () { renderHome('まだ つながりません。インターネットを たしかめてね。'); });
        }
      });
    });
  }

  /* ---------- パートのはじめ ---------- */
  var cur = null;   // { round, part }
  function startPart(part) {
    cur = { round: round(), part: part };
    var t = today();
    var asked = records().some(function (r) { return r.kind === C.KIND_MOOD && r.date === t; });
    if (asked) renderIntro(); else renderMood();
  }

  // きょうの ちょうし（1日1回。日によって点がかわる理由を、あとで読みとくため）
  function renderMood() {
    screen = 'mood';
    app.innerHTML =
      '<section class="panel mood">' + (demoMode ? demoBanner() : '') +
      '<h1>How are you today?<small>きょうの ちょうしは？</small></h1>' +
      '<div class="moods">' + MOODS.map(function (m, i) {
        return '<button class="chunky mood-btn" data-i="' + i + '"><span aria-hidden="true">' + m.face + '</span>' + m.label + '</button>';
      }).join('') + '</div>' +
      '</section>';
    bindDemo();
    var ready = holdTaps(app.querySelector('.moods'));
    app.querySelectorAll('.mood-btn').forEach(function (b) {
      b.addEventListener('click', function () {
        if (!ready()) return;
        var m = MOODS[Number(b.getAttribute('data-i'))];
        addRecord({
          id: uuid(), ts: new Date().toISOString(), date: today(), kind: C.KIND_MOOD,
          round: cur.round, part: cur.part, answer: m.face + ' ' + m.label
        });
        renderIntro();
      });
    });
  }

  function renderIntro() {
    screen = 'intro';
    var p = C.partOf(cur.part);
    var pl = C.plan(questions(), records(), cur.round, cur.part);
    var txt = INTRO[cur.part] || ['', ''];
    app.innerHTML =
      '<section class="panel intro">' + (demoMode ? demoBanner() : '') +
      '<p class="big-icon" aria-hidden="true">' + p.icon + '</p>' +
      '<h1>' + esc(p.en) + '<small>' + esc(p.ja) + '</small></h1>' +
      '<p class="lead-en">' + esc(txt[0]) + '</p>' +
      '<p class="lead-ja">' + esc(txt[1]) + '</p>' +
      (cur.part === '聞く' && !(V && V.ready()) ? '<p class="notice">この たんまつには えいごの こえが ありません。おうちのひとに いってね。</p>' : '') +
      '<button class="chunky go start" data-act="go">' + (pl.answered ? 'つづきから' : 'スタート') + '<small>About 10 minutes</small></button>' +
      '<button class="text-btn" data-act="home">もどる</button>' +
      '</section>';
    bindDemo();
    app.querySelector('[data-act="go"]').addEventListener('click', function () { S.unlock(); renderQuestion(); });
    app.querySelector('[data-act="home"]').addEventListener('click', function () { renderHome(); });
  }

  /* ---------- がめん：もんだい ---------- */
  var shownAt = 0, hiddenAt = 0, answered = false, blockedTaps = 0, plays = 0;
  // 画面が出てから WAIT_MS のあいだのタップは受け付けない（前の画面で押した指がそのまま当たるのを防ぐ）
  var WAIT_MS = 500;
  var NEXT_MS = 550;
  function holdTaps(box) {
    var until = performance.now() + WAIT_MS;
    box.classList.add('is-wait');
    setTimeout(function () { box.classList.remove('is-wait'); }, WAIT_MS);
    return function () {
      if (performance.now() < until) { blockedTaps++; return false; }
      return true;
    };
  }

  function dots(pl) {
    if (!pl.size) return '';
    var s = '';
    for (var i = 0; i < pl.size; i++) s += '<i class="' + (i < pl.pos ? 'is-done' : i === pl.pos ? 'is-now' : '') + '"></i>';
    return '<span class="dots" aria-label="' + (pl.pos + 1) + ' / ' + pl.size + '">' + s + '</span>';
  }

  function topbar(pl) {
    var p = C.partOf(cur.part);
    return '<div class="topbar etop"><span class="pchip">' + p.icon + ' ' + esc(p.en) + '</span>' + dots(pl) +
      '<button class="text-btn" data-act="pause">やすむ</button></div>';
  }

  function renderQuestion() {
    if (V) V.stop();
    var pl = C.plan(questions(), records(), cur.round, cur.part);
    if (pl.done) { renderEnd(); return; }
    if (!pl.item) { renderHome('この パートの もんだいが ありません。おうちのひとに きいてね。'); return; }
    var q = pl.item;
    answered = false;
    blockedTaps = 0;
    plays = 0;
    hiddenAt = 0;
    if (q.format === C.FORMAT_ESSAY) { renderEssay(q, pl); return; }
    screen = 'quiz';
    var choices = q.format === C.FORMAT_TYPE ? [] : C.choicesFor(q);
    var hint = q.format === C.FORMAT_TYPE ? (q.hint === 'first' ? C.letterHint(q.answer) : q.hint) : '';
    app.innerHTML =
      '<section class="quiz equiz">' + (demoMode ? demoBanner() : '') + topbar(pl) +
      (q.instr ? '<p class="ask instr">' + esc(q.instr) + (q.instrJa ? '<small>' + esc(q.instrJa) + '</small>' : '') + '</p>' : '') +
      (q.audio ? '<div class="listen-row"><button class="chunky listen-btn" data-act="listen">▶ Listen<small></small></button></div>' : '') +
      (q.pic ? '<p class="qpic" aria-hidden="true">' + esc(q.pic) + '</p>' : '') +
      (q.text ? '<div class="passage">' + C.gapHtml(q.text) + '</div>' : '') +
      (q.prompt ? '<p class="prompt">' + C.gapHtml(q.prompt) + '</p>' : '') +
      (q.format === C.FORMAT_TYPE
        ? '<div class="typebox">' +
          (hint ? '<p class="type-hint">' + esc(hint) + '</p>' : '') +
          '<input id="typed" class="typed" type="text" inputmode="text" lang="en" autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false" writingsuggestions="false" enterkeyhint="done" aria-label="answer">' +
          '<div class="type-btns"><button class="chunky go" data-act="ok" disabled>OK</button>' +
          '<button class="chunky skip" data-act="skip">わからない<small>Skip</small></button></div></div>'
        : '<div class="choices' + (C.isPictureChoices(choices) ? ' pic-choices' : '') + '">' +
          choices.map(function (c, i) { return '<button class="chunky choice" data-i="' + i + '">' + esc(c.text) + '</button>'; }).join('') +
          '</div>') +
      '</section>';
    bindDemo();
    app.querySelector('[data-act="pause"]').addEventListener('click', function () { renderHome('つづきは あとで できるよ。'); });

    if (q.audio) setupAudio(q);

    if (q.format === C.FORMAT_TYPE) {
      var input = app.querySelector('#typed');
      var ok = app.querySelector('[data-act="ok"]');
      var box = app.querySelector('.type-btns');
      var readyT = holdTaps(box);
      input.addEventListener('input', function () { ok.disabled = !input.value.trim(); });
      input.addEventListener('keydown', function (e) {
        if (e.key === 'Enter' && input.value.trim() && !e.isComposing) { e.preventDefault(); submitTyped(q, pl, input.value, false, ok); }
      });
      ok.addEventListener('click', function () { if (readyT()) submitTyped(q, pl, input.value, false, ok); });
      app.querySelector('[data-act="skip"]').addEventListener('click', function (e) {
        if (readyT()) submitTyped(q, pl, '', true, e.currentTarget);
      });
      setTimeout(function () { if (!q.audio) input.focus(); }, WAIT_MS);
    } else {
      var readyC = holdTaps(app.querySelector('.choices'));
      app.querySelectorAll('.choice').forEach(function (b) {
        b.addEventListener('click', function () {
          if (readyC()) submitChoice(q, pl, choices, Number(b.getAttribute('data-i')), b);
        });
      });
    }
    shownAt = performance.now();
  }

  // 聞く問題：はじめに1回自動で読み、もう1回だけ自分で聞ける（Cambridge と同じ2回まで）
  var MAX_PLAYS = 2;
  function setupAudio(q) {
    var btn = app.querySelector('[data-act="listen"]');
    var lines = C.audioLines(q.audio);
    function label() {
      var left = MAX_PLAYS - plays;
      btn.innerHTML = (plays ? '▶ Listen again' : '▶ Listen') + '<small>' + (left > 0 ? 'あと ' + left + 'かい' : 'おしまい') + '</small>';
      btn.disabled = left <= 0;
    }
    function play() {
      if (plays >= MAX_PLAYS || !V || !V.ready()) return;
      plays++;
      btn.classList.add('is-playing');
      btn.disabled = true;
      var started = V.say(lines, {}, function () {
        btn.classList.remove('is-playing');
        if (screen === 'quiz') label();
      });
      if (!started) { btn.classList.remove('is-playing'); label(); }
    }
    if (!V || !V.ready()) {
      btn.disabled = true;
      btn.innerHTML = '🔇<small>こえが ありません</small>';
      return;
    }
    label();
    btn.addEventListener('click', play);
    setTimeout(function () { if (screen === 'quiz' && !answered && plays === 0) play(); }, 700);
  }

  function baseRecord(q, pl) {
    return {
      id: uuid(),
      ts: new Date().toISOString(),
      date: today(),
      kind: C.KIND_ANSWER,
      round: cur.round,
      part: cur.part,
      stage: pl.stage,
      qno: pl.pos + 1,
      qid: q.id,
      format: q.format,
      ms: Math.max(0, Math.round(performance.now() - shownAt)),
      plays: plays,
      blocked: blockedTaps
    };
  }

  // 答えたら：正誤は出さず、押したところに小さな演出と、やさしい音。すぐ次へ
  function afterAnswer(el) {
    if (V) V.stop();
    S.play('soft');
    if (FX.active() && el && el.getBoundingClientRect) {
      var b = el.getBoundingClientRect();
      FX.burst(b.left + b.width / 2, b.top + b.height / 2, 8, 70, 500);
    }
    setTimeout(function () { if (screen === 'quiz') renderQuestion(); }, NEXT_MS);
  }

  function submitChoice(q, pl, choices, i, btn) {
    if (answered) return;
    answered = true;
    var ch = choices[i];
    app.querySelectorAll('.choice').forEach(function (b, j) {
      b.disabled = true;
      b.classList.add(j === i ? 'is-chosen' : 'is-dim');
    });
    var rec = baseRecord(q, pl);
    rec.answer = ch.text;
    rec.correct = !!ch.correct;
    rec.blank = false;
    rec.pos = i + 1;
    addRecord(rec);
    afterAnswer(btn);
  }

  function submitTyped(q, pl, text, skipped, el) {
    if (answered) return;
    answered = true;
    app.querySelectorAll('.type-btns .chunky').forEach(function (b) { b.disabled = true; });
    var input = app.querySelector('#typed');
    if (input) { input.disabled = true; input.blur(); }
    var rec = baseRecord(q, pl);
    rec.answer = skipped ? '' : String(text).trim();
    rec.blank = skipped || !rec.answer;
    rec.correct = !rec.blank && C.checkTyped(rec.answer, q);
    addRecord(rec);
    afterAnswer(el);
  }

  /* ---------- がめん：さくぶん ---------- */
  // 打っているあいだ端末に保存しつづける（閉じても消えない）。かかった時間は、画面を見ていた時間だけ数える
  function renderEssay(q, pl) {
    screen = 'essay';
    var dkey = KEYS.draft + cur.round + ':' + q.id + (demoMode ? ':demo' : '');
    var draft = load(dkey, { text: '', secs: 0 });
    var min = Number(q.minWords) || 0;
    var panels = String(q.pic || '').split('|').map(function (s) { return s.trim(); }).filter(String);
    app.innerHTML =
      '<section class="quiz equiz essay">' + (demoMode ? demoBanner() : '') + topbar(pl) +
      (q.instr ? '<p class="ask instr">' + esc(q.instr) + (q.instrJa ? '<small>' + esc(q.instrJa) + '</small>' : '') + '</p>' : '') +
      (panels.length ? '<ol class="panels">' + panels.map(function (p) { return '<li><span aria-hidden="true">' + esc(p) + '</span></li>'; }).join('') + '</ol>' : '') +
      (q.text ? '<div class="passage">' + C.gapHtml(q.text) + '</div>' : '') +
      (q.prompt ? '<p class="prompt">' + C.gapHtml(q.prompt) + '</p>' : '') +
      '<textarea id="essay" class="essay-box" lang="en" rows="7" autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false" writingsuggestions="false" aria-label="your writing"></textarea>' +
      '<p class="wc" aria-live="polite"></p>' +
      '<div class="essay-btns"><button class="chunky go" data-act="done">Finished<small>できた</small></button></div>' +
      '<div class="confirm" hidden></div>' +
      '</section>';
    bindDemo();
    var box = app.querySelector('#essay');
    var wc = app.querySelector('.wc');
    box.value = draft.text || '';
    var since = performance.now();
    function secs() { return Math.round((draft.secs || 0) + (performance.now() - since) / 1000); }
    function keep() {
      draft = { text: box.value, secs: secs() };
      since = performance.now();
      save(dkey, draft);
    }
    function count() {
      var n = C.wordCount(box.value);
      wc.innerHTML = '<b>' + n + '</b> words' + (min ? ' / ' + min : '');
      wc.classList.toggle('is-enough', !!min && n >= min);
      return n;
    }
    count();
    box.addEventListener('input', function () { count(); keep(); });
    essayKeep = keep;
    app.querySelector('[data-act="pause"]').addEventListener('click', function () { keep(); essayKeep = null; renderHome('かいた ところまで のこして あるよ。つづきは あとで できるよ。'); });
    var conf = app.querySelector('.confirm');
    function finishEssay() {
      if (answered) return;
      answered = true;
      keep();
      essayKeep = null;
      var rec = baseRecord(q, pl);
      rec.ms = draft.secs * 1000;
      rec.answer = box.value.trim();
      rec.words = C.wordCount(rec.answer);
      rec.blank = rec.words === 0;
      rec.correct = false;   // 作文は Claude がルーブリックで採点する（作文タブ）
      addRecord(rec);
      drop(dkey);
      S.play('soft');
      renderQuestion();
    }
    app.querySelector('[data-act="done"]').addEventListener('click', function () {
      var n = count();
      if (min && n < min) {
        conf.hidden = false;
        conf.innerHTML = '<p>まだ ' + n + 'ご だよ（めやすは ' + min + 'ご）。もうすこし かいてみる？</p>' +
          '<div class="type-btns"><button class="chunky go" data-act="more">かきつづける</button>' +
          '<button class="chunky" data-act="end">これで おわる</button></div>';
        conf.querySelector('[data-act="more"]').addEventListener('click', function () { conf.hidden = true; box.focus(); });
        conf.querySelector('[data-act="end"]').addEventListener('click', finishEssay);
        conf.scrollIntoView({ behavior: 'smooth', block: 'center' });
      } else {
        finishEssay();
      }
    });
    shownAt = performance.now();
    setTimeout(function () { box.focus(); }, WAIT_MS);
  }
  var essayKeep = null;

  /* ---------- がめん：パートのおわり ---------- */
  // 点や段階は出さない。やりきったことだけ
  function renderEnd() {
    screen = 'end';
    if (V) V.stop();
    var p = C.partOf(cur.part);
    var sum = C.summary(questions(), records(), cur.round).filter(function (s) { return s.status !== 'なし'; });
    var left = sum.filter(function (s) { return s.status !== 'おわり'; }).length;
    var bars = '';
    for (var i = 0; i < 12; i++) bars += '<i style="--h:' + (0.3 + ((i * 37) % 70) / 100).toFixed(2) + '"></i>';
    app.innerHTML =
      '<section class="end tier-base">' + (demoMode ? demoBanner() : '') +
      '<div class="stage" aria-hidden="true"><span class="beam l"></span><span class="beam r"></span>' +
      '<span class="beam c"></span><div class="eq">' + bars + '</div></div>' +
      '<p class="goal-word">' + (left ? 'FINISH!' : 'ALL CLEAR!') + '</p>' +
      '<p class="end-sub">' + p.icon + ' ' + esc(p.en) + ' やりきった！</p>' +
      '<p class="end-next">' + (left ? 'あと ' + left + 'つ。べつの ひでも いいよ。' : '4つ ぜんぶ やりきった！') + '</p>' +
      (demoMode ? '<p class="notice">おためしなので、きろくは して いません。</p>' : '') +
      '<button class="chunky go" data-act="home">おわる</button>' +
      '</section>';
    bindDemo();
    app.querySelector('[data-act="home"]').addEventListener('click', function () { renderHome(); });
    FX.finish({ section: app.querySelector('.end'), pct: 0, tier: left ? 'base' : 'up' });
    S.play('goal');
    if (!demoMode) syncNow();
  }

  /* ---------- がめん：おうちのひと ---------- */
  function shields(n) {
    var s = '';
    for (var i = 1; i <= 5; i++) s += '<span class="' + (i <= n ? 'on' : 'off') + '">🛡</span>';
    return '<span class="shields" aria-label="' + n + ' / 5">' + s + '</span>';
  }
  function renderParent(msg, good) {
    screen = 'parent';
    FX.clear();
    var cfg = getConfig();
    var qc = load(KEYS.questions, null);
    var log = load(KEYS.log, []);
    var box = load(KEYS.outbox, []);
    var r = round();
    var sum = r ? C.summary(questions(), log, r) : [];
    var essays = log.filter(function (x) { return x.round === r && x.part === '作文' && x.kind === C.KIND_ANSWER; });
    app.innerHTML =
      '<section class="panel">' +
      '<h1>おうちのひと</h1>' +
      (r ? '<h2>' + esc(r) + ' の回</h2>' +
        '<table class="ptable"><thead><tr><th>パート</th><th>状態</th><th>届いた段階</th><th>盾</th><th>正解</th><th>空らん</th></tr></thead><tbody>' +
        sum.map(function (s) {
          var staged = s.part.staged;
          return '<tr><td>' + s.part.icon + ' ' + esc(s.part.id) + '</td><td>' + esc(s.status) + '</td>' +
            '<td>' + (staged ? (s.status === 'おわり' ? esc(s.reached || 'なし') : '') : '') + '</td>' +
            '<td>' + (s.shield ? shields(s.shield) : '') + '</td>' +
            '<td>' + (staged && s.total ? s.correct + '/' + s.total : '') + '</td>' +
            '<td>' + (staged && s.total ? s.blank : '') + '</td></tr>';
        }).join('') + '</tbody></table>' +
        (essays.length ? '<p class="small">作文：' + essays.map(function (e) { return (e.words || 0) + '語（' + Math.round((e.ms || 0) / 60000) + '分）'; }).join('、') + '。採点は作文タブに入ります。</p>' : '') +
        '<p class="small">盾は届いた段階で決めています（なし 1・Pre A1 2・A1 3・A2 4・B1 5）。本人には見せない設定です。</p>' : '') +
      '<dl>' +
      '<dt>この端末</dt><dd>' + (isDemoDevice() ? 'おためし専用（記録しません）' : '本番用') + '</dd>' +
      '<dt>接続</dt><dd>' + (cfg ? '設定済み' : '未設定') + '</dd>' +
      '<dt>問題</dt><dd>' + (qc ? qc.items.length + '問（' + esc(new Date(qc.at).toLocaleString('ja-JP')) + ' に取得）' : 'まだ取得していません') + '</dd>' +
      '<dt>記録</dt><dd>' + log.length + '件</dd>' +
      '<dt>未送信</dt><dd>' + box.length + '件</dd>' +
      '<dt>読み上げ</dt><dd>' + (V && V.ready() ? esc(V.voiceName()) : '英語の声が見つかりません') + '</dd>' +
      '</dl>' +
      '<p class="msg' + (msg ? (good ? ' good' : ' bad') : '') + '">' + esc(msg || '') + '</p>' +
      (isDemoDevice() ? '' : '<button class="chunky" data-act="demo">おためしで やってみる（記録しない）</button>') +
      '<button class="chunky" data-act="sync">記録をいま送る</button>' +
      '<button class="chunky" data-act="reload">問題を読みなおす</button>' +
      '<button class="chunky" data-act="resync">記録をシートに合わせる</button>' +
      '<button class="chunky" data-act="voice">読み上げを ためす</button>' +
      (installPrompt ? '<button class="chunky" data-act="install">ホーム画面に追加</button>' : '') +
      '<button class="chunky" data-act="setup">接続先を設定しなおす</button>' +
      '<button class="chunky" data-act="demo-device">' + (isDemoDevice() ? 'おためし専用をやめる' : 'この端末をおためし専用にする') + '</button>' +
      '<button class="chunky go" data-act="back">もどる</button>' +
      '</section>';
    app.querySelectorAll('[data-act]').forEach(function (b) {
      b.addEventListener('click', function () {
        var a = b.getAttribute('data-act');
        if (a === 'back') renderHome();
        else if (a === 'setup') renderSetup();
        else if (a === 'demo') startDemo(true);
        else if (a === 'demo-device') {
          if (isDemoDevice()) {
            if (!confirm('この端末で答えた記録を、シートに送るようにもどします。子どもが使う端末だけで選んでください。')) return;
            save(KEYS.demoDevice, false);
            demoMode = false;
            renderParent('本番用にもどしました。', true);
          } else {
            if (!confirm('この端末では、答えても記録しなくなります。子どもの端末では選ばないでください。')) return;
            save(KEYS.demoDevice, true);
            demoMode = true;
            demoLog = [];
            renderParent('おためし専用にしました。', true);
          }
        } else if (a === 'sync') {
          b.disabled = true;
          syncNow().then(function (ok) {
            var left = load(KEYS.outbox, []).length;
            renderParent(ok && !left ? '送りました。' : '送れませんでした。通信を確認してください（未送信 ' + left + '件）。', ok && !left);
          });
        } else if (a === 'reload') {
          b.disabled = true;
          refreshQuestions().then(function (items) { renderParent(items.length + '問を読みこみました。', true); },
            function (e) { renderParent('読みこめませんでした：' + e.message); });
        } else if (a === 'resync') {
          if (!confirm('この端末の記録を、スプレッドシートの「結果」と同じにします。シートで消した記録は、この端末からも消えます。')) return;
          b.disabled = true;
          reconcileLog(true).then(function (n) {
            var left = load(KEYS.outbox, []).length;
            renderParent('シートに合わせました（記録 ' + n + '件' + (left ? '、うち未送信 ' + left + '件' : '') + '）。', true);
          }, function () { renderParent('つながりませんでした。通信を確認してください。'); });
        } else if (a === 'voice') {
          if (!V || !V.ready()) renderParent('英語の声が見つかりません。端末の設定で、テキスト読み上げの英語（米国）の音声データを入れてください。');
          else {
            V.say(C.audioLines('A: Hello! What are you doing?\nB: I am reading a book about sharks.'));
            renderParent('読み上げました：' + V.voiceName(), true);
          }
        } else if (a === 'install' && installPrompt) {
          installPrompt.prompt();
          installPrompt = null;
        }
      });
    });
  }

  /* ---------- がめん：はじめのせってい ---------- */
  function renderSetup(msg) {
    screen = 'setup';
    var cfg = getConfig() || { url: '', key: '' };
    app.innerHTML =
      '<section class="panel">' +
      '<h1>はじめの設定（おうちのひと）</h1>' +
      '<p>Apps Script の「ウェブアプリの URL」と「アクセスキー」を入れてください。パソコンで <b>setup.html</b> を開くと、QRコードを読むだけで設定できます。</p>' +
      '<label for="f-url">ウェブアプリの URL</label>' +
      '<input id="f-url" type="url" inputmode="url" autocomplete="off" placeholder="https://script.google.com/macros/s/…/exec" value="' + esc(cfg.url) + '">' +
      '<label for="f-key">アクセスキー</label>' +
      '<input id="f-key" type="text" autocomplete="off" autocapitalize="off" spellcheck="false" value="' + esc(cfg.key) + '">' +
      '<p class="msg bad">' + esc(msg || '') + '</p>' +
      '<button class="chunky go" data-act="save">保存してつなぐ</button>' +
      (getConfig() ? '<button class="chunky" data-act="back">もどる</button>' : '') +
      '</section>';
    var back = app.querySelector('[data-act="back"]');
    if (back) back.addEventListener('click', function () { renderParent(); });
    app.querySelector('[data-act="save"]').addEventListener('click', function (ev) {
      var url = app.querySelector('#f-url').value.trim();
      var key = app.querySelector('#f-key').value.trim();
      if (!/^https:\/\/script\.google(usercontent)?\.com\//.test(url)) {
        renderSetup('URL は https://script.google.com/ で始まるものを入れてください。');
        return;
      }
      if (!key) { renderSetup('アクセスキーを入れてください。'); return; }
      ev.target.disabled = true;
      save(KEYS.config, { url: url, key: key });
      connectAndGo(function (m) { renderSetup(m); });
    });
  }

  function connectAndGo(onFail) {
    api('ping').then(function () {
      return Promise.all([refreshQuestions(), loadHistory(true)]);
    }).then(function () {
      demoMode = isDemoDevice();
      syncNow();
      renderHome();
    }).catch(function (e) {
      var m = e && e.message === 'bad-key' ? 'アクセスキーがちがいます。' :
        'つながりませんでした（' + (e && e.message ? e.message : 'error') + '）。URL と公開の設定を確認してください。';
      onFail(m);
    });
  }

  /* ---------- はじまり ---------- */
  window.addEventListener('beforeinstallprompt', function (e) { e.preventDefault(); installPrompt = e; });
  window.addEventListener('online', function () { syncNow(); });
  document.addEventListener('visibilitychange', function () {
    if (document.hidden) {
      hiddenAt = performance.now();
      if (essayKeep) essayKeep();
      if (V) V.stop();
      return;
    }
    // 問題の途中で画面を離れていたら、そのあいだは回答時間に入れない
    if ((screen === 'quiz' || screen === 'essay') && !answered && hiddenAt) shownAt += performance.now() - hiddenAt;
    hiddenAt = 0;
    syncNow();
    if (screen === 'home') renderHome();
  });

  // 新しい版が届いたら、ホームにいるときに読みこみなおす（問題の途中では待つ）
  var reloadPending = false;
  if ('serviceWorker' in navigator) {
    var hadController = !!navigator.serviceWorker.controller;
    navigator.serviceWorker.addEventListener('controllerchange', function () {
      if (!hadController) { hadController = true; return; }
      if (screen === 'home') location.reload(); else reloadPending = true;
    });
    navigator.serviceWorker.register('sw.js').catch(function () { /* オフライン機能なしで動く */ });
  }

  window.addEventListener('hashchange', function () {
    if (readHashConfig()) {
      app.innerHTML = '<section class="panel"><h1>せつぞく ちゅう…</h1></section>';
      connectAndGo(function (m) { renderSetup(m); });
    }
  });

  var fromLink = readHashConfig();
  demoMode = isDemoDevice();
  if (!getConfig()) {
    renderSetup();
  } else if (fromLink) {
    app.innerHTML = '<section class="panel"><h1>せつぞく ちゅう…</h1></section>';
    connectAndGo(function (m) { renderSetup(m); });
  } else {
    renderHome();
    Promise.all([
      refreshQuestions().catch(function () { return null; }),
      loadHistory()
    ]).then(function () {
      if (screen === 'home') renderHome();
      syncNow();
    });
  }
})();
