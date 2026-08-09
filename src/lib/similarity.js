/* Меры похожести строк и множеств токенов. */
window.EC = window.EC || {};
(function (EC) {
  'use strict';

  const T = EC.text;

  /** Коэффициент Дайса по триграммам: 0..1 */
  function trigramDice(a, b) {
    const A = T.trigrams(a);
    const B = T.trigrams(b);
    if (!A.size || !B.size) return 0;
    let inter = 0;
    const small = A.size < B.size ? A : B;
    const big = A.size < B.size ? B : A;
    small.forEach((g) => {
      if (big.has(g)) inter++;
    });
    return (2 * inter) / (A.size + B.size);
  }

  /** Доля токенов запроса, покрытых кандидатом (асимметрично): 0..1 */
  function tokenCoverage(queryTokens, candTokens) {
    if (!queryTokens.length) return 0;
    const set = new Set(candTokens);
    let hit = 0;
    for (const t of queryTokens) if (set.has(t)) hit++;
    return hit / queryTokens.length;
  }

  /** Жаккар по множествам токенов: 0..1 */
  function jaccard(aTokens, bTokens) {
    const A = new Set(aTokens);
    const B = new Set(bTokens);
    if (!A.size || !B.size) return 0;
    let inter = 0;
    A.forEach((t) => {
      if (B.has(t)) inter++;
    });
    return inter / (A.size + B.size - inter);
  }

  /** Расстояние Левенштейна (ограниченное по длине строк). */
  function levenshtein(a, b) {
    if (a === b) return 0;
    const m = a.length;
    const n = b.length;
    if (!m) return n;
    if (!n) return m;
    let prev = new Array(n + 1);
    let cur = new Array(n + 1);
    for (let j = 0; j <= n; j++) prev[j] = j;
    for (let i = 1; i <= m; i++) {
      cur[0] = i;
      const ca = a.charCodeAt(i - 1);
      for (let j = 1; j <= n; j++) {
        const cost = ca === b.charCodeAt(j - 1) ? 0 : 1;
        cur[j] = Math.min(cur[j - 1] + 1, prev[j] + 1, prev[j - 1] + cost);
      }
      const tmp = prev;
      prev = cur;
      cur = tmp;
    }
    return prev[n];
  }

  /** 1 - нормированное расстояние Левенштейна: 0..1 */
  function levSim(a, b) {
    const x = T.normalize(a);
    const y = T.normalize(b);
    const max = Math.max(x.length, y.length);
    if (!max) return 0;
    if (max > 400) return trigramDice(x, y); // защита от O(n^2) на длинных строках
    return 1 - levenshtein(x, y) / max;
  }

  /**
   * Сходство названий работ. Комбинация триграмм и покрытия стеммированными токенами.
   * Асимметрия важна: короткая ссылка «Управление персоналом» не должна давать 1.0
   * против длинного реального названия, но и не должна проваливаться в 0.
   * @returns {number} 0..1
   */
  function titleSimilarity(refTitle, pubTitle) {
    if (!refTitle || !pubTitle) return 0;
    const opts = { dropBibNoise: true };
    const a = T.tokens(refTitle, opts);
    const b = T.tokens(pubTitle, opts);
    if (!a.length || !b.length) return 0;
    const dice = trigramDice(refTitle, pubTitle);
    const jac = jaccard(a, b);
    const covAB = tokenCoverage(a, b); // насколько название из ссылки покрыто реальным
    const covBA = tokenCoverage(b, a); // и наоборот
    const cov = Math.min(covAB, covBA + 0.25); // штраф за «огрызок»
    let score = 0.35 * dice + 0.3 * jac + 0.35 * cov;

    // Студенты часто обрезают длинное название. Если ссылка целиком содержится
    // в реальном названии и это не пара общих слов — это почти наверняка та же работа.
    const contained = covAB >= 0.95 && a.length >= 4 && covBA >= 0.5;
    if (contained) score = Math.max(score, 0.7 + 0.3 * covBA);

    return Math.min(score, 1);
  }

  EC.sim = { trigramDice, tokenCoverage, jaccard, levenshtein, levSim, titleSimilarity };
})(window.EC);
