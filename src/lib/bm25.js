/* Инвертированный индекс + BM25. Используется для тематической проверки контекста
   цитирования против корпуса публикаций автора. */
window.EC = window.EC || {};
(function (EC) {
  'use strict';

  const T = EC.text;
  const K1 = 1.5;
  const B = 0.75;

  class BM25 {
    constructor() {
      /** @type {Map<string, Map<number, number>>} term -> (docIndex -> tf) */
      this.postings = new Map();
      /** @type {number[]} */
      this.lengths = [];
      /** @type {any[]} */
      this.docs = [];
      this.avgLen = 0;
    }

    /**
     * @param {any} meta произвольные данные документа
     * @param {string} text текст для индексации
     */
    add(meta, text) {
      const idx = this.docs.length;
      this.docs.push(meta);
      const toks = T.tokens(text, { dropBibNoise: true });
      this.lengths[idx] = toks.length;
      const tf = new Map();
      for (const t of toks) tf.set(t, (tf.get(t) || 0) + 1);
      tf.forEach((count, term) => {
        let p = this.postings.get(term);
        if (!p) {
          p = new Map();
          this.postings.set(term, p);
        }
        p.set(idx, count);
      });
      return idx;
    }

    finalize() {
      const n = this.lengths.length;
      this.avgLen = n ? this.lengths.reduce((a, b) => a + b, 0) / n : 0;
      return this;
    }

    /**
     * @param {string} query
     * @param {number} [limit]
     * @returns {{doc:any, index:number, score:number}[]}
     */
    search(query, limit) {
      const N = this.docs.length;
      if (!N) return [];
      const qt = T.tokens(query, { dropBibNoise: true });
      const scores = new Map();
      for (const term of new Set(qt)) {
        const p = this.postings.get(term);
        if (!p) continue;
        const df = p.size;
        const idf = Math.log(1 + (N - df + 0.5) / (df + 0.5));
        p.forEach((tf, idx) => {
          const len = this.lengths[idx] || 1;
          const denom = tf + K1 * (1 - B + (B * len) / (this.avgLen || 1));
          scores.set(idx, (scores.get(idx) || 0) + (idf * tf * (K1 + 1)) / denom);
        });
      }
      const out = [];
      scores.forEach((score, index) => out.push({ index, score, doc: this.docs[index] }));
      out.sort((a, b) => b.score - a.score);
      return limit ? out.slice(0, limit) : out;
    }

    /** Оценка одного документа против запроса (без ранжирования по корпусу). */
    scoreOne(index, query) {
      const hits = this.search(query);
      const h = hits.find((x) => x.index === index);
      return h ? h.score : 0;
    }
  }

  EC.BM25 = BM25;
})(window.EC);
