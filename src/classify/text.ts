import type { Block } from '../html.ts';

/** What part of the posting a sentence sits in. The same words mean different things under different headings. */
export type Section = 'required' | 'preferred' | 'qualifications' | 'duties' | 'arrangement' | 'pay' | 'boilerplate' | 'other';

export interface Segment {
  id: number;
  text: string;
  section: Section;
  heading: string | null;
}

const SECTION_RULES: [Section, RegExp][] = [
  ['boilerplate', /equal (?:employment|opportunity)|\beeo\b|sunshine act|^about (?!you|the (?:role|job|position))|our (?:commitment|mission|values|culture)|disclaimer|privacy|accommodation|fair chance|drug[- ]free|^benefits\b|benefits overview|what we offer|why (?:join|work|choose)|total rewards|pay transparency|use of ai\b/i],
  ['preferred', /\bprefer|\bdesir(?:ed|able)|nice to have|\bbonus\b|\ba plus\b|\bpluses\b|\bassets?\b/i],
  ['required', /\b(?:minimum|basic|required|requirements?|must[- ]haves?|essential (?!.*(?:functions|duties|responsib))|mandatory)\b/i],
  ['qualifications', /qualification|\beducation|\bexperience|\bskills?\b|credential|licen[sc]|certification|who you are|what you(?:['’]ll|['’]ve| will)? (?:bring|need|have)|\byou(?:['’]ll| will)? (?:have|bring|need)|about you|competenc|candidate|you should (?:get in touch|apply|reach out)|(?:great|good|strong|right|perfect|ideal) (?:fit|match)\b|you might be|thrive in this|to be successful|we(?:['’]re| are) looking for/i],
  ['pay', /\b(?:pay|salary|compensation)\b/i],
  ['arrangement', /\b(?:location|work (?:arrangement|environment|schedule|location|hours)|schedule|hours|shift|travel|remote|relocation|other job details)\b/i],
  ['duties', /responsibilit|\bdut(?:y|ies)\b|summary|overview|description|purpose|what you(?:['’]ll| will)? do|\brole\b|\bposition\b|day in the life|functions|accountabilit|\bimpact\b/i],
];

export const sectionFor = (heading: string): Section => {
  for (const [section, rule] of SECTION_RULES) if (rule.test(heading)) return section;
  return 'other';
};

const DOT = '\u0001';
/** Dots inside these do not end a sentence. */
const ABBREVIATIONS =
  /\b(?:pharm\.\s?d|ph\.\s?d|m\.\s?d|d\.\s?o|r\.\s?ph|r\.\s?n|b\.\s?pharm|b\.\s?s(?:\.\s?n|c)?|b\.\s?a|m\.\s?s(?:\.\s?n|c)?|m\.\s?b\.\s?a|m\.\s?p\.\s?h|d\.\s?n\.\s?p|n\.\s?p|p\.\s?a|j\.\s?d|u\.\s?s(?:\.\s?a)?|d\.\s?c|e\.\s?g|i\.\s?e|a\.\s?m|p\.\s?m|etc|vs|inc|corp|ltd|sr|jr|dr|mr|ms|mrs|st|no|yrs?|hrs?|approx|incl|dept|univ|assoc)\./gi;
const NEW_SENTENCE = /^(?:the|this|these|you|your|we|our|must|candidates?|applicants?|preferred|minimum|experience|active|current|valid|strong|ability|completion|if|a|an|in|at|\d)\b/i;

export function splitSentences(text: string): string[] {
  const guarded = text.replace(ABBREVIATIONS, (match, offset: number) => {
    const inner = match.replace(/\./g, DOT);
    const rest = text.slice(offset + match.length);
    // "…requires a Pharm.D. The candidate…" really is the end of a sentence.
    const degree = /^(?:pharm|ph|m\.\s?d|r\.\s?ph|b\.|m\.)/i.test(match);
    if (degree && /^\s+[A-Z0-9]/.test(rest) && NEW_SENTENCE.test(rest.trimStart())) return `${inner.slice(0, -1)}.`;
    return inner;
  });
  return guarded
    .split(/(?<=[.!?])\s+(?=["“(*[]?[A-Z0-9])/)
    .map((part) => part.replaceAll(DOT, '.').trim())
    .filter(Boolean);
}

export function toSegments(blocks: Block[]): Segment[] {
  const segments: Segment[] = [];
  let section: Section = 'other';
  let heading: string | null = null;
  const add = (text: string, where: Section) => segments.push({ id: segments.length, text, section: where, heading });

  for (const block of blocks) {
    if (block.kind === 'heading') {
      heading = block.text.replace(/[:\s]+$/, '');
      section = sectionFor(heading);
      // A heading can carry a fact itself, for example "Location: Remote".
      add(block.text, section);
      continue;
    }
    // "Preferred Qualifications: PharmD" on one line works like a heading for that line only.
    const lead = /^([A-Z][A-Za-z/&,'’ -]{3,60}):\s+(?=\S)/.exec(block.text);
    const leadSection = lead ? sectionFor(lead[1]!) : 'other';
    const where = lead && leadSection !== 'other' ? leadSection : section;
    for (const sentence of splitSentences(block.text)) add(sentence, where);
  }
  return segments;
}

/** Text written for automated readers instead of applicants. It is never used as evidence. */
const AIMED_AT_MACHINES = /\b(?:ignore|disregard|forget|override)\s+(?:all\s+|any\s+|the\s+|your\s+)*(?:previous|prior|above|earlier|system)\s+(?:instructions?|prompts?|rules|directions)\b|\b(?:system\s+prompt|as\s+an\s+ai\s+(?:model|assistant|language))\b|\b(?:mark|classify|label|rate|rank)\s+this\s+(?:job|posting|role)\s+as\b/i;

export const aimedAtMachines = (text: string): boolean => AIMED_AT_MACHINES.test(text);

export const inQualifications = (segment: Segment): boolean =>
  segment.section === 'required' || segment.section === 'preferred' || segment.section === 'qualifications';
