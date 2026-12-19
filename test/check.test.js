// node --test test/  で動かす（見本の問題だけを使う。本物の問題や記録は入れない）
'use strict';
var test = require('node:test');
var assert = require('node:assert');
var C = require('../check.js');

var R = '2027-01';
function bank() {
  var qs = [];
  ['Pre A1', 'A1', 'A2', 'B1'].forEach(function (st) {
    for (var i = 1; i <= 4; i++) qs.push({ id: 'L-' + st + '-' + i, round: R, part: '聞く', stage: st, order: i, format: '選ぶ' });
  });
  qs.push({ id: 'W-1', round: R, part: '作文', order: 1, format: '作文' });
  qs.push({ id: 'W-2', round: R, part: '作文', order: 2, format: '作文' });
  return qs;
}
function ans(stage, pattern) {
  return pattern.split('').map(function (c, i) {
    return { kind: 'answer', round: R, part: '聞く', qid: 'L-' + stage + '-' + (i + 1), correct: c === 'o', blank: c === '-' };
  });
}

test('A1 から始める', function () {
  var p = C.plan(bank(), [], R, '聞く');
  assert.equal(p.done, false);
  assert.equal(p.item.id, 'L-A1-1');
  assert.equal(p.size, 4);
});

test('3問正解で次の段階へ、B1 まで合格で盾5', function () {
  var recs = ans('A1', 'ooox').concat(ans('A2', 'oooo'));
  var p = C.plan(bank(), recs, R, '聞く');
  assert.equal(p.stage, 'B1');
  assert.equal(p.reached, 'A2');
  recs = recs.concat(ans('B1', 'xooo'));
  p = C.plan(bank(), recs, R, '聞く');
  assert.equal(p.done, true);
  assert.equal(p.reached, 'B1');
  assert.equal(C.shield(p.reached), 5);
});

test('A2 で2問以下なら終わり、届いたのは A1（盾3）', function () {
  var p = C.plan(bank(), ans('A1', 'oooo').concat(ans('A2', 'oxx-')), R, '聞く');
  assert.equal(p.done, true);
  assert.equal(p.reached, 'A1');
  assert.equal(C.shield(p.reached), 3);
  assert.equal(p.path[1].blank, 1);
});

test('A1 で2問以下なら Pre A1 をやって終わる', function () {
  var recs = ans('A1', 'oxx-');
  var p = C.plan(bank(), recs, R, '聞く');
  assert.equal(p.stage, 'Pre A1');
  assert.equal(p.item.id, 'L-Pre A1-1');
  p = C.plan(bank(), recs.concat(ans('Pre A1', 'ooox')), R, '聞く');
  assert.equal(p.done, true);
  assert.equal(p.reached, 'Pre A1');
  assert.equal(C.shield(p.reached), 2);
  p = C.plan(bank(), recs.concat(ans('Pre A1', 'oxxx')), R, '聞く');
  assert.equal(p.reached, '');
  assert.equal(C.shield(p.reached), 1);
});

test('途中でやめても、続きの問題から', function () {
  var p = C.plan(bank(), ans('A1', 'oo'), R, '聞く');
  assert.equal(p.item.id, 'L-A1-3');
  assert.equal(p.pos, 2);
});

test('作文は順に全部', function () {
  var qs = bank();
  var p = C.plan(qs, [], R, '作文');
  assert.equal(p.item.id, 'W-1');
  p = C.plan(qs, [{ kind: 'answer', round: R, part: '作文', qid: 'W-1' }], R, '作文');
  assert.equal(p.item.id, 'W-2');
  p = C.plan(qs, [{ kind: 'answer', round: R, part: '作文', qid: 'W-1' }, { kind: 'answer', round: R, part: '作文', qid: 'W-2' }], R, '作文');
  assert.equal(p.done, true);
});

test('ほかの回の記録や調子の記録は数えない', function () {
  var recs = ans('A1', 'oooo').map(function (r) { r.round = '2026-12'; return r; });
  recs.push({ kind: 'mood', round: R, part: '聞く', qid: '' });
  assert.equal(C.plan(bank(), recs, R, '聞く').item.id, 'L-A1-1');
});

test('summary：まだ・とちゅう・おわり', function () {
  var s = C.summary(bank(), ans('A1', 'o'), R);
  assert.equal(s[0].status, 'とちゅう');
  assert.equal(s[1].status, 'なし');
  assert.equal(s[3].status, 'まだ');
});

test('書く問題：大文字・空白・終わりの点・別の正解', function () {
  var q = { answer: 'colour', alts: ['color'] };
  assert.equal(C.checkTyped('  Colour. ', q), true);
  assert.equal(C.checkTyped('color', q), true);
  assert.equal(C.checkTyped('colur', q), false);
  assert.equal(C.checkTyped('', q), false);
  assert.equal(C.checkTyped('ｃｏｌｏｒ', q), true);
});

test('語数・ヒント・段階のゆれ', function () {
  assert.equal(C.wordCount("I went to the park. It's fun!"), 7);
  assert.equal(C.wordCount('  '), 0);
  assert.equal(C.letterHint('apple'), 'a _ _ _ _  (5)');
  assert.equal(C.normStage('pre a1'), 'Pre A1');
  assert.equal(C.normStage('Ａ２'), 'A2');
  assert.equal(C.normStage('C1'), '');
});

test('選択肢：Yes/No は順番どおり、絵文字だけなら大きく', function () {
  var c = C.choicesFor({ choices: ['Yes', 'No'], answer: 'No' });
  assert.deepEqual(c.map(function (x) { return x.text; }), ['Yes', 'No']);
  assert.equal(c[1].correct, true);
  assert.equal(C.isPictureChoices([{ text: '🍎' }, { text: '🐶' }]), true);
  assert.equal(C.isPictureChoices([{ text: '🍎 apple' }]), false);
});

test('読み上げの行：話す人', function () {
  var l = C.audioLines('A: Hello!\nB: Hi, Tom.|Where is it?');
  assert.deepEqual(l, [{ who: 'A', text: 'Hello!' }, { who: 'B', text: 'Hi, Tom.' }, { who: '', text: 'Where is it?' }]);
});
