import { parseEmployerDate } from '../dates.ts';
import { clip } from './excerpt.ts';
import type { Segment } from './text.ts';

export type EmploymentType = 'Full time' | 'Part time' | 'PRN' | 'Contract' | 'Temporary' | 'Not stated';

export function readEmployment(label: string | null, title: string, segments: Segment[]): EmploymentType[] {
  const types = new Set<EmploymentType>();
  const scan = (text: string) => {
    if (/\bprn\b|\bper[- ]?diem\b|\bas[- ]needed\b|\bcasual\b/i.test(text)) types.add('PRN');
    if (/\bpart[- _]?time\b/i.test(text)) types.add('Part time');
    if (/\bfull[- _]?time\b/i.test(text)) types.add('Full time');
    if (/\bcontract(?:or)?\b/i.test(text)) types.add('Contract');
    if (/\btemp(?:orary)?\b|\bseasonal\b|\bfixed[- ]term\b/i.test(text)) types.add('Temporary');
  };
  scan(`${label ?? ''} | ${title}`);
  // PRN is often only in the text. Other types are only read from sentences that name this job.
  for (const segment of segments) {
    if (segment.section === 'boilerplate') continue;
    if (/\b(?:this|the)\s+(?:role|position|job|opportunity)\b|^(?:employment|job|position|time)\s+type|^schedule|^status/i.test(segment.text) && segment.text.length < 240) {
      if (/\bprn\b|\bper[- ]?diem\b/i.test(segment.text)) types.add('PRN');
      if (types.size === 0) scan(segment.text);
    }
  }
  if (types.has('PRN')) types.delete('Full time');
  return types.size > 0 ? [...types] : ['Not stated'];
}

export interface Pay {
  min: number;
  max: number;
  unit: 'year' | 'hour';
  text: string;
}

/** Some postings leave a stray dot, as in "$99,000. - $115,000". */
const AMOUNT = String.raw`\$?\s?(\d{1,3}(?:,\d{3})+|\d+)(\.\d{1,2})?\.?\s?([kK])?`;
const RANGE = new RegExp(String.raw`${AMOUNT}\s*(?:usd|per\s+hour|\/\s?(?:hr|hour|yr|year))?\s*(?:[-–—]\s*to|-|–|—|to|and)\s*${AMOUNT}`, 'gi');
/** "$153,000 - $246,400" on a line of its own. */
const ONLY_A_RANGE = new RegExp(String.raw`^\s*\$${AMOUNT.slice(3)}\s*(?:-|–|—|to)\s*${AMOUNT}\s*$`, 'i');
/** "We pay $62.50 per hour." */
const ONE_RATE = new RegExp(String.raw`\$\s?(\d{1,3}(?:,\d{3})+|\d+)(\.\d{1,2})?\s*(?:usd\s*)?(?:per|an?|\/)\s*(hour|hr|year|yr|annum)\b`, 'i');
const NOT_THE_WAGE = /\b(?:bonus|sign[- ]on|incentive|differential|reimburse\w*|allowance|stipend|up\s+to|minimum\s+wage|starting\s+(?:wage|pay)\s+(?:for|of)\s+all|all\s+(?:employees|colleagues|associates|team\s+members)|additional|extra|increase|raise|savings?|tuition|401)\b/i;
const FOR_PHARMACISTS = /\bpharmacists?\b|\br\.?\s?ph\.?s?\b|\bpharm\.?\s?ds?\b/i;
const FOR_THIS_JOB = /\b(?:this|the)\s+(?:specific\s+)?(?:position|role|job)\b|\boffering\s+range\b/i;
const ONLY_AN_AMOUNT = /^\W*\$\s?\d[\d,]*(?:\.\d{1,2})?\W*$/;
const PAY_WORDS = /\b(?:pay|salary|salaries|compensation|hourly|wage|base|rate|annual(?:ly)?|per\s+(?:hour|year)|usd)\b/i;

/** Reads the pay range the employer published. Bonuses, equity and relocation amounts are ignored. */
export function readPay(segments: Segment[]): Pay | null {
  const found: (Pay & { sentence: string })[] = [];
  for (const [index, segment] of segments.entries()) {
    // Some employers print "$105,000 - $176,000" alone, under a "Pay Range" heading or after a sentence about pay.
    const alone = ONLY_A_RANGE.test(segment.text) && PAY_WORDS.test(segments[index - 1]?.text ?? '');
    if (!/\$|\busd\b/i.test(segment.text) || (segment.section !== 'pay' && !alone && !PAY_WORDS.test(segment.text))) continue;
    for (const match of segment.text.matchAll(RANGE)) {
      const value = (whole: string, cents: string | undefined, k: string | undefined) => Number(whole.replace(/,/g, '') + (cents ?? '')) * (k ? 1000 : 1);
      let min = value(match[1]!, match[2], match[3]);
      const max = value(match[4]!, match[5], match[6]);
      if (match[6] && !match[3] && min < 1000) min *= 1000;
      const around = segment.text.slice(Math.max(0, match.index - 60), match.index + match[0].length + 40);
      if (/\b(?:bonus|incentive|relocation|sign[- ]on|equity|401)\b[^$]{0,25}$/i.test(segment.text.slice(Math.max(0, match.index - 40), match.index))) continue;
      const unit: Pay['unit'] = /\bhour(?:ly)?\b|\/\s?hr\b|\bper\s+hr\b/i.test(around) && max < 1000 ? 'hour' : max < 400 ? 'hour' : 'year';
      const sane = unit === 'hour' ? min >= 7 && max <= 400 : min >= 15_000 && max <= 2_000_000;
      if (min <= max && sane) found.push({ min, max, unit, text: clip(segment.text, new RegExp(RANGE.source, 'i')).text, sentence: `${alone ? `${segments[index - 1]!.text} ` : ''}${segment.text}` });
    }
  }
  // "Pay Range Minimum:" and "Pay Range Maximum:" as two headings with an amount under each.
  const under = (word: RegExp): number | null => {
    const segment = segments.find(({ heading, text }) => heading && /\b(?:pay|salary|compensation)\b/i.test(heading) && word.test(heading) && ONLY_AN_AMOUNT.test(text));
    return segment ? Number(segment.text.replace(/[^\d.]/g, '')) : null;
  };
  const [least, most] = [under(/\bmin(?:imum)?\b/i), under(/\bmax(?:imum)?\b/i)];
  if (found.length === 0 && least !== null && most !== null && least >= 7 && least <= most) return { min: least, max: most, unit: most < 400 ? 'hour' : 'year', text: `$${least} - $${most}` };
  if (found.length === 0) {
    const one = segments.find(({ section, text }) => section !== 'boilerplate' && ONE_RATE.test(text) && !NOT_THE_WAGE.test(text));
    const match = one && ONE_RATE.exec(one.text)!;
    if (!match) return null;
    const amount = Number(match[1]!.replace(/,/g, '') + (match[2] ?? ''));
    const unit: Pay['unit'] = /^h/i.test(match[3]!) ? 'hour' : 'year';
    return (unit === 'hour' ? amount >= 7 && amount <= 400 : amount >= 15_000 && amount <= 2_000_000) ? { min: amount, max: amount, unit, text: clip(one.text, ONE_RATE).text } : null;
  }
  // "$34-$37 for RNs, $50-$52 for RPhs": use the pharmacists' line. "For this position" beats a company-wide average.
  const best = [FOR_PHARMACISTS, FOR_THIS_JOB].map((words) => found.filter((pay) => words.test(pay.sentence))).find((some) => some.length > 0) ?? found;
  // Several ranges for the same job usually mean several locations. Keep the widest span in the unit that appears first.
  const same = best.filter((pay) => pay.unit === best[0]!.unit);
  return { min: Math.min(...same.map((pay) => pay.min)), max: Math.max(...same.map((pay) => pay.max)), unit: best[0]!.unit, text: best[0]!.text };
}

export interface Travel {
  text: string;
  maxPercent: number | null;
}

const HOW_MUCH_TRAVEL = /\b(?:occasional|minimal|limited|some|frequent|regular|periodic|extensive|domestic|international|overnight)\b[^.;,]{0,20}?\btravel\w*/i;

export function readTravel(segments: Segment[]): Travel | null {
  let best: Travel | null = null;
  for (const segment of segments) {
    // "Travel Requirement:" as a heading, with "0% - 25%" under it.
    const under = segment.heading !== null && /^\W*travel\b/i.test(segment.heading) && /^\W*(?:up\s+to\s+)?\d{1,3}\s?%/i.test(segment.text);
    if (segment.section === 'boilerplate' || !(under || /\btravel/i.test(segment.text))) continue;
    if (/\btravel(?:\s+required)?\s*[:?]\s*(?:no\b|none\b|0\s?%|n\/a)|\bno\s+travel\b|\btravel\s+is\s+not\s+required\b/i.test(segment.text)) {
      best ??= { text: clip(segment.text, /\btravel/i).text, maxPercent: 0 };
      continue;
    }
    // "Travel Requirement:" with nothing after it is only a heading.
    if (/^\W*travel(?:\s+[a-z]+){0,3}\s*:?\s*$/i.test(segment.text)) continue;
    if (/\btravel\s+(?:reimburse\w*|insurance|benefits?|expenses?|assistance|support|stipends?|coverage|discounts?|industry|arrangements?|agency|allowance|distance|pass(?:es)?)\b|\btravell?ers?\b/i.test(segment.text)) continue;
    // A checklist of physical demands: "Travel regularly from the office to various work sites: Rarely".
    if (/\bfrom\s+(?:the\s+)?office\s+to\s+(?:various|other)\b|\bsite[- ]to[- ]site\b/i.test(segment.text)) continue;
    const after = under ? /(\d{1,3})\s?%/.exec(segment.text) : /\btravel\w*\b[^.;]{0,90}?(\d{1,3})\s?%/i.exec(segment.text) ?? /(\d{1,3})\s?%[^.;%]{0,40}\btravel/i.exec(segment.text);
    // "20% to 30%", and "at least 30% and as high as 50% during busy periods".
    const span = /(\d{1,3})\s?%?\s?(?:-|–|to|(?:and|but|or)\s+(?:as\s+(?:high|much)\s+as|up\s+to))\s?(\d{1,3})\s?%/.exec(segment.text);
    const maxPercent = span ? Number(span[2]) : after ? Number(after[1]) : null;
    if (!best || (best.maxPercent === null && maxPercent !== null)) best = { text: clip(segment.text, HOW_MUCH_TRAVEL.test(segment.text) ? HOW_MUCH_TRAVEL : /\btravel\w*/i, span ? new RegExp(span[0].replace(/[.*+?^${}()|[\]\\]/g, '\\$&')) : /\d{1,3}\s?%/).text, maxPercent };
  }
  return best;
}

export interface Hours {
  text: string;
  /** Time zones the sentence names. Empty when it only gives clock times or says "your local time". */
  zones: string[];
  /** The employer would like it but does not demand it. */
  preferred: boolean;
  /** Only for the first weeks or months. */
  atFirst: boolean;
}

const ZONE_NAME = /\b(?:eastern|central|mountain|pacific)\s+(?:(?:standard|daylight)\s+)?(?:time|hours|business\s+hours|zone|tz|schedule|shift)\b|\btime\s+zones?\b/i;
/** Codes such as EST count only in capitals and next to a clock time, the word "hours" or a preference. */
const ZONE_CODE = /\d\s?(?:[aApP]\.?[mM]\.?)?\s?\(?\b(?:E[SD]?T|C[SD]?T|M[SD]?T|P[SD]?T)\b|\b(?:E[SD]?T|C[SD]?T|M[SD]?T|P[SD]?T)\s+(?:business\s+)?(?:hours|time)\b|\bpreference\s+for\s+(?:E[SD]?T|C[SD]?T|M[SD]?T|P[SD]?T)\b/;
const NAMES_A_ZONE = /\b(eastern|central|mountain|pacific)\b(?=(?:(?:\s*(?:,|\/|&|\bor\b|\band\b))+\s*(?:eastern|central|mountain|pacific)\b)*\s+(?:(?:standard|daylight)\s+)?(?:time|hours|business|zone|tz|schedule|shift)\b)/gi;
const ZONES: Record<string, string> = { E: 'Eastern', C: 'Central', M: 'Mountain', P: 'Pacific', G: 'GMT' };

const zonesIn = (text: string): string[] =>
  [...new Set([...text.matchAll(NAMES_A_ZONE), ...text.matchAll(/\b(?:[ECMP][SD]?T|GMT)\b/g)].sort((a, b) => a.index - b.index).map((match) => ZONES[match[0][0]!.toUpperCase()]!))];

/** "Ability to work well across cultures and time zones" sets no hours. */
const ACROSS_ZONES = /\bacross\s+(?:[\w,]+\s+){0,4}time\s+zones\b/i;

/** Working hours tied to a clock or a time zone: what the employer demands first, then what it would like. */
export function readHours(segments: Segment[]): Hours[] {
  const all = segments
    .filter(({ section, text }) => section !== 'boilerplate' && (ZONE_NAME.test(text) || ZONE_CODE.test(text)) && !/\b(?:multiple|various|different|across)\s+(?:\w+\s+)?time\s+zones\b|deadline|clos(?:es|ing)\s+(?:date|on|at)/i.test(text) && !(ACROSS_ZONES.test(text) && zonesIn(text).length === 0))
    .map(({ text }): Hours => ({
      text: clip(text.replace(/^\W+|[\s*]+$/g, ''), ZONE_CODE.test(text) ? ZONE_CODE : ZONE_NAME, /\d{1,2}(?::\d{2})?\s?[ap]\.?m/i).text,
      zones: zonesIn(text),
      preferred: /\b(?:prefer\w*|ideal(?:ly)?|desired)\b/i.test(text) && !/\b(?:must|required)\b/i.test(text),
      atFirst: /\bduring\s+(?:the\s+|your\s+)?(?:first|initial|training|onboarding)\b/i.test(text),
    }));
  return [all.find((hours) => !hours.preferred), all.find((hours) => hours.preferred)].filter((hours) => hours !== undefined);
}

export interface Deadline {
  on: string;
  /** "Anticipated to close", or an employer that says it may go on accepting applications. */
  estimated: boolean;
}

const DATE_WORDS = String.raw`(?:(?:mon|tues|wednes|thurs|fri|satur|sun)day,?\s+)?(\d{1,2}[/-]\d{1,2}[/-]\d{2,4}|\d{4}-\d{2}-\d{2}|(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+\d{1,2}(?:st|nd|rd|th)?,?\s+\d{4})(?!\d)`;
const LAST_DAY = new RegExp(
  String.raw`\b(?:application\s+(?:window|period|deadline)|applications?\b[^.;]{0,40}\b(?:clos\w+|accepted|received|submitted)|accepting\s+applications|deadline\s+to\s+apply|apply\s+(?:by|before|no\s+later\s+than)|advert\s+closes|job\s+posting\s+(?:end\s+date|clos\w+))\b[^;]{0,60}?${DATE_WORDS}`,
  'i',
);

/** The last day to apply, where the employer writes it in the text. "Not stated" would be wrong for these jobs. */
export function readDeadline(segments: Segment[]): Deadline | null {
  for (const { text } of segments) {
    const match = LAST_DAY.exec(text);
    if (!match || /\binternal\s+(?:applications?|candidates?|applicants?)\b/i.test(text)) continue;
    // "1/12/27" and "01-18-2027" are month, day and year.
    const short = /^(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})$/.exec(match[1]!);
    const { on } = parseEmployerDate(short ? `${short[1]}/${short[2]}/${short[3]!.length === 2 ? `20${short[3]}` : short[3]}` : match[1], 'UTC');
    if (on) return { on, estimated: /\banticipat\w*|\bexpect\w*|\bestimat\w*|\bcontinue\s+(?:to\s+)?accept/i.test(text) };
  }
  return null;
}

export function readExperience(segments: Segment[]): string[] {
  const years = /\b(?:\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten)\s*(?:\(\d{1,2}\))?\s*(?:\+|or\s+more|plus)?\s*(?:-|–|to)?\s*(?:\d{1,2}\+?)?\s*(?:years?|yrs?)\b/i;
  const pick = (sections: Segment['section'][]) => segments.filter((segment) => sections.includes(segment.section) && years.test(segment.text) && !/years?\s+(?:old|of\s+age)/i.test(segment.text)).map((segment) => segment.text);
  const required = pick(['required', 'qualifications']);
  return (required.length > 0 ? required : pick(['other', 'duties'])).slice(0, 3).map((text) => clip(text, years).text);
}
