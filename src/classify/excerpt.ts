/** Longest excerpt shown, in words. Long sentences are cut down to the part that proves the point. */
export const EXCERPT_WORDS = 14;

export interface Clip {
  /** Always copied word for word from the employer's text. */
  text: string;
  cutBefore: boolean;
  cutAfter: boolean;
}

const WEAK_END = /^(?:a|an|the|in|of|or|and|to|with|for|by|from|at|as|on|is|are|be|that|which|who|if|but|this|your|our|their|[-–—&/*(])$/i;
const WEAK_START = /^(?:and|or|but|of|that|which|who|[-–—&/*)])$/i;
const CLAUSE_END = /[;:,.)]$/;

/** Cuts a sentence to the words around what matters. `focus` lists patterns, most important first. */
export function clip(text: string, ...focus: (RegExp | null | undefined)[]): Clip {
  const words = [...text.matchAll(/\S+/g)].map((match) => ({ from: match.index, to: match.index + match[0].length, word: match[0] }));
  if (words.length <= EXCERPT_WORDS) return { text: text.trim(), cutBefore: false, cutAfter: false };
  const wordAt = (index: number) => Math.max(0, words.findLastIndex((word) => word.from <= index));

  let first = 0;
  let last = 0;
  let found = false;
  for (const pattern of focus) {
    const match = pattern ? new RegExp(pattern.source, pattern.flags.replace('g', '')).exec(text) : null;
    if (!match || !match[0]) continue;
    const [from, to] = [wordAt(match.index), wordAt(match.index + match[0].length - 1)];
    if (!found) {
      [first, last, found] = [from, Math.min(to, from + EXCERPT_WORDS - 1), true];
      continue;
    }
    const [wideFrom, wideTo] = [Math.min(first, from), Math.max(last, to)];
    if (wideTo - wideFrom < EXCERPT_WORDS) [first, last] = [wideFrom, wideTo];
  }

  const proven = last;
  const room = () => EXCERPT_WORDS - (last - first + 1);
  // Reach back to the start of the clause, then forward to its end, then fill what is left.
  while (room() > 0 && first > 0 && !CLAUSE_END.test(words[first - 1]!.word)) first -= 1;
  while (room() > 0 && last < words.length - 1 && !CLAUSE_END.test(words[last]!.word)) last += 1;
  while (room() > 0 && last - first + 1 < 6 && last < words.length - 1) last += 1;
  // A number without the words that go with it, as in "7 years in biotech; 5-7+", says nothing.
  while (last > proven && last < words.length - 1 && !/\p{L}{2}/u.test(words[last]!.word)) last -= 1;
  while (last > first && last < words.length - 1 && WEAK_END.test(words[last]!.word)) last -= 1;
  while (first < last && first > 0 && WEAK_START.test(words[first]!.word)) first += 1;

  const cutAfter = last < words.length - 1;
  const part = text.slice(words[first]!.from, words[last]!.to);
  return { text: cutAfter ? part.replace(/[,;:(]+$/, '') : part, cutBefore: first > 0, cutAfter };
}
