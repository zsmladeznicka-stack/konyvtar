// Finds the known name that a mistyped one was probably meant to be. Used for "Did you mean…?".
import { plain } from './plain.js';

// "J.K. Rowling" and "J. K. Rowling", "Saint-Exupéry" and "Saint Exupéry" count as the same.
const tidy = text => text.normalize('NFC').replace(/[\s.\-–]+/g, ' ').trim();

// Words that say nothing about which publisher it is.
const GENERIC = /^(konyv\p{L}*|kiado\p{L}*|vydavatelstvo|nakladatelstvo|nakladatelstvi|verlag|press|publishing|publishers|books?|kft|zrt|rt|bt|spol|sro|as)$/u;

/** How many letters have to be typed differently, left out, added or swapped; Infinity if more than max. */
export function distance(a, b, max) {
  if (Math.abs(a.length - b.length) > max) return Infinity;
  let before = [], last = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    let least = i;
    for (let j = 1; j <= b.length; j++) {
      const same = a[i - 1] === b[j - 1];
      row[j] = Math.min(last[j] + 1, row[j - 1] + 1, last[j - 1] + (same ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) row[j] = Math.min(row[j], before[j - 2] + 1);
      least = Math.min(least, row[j]);
    }
    if (least > max) return Infinity;
    before = last;
    last = row;
  }
  return last[b.length] > max ? Infinity : last[b.length];
}

/** With initials: "J. K. Rowlnig" is compared with "J. K. Rowling", not with "Joanne Kathleen Rowling". */
const shorten = (name, typed) =>
  name.split(/\s+/).map((part, i) => typed[i]?.length === 1 ? `${part[0]}.` : part).join(' ');

/**
 * @param reference correct names from outside, best known first
 * @returns (typed, ownNames) => the name it was probably meant to be, or null if it is known or nothing is close.
 *   ownNames are the names used in the catalogue, most used first.
 */
export function speller(reference = []) {
  const realWords = new Set();
  const outside = learn(reference);
  for (const key of outside.keys()) for (const word of key.split(' ')) realWords.add(word);

  return (typed, ownNames = []) => {
    const exact = tidy(typed), key = exact.toLowerCase();
    if (!key) return null;
    const own = learn(ownNames);
    const same = [own.get(key), outside.get(key)].filter(Boolean);
    if (same.length) return same.some(n => tidy(n.name) === exact) ? null : same.at(-1).name;   // only capitals differ

    const parts = key.split(' '), bare = parts.map(plain), joined = bare.join('');
    const telling = bare.filter(w => !GENERIC.test(w)).join('').length;
    const initials = parts.some(w => w.length === 1);
    const max = telling < 5 ? 0 : telling < 8 ? 1 : 2;
    // A real word is no typo: "Kovács Hanna" is another person than "Kovács Anna".
    const real = parts.map(w => realWords.has(w));

    const difference = (words, limit) => {
      // A space too many or missing: compared as one word.
      if (words.length !== bare.length) return real.every(Boolean) ? Infinity : distance(joined, words.join(''), Math.min(1, limit));
      let sum = 0;
      for (let i = 0; i < bare.length; i++) {
        const a = bare[i], b = words[i];
        if (a === b) continue;                                         // the same, or only accents differ
        // Another first letter is another name (Heller, Bellér), unless it was left out, added or swapped.
        if (real[i] || (a[0] !== b[0] && a[0] !== b[1] && a[1] !== b[0])) return Infinity;
        sum += distance(a, b, Math.min(limit - sum, a.length < 7 ? 1 : 2));
        if (sum > limit) return Infinity;
      }
      return sum;
    };

    let best = null, least = max + 1;
    for (const names of [own, outside]) {
      for (let { name, words } of names.values()) {
        if (initials && words.length === bare.length) {
          name = shorten(name, bare);
          const short = tidy(name).toLowerCase();
          if (short === key) return null;
          words = plain(short).split(' ');
        }
        const d = difference(words, least - 1);
        if (d < least) { best = name; least = d; }
        if (!least) return best;
      }
    }
    return best;
  };
}

function learn(names) {
  const known = new Map();
  for (const name of names) {
    const key = tidy(name).toLowerCase();
    if (key && !known.has(key)) known.set(key, { name, words: plain(key).split(' ') });
  }
  return known;
}
