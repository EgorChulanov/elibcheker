/* Нормализация и морфология русского текста. Без зависимостей. */
window.EC = window.EC || {};
(function (EC) {
  'use strict';

  const STOP = new Set(
    ('и в во не что он на я с со как а то все она так его но да ты к у же вы за бы по ' +
      'только ее мне было вот от меня еще нет о из ему когда даже ну ли если уже или ни ' +
      'быть был него до вас нибудь опять уж вам ведь там потом себя ничего ей может они ' +
      'тут где есть надо ней для мы тебя их чем была сам чтоб без будто чего раз тоже ' +
      'себе под будет тогда кто этот того потому этого какой совсем ним здесь этом один ' +
      'почти мой тем чтобы нее сейчас были куда зачем всех никогда можно при наконец два ' +
      'об другой хоть после над больше тот через эти нас про всего них какая много разве ' +
      'три эту моя впрочем хорошо свою этой перед иногда лучше чуть том нельзя такой им ' +
      'более всегда конечно всю между а также the of and in on for a to is are with').split(/\s+/)
  );

  /** Служебные слова библиоописаний — шум при сравнении названий. */
  const BIB_NOISE = new Set(
    ('учебник учебное пособие монография статья текст электронный ресурс изд издание ' +
      'перераб доп под ред сост автореф дис канд докт наук спб москва мск ' +
      'с стр т вып no№ дои doi url режим доступа свободный загл экрана').split(/\s+/)
  );

  function normalize(s) {
    return String(s == null ? '' : s)
      .toLowerCase()
      .replace(/ё/g, 'е')
      .replace(/[«»"“”„‘’'`]/g, ' ')
      .replace(/[^a-zа-я0-9]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  /* --- Стеммер Портера для русского языка --- */
  const RE_RV = /^(.*?[аеиоуыэюя])(.*)$/;
  const RE_R2 = /^(.*?[аеиоуыэюя])[^аеиоуыэюя](.*?[аеиоуыэюя])[^аеиоуыэюя](.*)$/;
  const PERF_GERUND_1 = /(в|вши|вшись)$/;
  const PERF_GERUND_2 = /(ив|ивши|ившись|ыв|ывши|ывшись)$/;
  const ADJECTIVE =
    /(ее|ие|ые|ое|ими|ыми|ей|ий|ый|ой|ем|им|ым|ом|его|ого|ему|ому|их|ых|ую|юю|ая|яя|ою|ею)$/;
  const PARTICIPLE_1 = /(ем|нн|вш|ющ|щ)$/;
  const PARTICIPLE_2 = /(ивш|ывш|ующ)$/;
  const REFLEXIVE = /(с[яь])$/;
  const VERB_1 = /(ла|на|ете|йте|ли|й|л|ем|н|ло|но|ет|ют|ны|ть|ешь|нно)$/;
  const VERB_2 =
    /(ила|ыла|ена|ейте|уйте|ите|или|ыли|ей|уй|ил|ыл|им|ым|ен|ило|ыло|ено|ят|ует|уют|ит|ыт|ены|ить|ыть|ишь|ую|ю)$/;
  const NOUN =
    /(а|ев|ов|ие|ье|е|иями|ями|ами|еи|ии|и|ией|ей|ой|ий|й|иям|ям|ием|ем|ам|ом|о|у|ах|иях|ях|ы|ь|ию|ью|ю|ия|ья|я)$/;
  const SUPERLATIVE = /(ейш|ейше)$/;
  const DERIVATIONAL = /(ост|ость)$/;
  const I_END = /и$/;
  const NN_END = /нн$/;
  const SOFT_END = /ь$/;

  const stemCache = new Map();

  function stem(word) {
    if (stemCache.has(word)) return stemCache.get(word);
    const original = word;
    let out = word;

    const rvm = RE_RV.exec(word);
    if (rvm) {
      const pre = rvm[1];
      let rv = rvm[2];
      const r2m = RE_R2.exec(word);
      const r2 = r2m ? r2m[3] : '';

      // Шаг 1
      let step1 = rv.replace(PERF_GERUND_2, '');
      if (step1 === rv) {
        step1 = rv.replace(/([ая])(в|вши|вшись)$/, '$1');
      }
      if (step1 !== rv) {
        rv = step1;
      } else {
        const refl = rv.replace(REFLEXIVE, '');
        rv = refl;
        let s = rv.replace(PARTICIPLE_2, '').replace(ADJECTIVE, '');
        if (s === rv) s = rv.replace(/([ая])(ем|нн|вш|ющ|щ)$/, '$1').replace(ADJECTIVE, '');
        if (s !== rv) {
          rv = s;
        } else {
          s = rv.replace(VERB_2, '');
          if (s === rv) s = rv.replace(/([ая])(ла|на|ете|йте|ли|й|л|ем|н|ло|но|ет|ют|ны|ть|ешь|нно)$/, '$1');
          if (s !== rv) rv = s;
          else rv = rv.replace(NOUN, '');
        }
      }

      // Шаг 2
      rv = rv.replace(I_END, '');
      // Шаг 3
      if (DERIVATIONAL.test(r2)) rv = rv.replace(DERIVATIONAL, '');
      // Шаг 4
      if (NN_END.test(rv)) rv = rv.slice(0, -1);
      else {
        const sup = rv.replace(SUPERLATIVE, '');
        if (sup !== rv) rv = sup.replace(NN_END, 'н');
        rv = rv.replace(SOFT_END, '');
      }
      out = pre + rv;
    }
    if (out.length < 2) out = original;
    stemCache.set(original, out);
    return out;
  }

  /**
   * Токенизация с фильтрацией стоп-слов и стеммингом.
   * @param {string} s
   * @param {{stem?: boolean, dropBibNoise?: boolean, minLen?: number}} [opts]
   * @returns {string[]}
   */
  function tokens(s, opts) {
    const o = opts || {};
    const minLen = o.minLen == null ? 2 : o.minLen;
    const useStem = o.stem !== false;
    const out = [];
    const parts = normalize(s).split(' ');
    for (let i = 0; i < parts.length; i++) {
      const w = parts[i];
      if (!w || w.length < minLen) continue;
      if (STOP.has(w)) continue;
      if (o.dropBibNoise && BIB_NOISE.has(w)) continue;
      out.push(useStem ? stem(w) : w);
    }
    return out;
  }

  /** Триграммы нормализованной строки (с граничными пробелами). */
  function trigrams(s) {
    const t = ' ' + normalize(s).replace(/\s+/g, ' ') + ' ';
    const set = new Set();
    for (let i = 0; i + 3 <= t.length; i++) set.add(t.slice(i, i + 3));
    return set;
  }

  /** Инициалы + фамилия -> каноничный вид "чуланова о л". */
  function normalizeAuthor(s) {
    const n = normalize(s);
    const m = /^([а-яa-z-]{2,})\s*((?:[а-яa-z]\s*){0,2})$/.exec(n);
    if (!m) return n;
    return (m[1] + ' ' + m[2].replace(/\s+/g, ' ')).trim();
  }

  EC.text = { normalize, stem, tokens, trigrams, normalizeAuthor, STOP, BIB_NOISE };
})(window.EC);
