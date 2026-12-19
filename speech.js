/*
 * 英語の読み上げ（端末の読み上げ機能を使う。通信はしない）
 * - 漢字アプリの speech.js をもとに、英語の声を選ぶようにした
 * - 会話（「A: …」「B: …」）は、声が2つ以上あれば話す人ごとに声をかえる。1つなら高さをかえる
 * - 「おと」がオフでも読む（聞く問題は音がないと答えられないため）。効果音だけがオフになる
 * - 端末に英語の声がないときは、なにもしない
 */
(function (root) {
  'use strict';
  var synth = root.speechSynthesis;
  var voices = [];

  function pick() {
    if (!synth || !synth.getVoices) return [];
    var vs = (synth.getVoices() || []).filter(function (v) { return /^en([-_]|$)/i.test(v.lang || ''); });
    // イギリス・アメリカの英語を先に、端末の中にある声（オフラインで使える）を先に
    function rank(v) {
      var r = 0;
      if (/^en[-_](GB|US)$/i.test(v.lang)) r -= 2;
      if (v.localService) r -= 1;
      return r;
    }
    return vs.sort(function (a, b) { return rank(a) - rank(b); });
  }
  function refresh() { voices = pick(); return voices; }
  if (synth) {
    refresh();
    if (synth.addEventListener) synth.addEventListener('voiceschanged', refresh);
    else synth.onvoiceschanged = refresh;
  }

  function ready() { return !!(synth && (voices.length || refresh().length)); }
  function voiceName() {
    if (!ready()) return '';
    return voices.slice(0, 2).map(function (v) { return v.name + ' (' + v.lang + ')'; }).join(', ');
  }
  function stop() { try { if (synth) synth.cancel(); } catch (e) { /* なにもしない */ } }

  /*
   * lines: [{who, text}]（EnglishCheck.audioLines の形）か、ただの文字
   * 読み終わったら onend を呼ぶ。読めないときは false を返し、onend は呼ばない
   */
  function say(lines, opts, onend) {
    opts = opts || {};
    if (typeof lines === 'string') lines = [{ who: '', text: lines }];
    if (!lines || !lines.length || !ready()) return false;
    try {
      stop();
      var whoIndex = {};
      var n = 0;
      lines.forEach(function (l, i) {
        var k = l.who ? (whoIndex[l.who] === undefined ? (whoIndex[l.who] = Object.keys(whoIndex).length) : whoIndex[l.who]) : 0;
        var u = new root.SpeechSynthesisUtterance(String(l.text));
        var v = voices[k % voices.length];
        u.voice = v;
        u.lang = v.lang;
        u.rate = opts.rate || 0.9;
        u.pitch = voices.length < 2 && k % 2 === 1 ? 1.35 : 1;
        u.volume = 1;
        if (i === lines.length - 1) {
          u.onend = function () { if (onend) onend(); };
          u.onerror = function () { if (onend) onend(); };
        }
        synth.speak(u);
        n++;
      });
      return n > 0;
    } catch (e) { return false; }
  }

  root.EnglishVoice = { ready: ready, voiceName: voiceName, say: say, stop: stop, count: function () { return voices.length; } };
})(typeof window !== 'undefined' ? window : this);
