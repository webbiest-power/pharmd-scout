import { clip, type Clip } from './excerpt.ts';
import { partAbout, statesIn } from './places.ts';
import { inQualifications, type Segment } from './text.ts';

export type DegreeStatus = 'Required' | 'Accepted' | 'Preferred' | 'Unspecified';
export type LicenseStatus = 'Required' | 'Accepted' | 'Preferred' | 'Not required' | 'Not stated';
export type LicenseScope = 'listed states' | 'any state' | 'state of residence' | 'not stated';
export type LicenseTiming = 'at hire' | 'after hire' | 'not stated';

export interface Finding<S extends string = string> {
  status: S;
  segment: Segment;
  /** False when the wording allows more than one reading. Unsure findings are never published on their own. */
  sure: boolean;
  /** True when the sentence itself says "required" or "must", not just the heading above it. */
  explicit: boolean;
  reason: string;
}

// Names for the degree, the license and the profession.
const PHARMD = String.raw`(?<![a-z])(?:pharm[\s.\-]{0,2}d(?![a-z])\.?|pharm[\s.\-]{0,2}ds\b|d\.\s?pharm\b|doctor(?:ate|al|s)?(?:['’]s)?(?:\s+(?:level\s+)?degrees?)?\s+(?:of|in)\s+(?:clinical\s+)?pharmacy|doctor(?:ate|al)\s+pharmacy(?:\s+degree)?|pharmacy\s+doctorate)`;
const RPH = String.raw`(?<![a-z.])r\.?\s?ph\.?(?![a-z])`;
const LICENSE = String.raw`(?:${RPH}|(?:registered|licensed|licensure\s+as\s+an?|licen[sc]e\s+as\s+an?|licensed\s+as\s+an?)\s+(?:\w+\s+){0,2}pharmacists?\b(?!\s+tech)|pharmacist(?:['’]?s)?\s+(?:\w+\s+){0,2}?(?:licen[sc]es?|licensure|registration)\b|licen[sc](?:e|es|ed|ure)\b[^.;]{0,60}?\b(?:to\s+practice\s+(?:\w+\s+){0,2}pharmacy|(?:as\s+an?\s+)?pharmacist\b(?!\s+tech))|(?:pharmacy|pharmacists?)\s+licen[sc](?:e|es|ure)\b)`;
const PHARMACY_DEGREE = String.raw`(?:\bb\.?\s?s?\.?\s?(?:in\s+)?pharm\b\.?|\bb\.?\s?pharm\b|pharmacy\s+degrees?|(?:degree|bachelor(?:['’]?s)?|b\.?s\.?|master(?:['’]?s)?|graduate|graduation)\b[^.;:]{0,90}?\b(?:in|of|from)\b(?:[^.;:]{0,60}?|[^.;:,]{0,40}(?:,[^.;:,]{1,40}){2,7}?)\bpharmacy\b)`;

export const mentionsPharmD = (text: string): boolean => new RegExp(PHARMD, 'i').test(text);
export const mentionsPharmacist = (text: string): boolean => /\bpharmacists?\b/i.test(text) || new RegExp(RPH, 'i').test(text);
/** "Doctoral degree in a clinical discipline (e.g. medicine, pharmacy, nursing)". The PharmD is that degree. Some postings run words together: "orDoctoral". */
const DOCTORAL_PHARMACY = /(?:(?<!p(?:ost|re)[- ]?)doctoral|(?<!p(?:ost|re)[- ]?)doctorates?|\bterminal)\b(?:[- ]level)?(?:\s+degrees?)?([^.;]{0,130}?)\bpharmacy\b(?!\s+(?:benefits?|claims?|experience|operations|management|technician|industry|systems?|network|services?|settings?|environment|data|business|residency|fellowship))/i;
/** Dots in "e.g." do not end a sentence. The length stays the same, so positions still fit the original. */
const withoutAbbreviations = (text: string): string => text.replace(/\b([ei])\.(\s?)([ge])\./gi, '$1 $2$3 ');

export const mentionsCredential = (text: string): boolean => mentionsPharmD(text) || new RegExp(LICENSE, 'i').test(text) || new RegExp(PHARMACY_DEGREE, 'i').test(text);

/** Other qualifications that turn "the PharmD" into "one of several". */
const OTHER_DEGREE =
  /(?<![a-z])(?:m\.?\s?d\.?(?![a-z])|d\.?\s?o\.?(?![a-z])(?=[\s,/)]|$)|ph\.?\s?d\.?s?(?![a-z])|d\.?n\.?p\.?(?![a-z])|r\.?n\.?(?![a-z])|n\.?p\.?(?![a-z])|p\.?a\.?(?:-c)?(?![a-z])|b\.?s\.?n\.?(?![a-z])|m\.?s\.?n\.?(?![a-z])|m\.?p\.?h\.?(?![a-z])|m\.?s\.?c?\.?(?![a-z])|m\.?b\.?a\.?(?![a-z])|m\.?h\.?a\.?(?![a-z])|b\.?s\.?c?\.?(?![a-z])|b\.?a\.?(?![a-z])|j\.?d\.?(?![a-z])|dvm|dds|psyd|edd|drph|aprn|lpn|lvn|bachelor(?:['’]?s)?|master(?:['’]?s)?|doctorate|doctoral|advanced\s+(?:\w+\s+){0,3}degree|graduate\s+degree|medical\s+doctor|doctor\s+of\s+medicine|physicians?|nurses?|nursing|physician\s+assistants?|dietitians?|social\s+workers?)(?![a-z])/gi;
const OTHER_LICENSE = /(?<![a-z])(?:r\.?n\.?(?![a-z])|n\.?p\.?(?![a-z])|p\.?a\.?(?:-c)?(?![a-z])|m\.?d\.?(?![a-z])|aprn|lpn|lvn|lcsw|registered\s+nurses?|nurses?|nursing|nurse\s+practitioners?|physicians?|physician\s+assistants?|social\s+workers?|clinicians?|pharmacy\s+technicians?|technicians?)(?![a-z])/gi;

type Cue = 'not required' | 'preferred' | 'required' | 'accepted';
const CUES: [Cue, RegExp][] = [
  ['not required', /\b(?:not|isn['’]t|no longer)\s+(?:strictly\s+|necessarily\s+)?(?:be\s+)?(?:required|necessary|mandatory|needed|essential)\b|\bdoes\s+not\s+require\b|\bwithout\s+(?:an?\s+)?(?=pharm)/gi],
  ['preferred', /\b(?:strongly\s+|highly\s+)?(?:preferred|desired|desirable|preferable|preferably|prefers?)\b|\bpreference\b|\b(?:a|an|is)\s+(?:big\s+|strong\s+|definite\s+|huge\s+)?(?:plus|bonus|asset|advantage)\b|\bnice\s+to\s+have\b|\bideally\b|\badvantageous\b|\bbeneficial\b|\bhighly\s+(?:valued|regarded)\b|\b(?:is|are)\s+valued\b|\b(?:strongly|especially|particularly|highly)\s+encouraged\b/gi],
  ['accepted', /\b(?:accepted|acceptable|considered|welcomed?|in\s+lieu\s+of|qualif(?:y|ies)|open\s+to(?=\s+(?:candidates\s+with\s+an?\s+)?pharm))\b/gi],
  // "You have a PharmD and an active license" describes who the employer wants. "If you have a PharmD" does not.
  ['required', /\b(?:required|requires?|requirement|mandatory|must)\b|\b(?:seeking|looking\s+for|hiring)\b|(?<!\bif\s)\byou\s+(?:have|hold|possess)\b|\byou['’]ve\s+got\b/gi],
];

interface FoundCue {
  cue: Cue;
  start: number;
  end: number;
}

function cuesIn(clause: string): FoundCue[] {
  const found: FoundCue[] = [];
  for (const [cue, pattern] of CUES) {
    for (const match of clause.matchAll(pattern)) {
      const start = match.index;
      const end = start + match[0].length;
      if (!found.some((other) => start < other.end && end > other.start)) found.push({ cue, start, end });
    }
  }
  return found.sort((a, b) => a.start - b.start);
}

/** Words that a trailing "preferred" can belong to instead of the degree, as in "PharmD with residency preferred". */
const RIVAL = /\b(?:residency|fellowship|pgy|experience|years?|certifications?|certified|bcps|bcacp|board|training|knowledge|background|skills?|licen[sc])\b/i;

const PEOPLE_BEFORE =
  /\b(?:with|alongside|supports?|supporting|assists?|assisting|to|by|from|for|between|among|of|under|our|other|train|trains|training|educat\w+|mentor\w*|precept\w*|supervis\w+|lead|leads|leading|manage|manages|managing|oversee\w*|coach\w*|collaborat\w+|partner\w*|consult\w*|liais\w+|refer\w*|escalat\w+|including|engage\w*|present\w*)\s+(?:(?:the|a|an|our|other|licensed|registered|clinical|staff|team|teams|of|and|external|internal|physicians?|nurses?|prescribers?|providers?|md|mds|rn|rns|hcps?|members|patients|customers|clients),?\s+){0,6}$/i;
const PEOPLE_AFTER = /^\)?s?\s*(?:,?\s*(?:and|&|or)\s+)?(?:students?|interns?|residents?|colleagues?|teams?|staff|members|reviewers?|partners?|leads?|led\b|leaders?|counterparts?|faculty|(?:and|or)\s+(?:pharmacy\s+)?technicians?|audiences?|customers?|prescribers?|will\s+(?:review|verify|approve))/i;
const STUDENT_NEAR = /\b(?:currently\s+(?:enrolled|pursuing)|pursuing|enrolled\s+in|working\s+toward|candidates?\s+for|rising|expected\s+graduation|(?:pharm\.?\s?d\.?|pharmacy)\s+(?:students?|candidates?|interns?))\b/i;

interface Mention {
  start: number;
  end: number;
}

const mentionsOf = (clause: string, pattern: string): Mention[] => {
  const mentions: Mention[] = [];
  for (const match of clause.matchAll(new RegExp(pattern, 'gi'))) {
    const start = match.index;
    const end = start + match[0].length;
    const last = mentions.at(-1);
    // "Doctor of Pharmacy (PharmD)" is one degree named twice.
    if (last && /^[\s().,:-]*(?:degree)?[\s().,:-]*$/i.test(clause.slice(last.end, start))) last.end = end;
    else mentions.push({ start, end });
  }
  return mentions;
};

/** "No pharmacist license required." */
const ruledOut = (clause: string, mention: Mention): boolean =>
  /\bno\s+(?:\w+\s+){0,2}$/i.test(clause.slice(0, mention.start)) && /^\s*(?:\w+\s+){0,2}?(?:required|needed|necessary)\b/i.test(clause.slice(mention.end));

/** "MD, PharmD or PhD" on a line of its own lists what the employer accepts, whatever heading it stands under. */
function onlyCredentials(text: string): boolean {
  if (!/\bor\b|\/|,/i.test(text)) return false;
  const rest = [new RegExp(PHARMD, 'gi'), new RegExp(LICENSE, 'gi'), new RegExp(PHARMACY_DEGREE, 'gi'), OTHER_DEGREE].reduce((left, pattern) => left.replace(pattern, ' '), text);
  return rest.replace(/\b(?:and|or|an?|the|in|of|degrees?|licen[sc]e|equivalent|other|related|clinical|sciences?|pharmacy|pharmacist)\b/gi, ' ').replace(/[\W_]+/g, '') === '';
}

/** Finds the word that sets the strength of a requirement: the first one after it, else the closest one before it. */
function strengthOf(clause: string, mention: Mention, segment: Segment): { cue: Cue | null; group: string; sure: boolean; explicit: boolean } {
  const cues = cuesIn(clause);
  const before = cues.filter((cue) => cue.end <= mention.start).at(-1) ?? null;
  const after = cues.find((cue) => cue.start >= mention.end) ?? null;
  const groupStart = before ? before.end : 0;
  const groupEnd = after ? after.start : clause.length;
  const group = clause.slice(groupStart, groupEnd);
  const bySection: Cue | null = segment.section === 'preferred' ? 'preferred' : segment.section === 'required' || segment.section === 'qualifications' || onlyCredentials(segment.text) ? 'required' : null;

  if (after) {
    const gap = clause.slice(mention.end, after.start);
    const belongsElsewhere = after.cue === 'preferred' && RIVAL.test(gap);
    if (!belongsElsewhere) return { cue: after.cue, group, sure: true, explicit: true };
    if (before) return { cue: before.cue, group, sure: true, explicit: true };
    if (segment.section === 'required' || segment.section === 'preferred') return { cue: bySection, group, sure: true, explicit: false };
    return { cue: 'preferred', group, sure: false, explicit: false };
  }
  if (before) {
    // "Bachelor's degree required, PharmD" leaves the PharmD without a clear strength of its own.
    const orphan = /^\s*[,)]/.test(clause.slice(before.end)) && before.cue !== 'preferred';
    return { cue: orphan ? bySection : before.cue, group, sure: !orphan || bySection !== null, explicit: !orphan };
  }
  return { cue: bySection, group, sure: bySection !== null, explicit: false };
}

function hasAlternative(group: string, mention: string, others: RegExp, context: { clause: string; next: string; previous: string }): boolean {
  const masked = group.replace(new RegExp(PHARMD, 'gi'), (match) => '§'.repeat(match.length)).replace(mention, (match) => '§'.repeat(match.length));
  const at = masked.indexOf('§');
  if (at < 0) return false;
  const end = masked.lastIndexOf('§') + 1;
  const found = [...masked.matchAll(others)].filter((match) => !/^\s*$/.test(match[0]));
  for (const match of found) {
    const [from, to] = match.index < at ? [match.index + match[0].length, at] : [end, match.index];
    const between = masked.slice(from, to);
    if (/\bor\b|\/|\be\.?\s?g\b|such as|\blike\b|including|\bvs\b/i.test(between)) return true;
    if (/,/.test(between) && !/\b(?:and|with|plus)\b/i.test(between)) return true;
    if (/^[\s(]*$/.test(between) && /\(\s*(?:e\.?g\.?)?/.test(between) && /\bor\b|,|\//.test(masked.slice(end, end + 40))) return true;
  }
  // "PharmD or equivalent" counts. "PharmD with residency or equivalent" is about the residency.
  const tail = masked.slice(end, end + 45);
  if (/^[\s).,]*(?:degree)?[\s).,]*or\s+(?:an?\s+)?(?:equivalent|comparable|related|similar|other|(?:[\w-]+\s+){0,3}degree\b)/i.test(tail)) return true;
  if (/^\s*(?:and\/or|or)\b/i.test(context.clause)) return true;
  if (/^\s*(?:and\/or|or)\b/i.test(context.next) || /\b(?:and\/or|or)\s*[:;,]?\s*$/i.test(context.previous)) return true;
  if (/\bor\s*[:;,]?\s*$/i.test(context.clause)) return true;
  return false;
}

function clausesOf(text: string): string[] {
  return text.split(/;\s*|\s+[–—]\s+/).filter((part) => part.trim());
}

/** "For Acme Specialty Pharmacy, a PharmD is acceptable" speaks for one part of the company only. */
const oneUnitOnly = (clause: string, mention: Mention): boolean => {
  const lead = /^\s*for\s+(?:the\s+)?[A-Z][\w&.'’-]*(?:\s+(?:and\s+|&\s+|of\s+)?[A-Z][\w&.'’-]*){0,5}(?:\s+(?:only|positions?|roles?|team))?\s*[,:]/i.exec(clause);
  return Boolean(lead && lead[0].length <= mention.start && /[A-Z]/.test(lead[0].slice(4)));
};

/** "For PharmD, 2 years of experience; for PhD, 4 years" sets the experience for each degree it accepts. */
const perDegree = (clause: string, mention: Mention): boolean => /^\s*(?:and\s+)?for\s+(?:(?:candidates|applicants|those)\s+with\s+)?(?:an?\s+)?$/i.test(clause.slice(0, mention.start));

/** "Working with professionals at different levels as teammates (e.g., RNs, PharmDs)" counts heads. "A doctorate such as PharmDs or PhDs" names degrees. */
const crowd = (clause: string, mention: Mention): boolean => {
  const before = clause.slice(0, mention.start);
  return /ds$/i.test(clause.slice(mention.start, mention.end)) && /\b(?:team\s?mates?|colleagues?|professionals|peers|staff|teams?|disciplines|stakeholders|partners|clinicians|providers|experts)\b/i.test(before) && !/\b(?:degrees?|doctora\w+|education|graduates?)\b/i.test(before);
};

const ownUse = (clause: string, mention: Mention): 'qualification' | 'people' | 'student' => {
  if (perDegree(clause, mention)) return 'qualification';
  const before = clause.slice(Math.max(0, mention.start - 90), mention.start);
  if (/\bopen\s+to\s+(?:candidates\s+with\s+an?\s+)?$/i.test(before)) return 'qualification';
  const after = clause.slice(mention.end, mention.end + 40);
  if (STUDENT_NEAR.test(clause.slice(Math.max(0, mention.start - 60), mention.end + 24))) return 'student';
  if (PEOPLE_AFTER.test(after)) return 'people';
  // "Experience working with a licensed pharmacist" is about a colleague.
  if (/\b(?:work(?:ing|ed)?|collaborat\w+|partner\w*|interact\w*|communicat\w+|liais\w+)\s+(?:\w+\s+){0,2}?(?:with|alongside|under|for)\s+(?:(?:the|an?|our|other|licensed|registered|clinical|staff)\s+){0,4}$/i.test(before)) return 'people';
  // "Degree from a college of pharmacy" and "seeking a PharmD to work with…" are not about coworkers.
  if (PEOPLE_BEFORE.test(before) && !/\b(?:degree|graduate|licen[sc]\w*|experience|complet\w+|possession|attainment|holder|substitut\w+)\s+(?:\w+\s+){0,3}$/i.test(before)) return 'people';
  return 'qualification';
};

export function readDegree(segments: Segment[]): Finding<DegreeStatus | 'Not required'>[] {
  const findings: Finding<DegreeStatus | 'Not required'>[] = [];
  segments.forEach((segment, index) => {
    if (segment.section === 'boilerplate' || !mentionsPharmD(segment.text)) return;
    const clauses = clausesOf(segment.text);
    clauses.forEach((clause, position) => {
      const neighbors = {
        clause,
        next: clauses[position + 1] ?? segments[index + 1]?.text ?? '',
        previous: clauses[position - 1] ?? segments[index - 1]?.text ?? '',
      };
      for (const mention of mentionsOf(clause, PHARMD)) {
        const use = ownUse(clause, mention);
        if (use === 'student' || crowd(clause, mention)) continue;
        if (ruledOut(clause, mention)) {
          findings.push({ status: 'Not required', segment, sure: true, explicit: true, reason: 'The posting says a PharmD is not required' });
          continue;
        }
        const { cue, group, sure, explicit } = strengthOf(clause, mention, segment);
        if (use === 'people') {
          // A coworker mention never qualifies. Inside the qualifications it is odd enough to look at.
          if (segment.section === 'required' && cue === 'required') findings.push({ status: 'Unspecified', segment, sure: false, explicit: false, reason: 'A PharmD is mentioned in the requirements, but it may describe coworkers' });
          continue;
        }
        const alternative = hasAlternative(group, clause.slice(mention.start, mention.end), OTHER_DEGREE, neighbors) || /\bor\s+(?:an?\s+)?r\.?\s?ph\b|\/\s*r\.?\s?ph\b|r\.?\s?ph\.?\s*(?:\/|or)\s*pharm/i.test(clause) || (perDegree(clause, mention) && clauses.some((other) => other !== clause && other.search(OTHER_DEGREE) >= 0));
        // "Advanced degree required, PharmD (preferred) or PhD" accepts a PharmD and likes it best.
        const favored = cue === 'preferred' && /^\s*\((?:strongly\s+|highly\s+)?preferred\)\s*(?:,|or\b)/i.test(clause.slice(mention.end)) && cuesIn(clause.slice(0, mention.start)).some((found) => found.cue === 'required');
        if (favored) {
          findings.push({ status: 'Accepted', segment, sure: true, explicit: true, reason: 'A PharmD is one of several qualifications the posting accepts' });
          findings.push({ status: 'Preferred', segment, sure: true, explicit: true, reason: 'The posting prefers a PharmD' });
        } else if (!cue) {
          findings.push({ status: 'Unspecified', segment, sure: false, explicit: false, reason: 'A PharmD is mentioned outside the qualifications without saying whether it is needed' });
        } else if (cue !== 'not required' && oneUnitOnly(clause, mention)) {
          findings.push({ status: 'Unspecified', segment, sure: false, explicit: false, reason: 'A PharmD is named for one part of the company only' });
        } else if (cue === 'not required') {
          findings.push({ status: 'Not required', segment, sure: true, explicit, reason: 'The posting says a PharmD is not required' });
        } else if (cue === 'preferred') {
          findings.push({ status: 'Preferred', segment, sure, explicit, reason: sure ? 'The posting prefers a PharmD' : 'It is unclear whether the PharmD or the experience is what the employer prefers' });
        } else if (cue === 'accepted' || alternative) {
          findings.push({ status: 'Accepted', segment, sure, explicit, reason: 'A PharmD is one of several qualifications the posting accepts' });
        } else {
          findings.push({ status: 'Required', segment, sure, explicit, reason: 'The posting requires a PharmD' });
        }
      }
    });
  });
  return findings;
}

export interface LicenseFinding extends Finding<LicenseStatus> {
  scope: LicenseScope;
  states: string[];
  timing: LicenseTiming;
}

const AFTER_HIRE = /\bwithin\s+(?:\w+\s+){1,3}(?:days?|weeks?|months?|years?)\b|\b(?:ability|able|willing(?:ness)?|eligible|eligibility)\s+(?:to\s+(?:obtain|become|acquire|get|apply)|for\s+licen)|\blicen[sc]e[- ]eligible\b|\bobtain\w*\s+(?:\w+\s+){0,6}licen[sc]|\bafter\s+(?:hire|start)/i;
/** "PharmD or RPh license" takes either one. "PharmD or BS in Pharmacy, RPh required" does not. */
const DEGREE_OR_LICENSE = new RegExp(`(?:${PHARMD})\\)?(?:\\s+degree)?\\s*(?:or|and/or|/)\\s*(?:(?:an?|active|current|valid|unrestricted|registered)\\s+){0,3}(?:${RPH}|pharmacist\\s+licen)|(?:${RPH}|pharmacist\\s+licen[sc](?:e|ure))\\s*(?:or|/)\\s*(?:an?\\s+)?(?:${PHARMD})`, 'i');
/** "Licensed as a pharmacist in the state of California" states a demand under any heading. */
const STARTS_AS_DEMAND = /^\W*(?:(?:must\s+)?be\s+)?(?:an?\s+)?(?:(?:active|current|valid|unrestricted)\b[^.;]{0,40}\bpharmacist\s+licen[sc](?:e|ure)|(?:licensed|registered|licensure)\s+as\s+an?\s+(?:\w+\s+){0,2}pharmacist)\b/i;
/** "Must be licensed in Arizona and obtain a Texas license within 45 days": one at hire, one later. */
const NOW_AND_LATER = /\b(?:must\s+(?:be\s+licensed|hold|have)|active|current|licensed)\b[^.;]{0,90}\band\s+(?:(?:must|also|then|be|able|to)\s+)*(?:obtain|acquire|secure|get)\b[^.;]{0,40}\blicen[sc]/i;
const AT_HIRE = /\b(?:active|current|valid|unrestricted|existing|good standing|at (?:the )?time of (?:hire|application)|upon hire|prior to (?:hire|start)|at hire)\b|\bmust\s+(?:have|hold|possess|be|maintain)\b/i;

/** Under "Licensure / Certification / Registration": "Pharmacist obtained prior to hire date." The line names the license, the heading says that it is one. */
const CREDENTIAL_HEADING = /licen[sc]|certif|registr|credential/i;
const CREDENTIAL_LINE = /^\W*(?:(?:registered|licensed|clinical|staff)\s+)?pharmacist\b(?!\s*(?:tech|intern|assist))[^.;,]{0,30}?(?:\s+(?:obtained|credentialed|(?:is\s+)?required)\b|\s*$)/i;
/** "Must hold at least one active license in the following states: IL, IN, WI." Another sentence says that it is the pharmacist license. */
const LICENSE_LIST = /\b(?:hold|have|possess|maintain|requires?|required)\b[^.;]{0,60}\blicen[sc](?:e|es|ure)\b[^.;]{0,20}\b(?:in|from)\b[^.;]{0,40}\bstates?\b/i;

export function readLicense(segments: Segment[], forPharmacist = false): LicenseFinding[] {
  const findings: LicenseFinding[] = [];
  const named = segments.some((segment) => segment.section !== 'boilerplate' && new RegExp(LICENSE, 'i').test(segment.text));
  segments.forEach((segment, index) => {
    if (segment.section === 'boilerplate') return;
    if (!new RegExp(LICENSE, 'i').test(segment.text)) {
      const states = statesIn(segment.text);
      const listed = named && inQualifications(segment) && states.length > 0 && LICENSE_LIST.test(segment.text) && !/\b(?:nurs|driver|technician|insurance|physician|medical)\w*/i.test(segment.text);
      const credential = segment.heading !== null && CREDENTIAL_HEADING.test(segment.heading) && CREDENTIAL_LINE.test(segment.text) && segment.text !== segment.heading;
      if (listed || credential) {
        const timing: LicenseTiming = AFTER_HIRE.test(segment.text) ? 'after hire' : AT_HIRE.test(segment.text) ? 'at hire' : 'not stated';
        const status: LicenseStatus = segment.section === 'preferred' || /\bprefer/i.test(segment.text) ? 'Preferred' : 'Required';
        findings.push({ status, segment, sure: true, explicit: false, scope: listed ? 'listed states' : 'not stated', states: listed ? states : [], timing, reason: status === 'Required' ? 'The posting requires a pharmacist license' : 'The posting prefers a pharmacist license' });
      }
      return;
    }
    const clauses = clausesOf(segment.text);
    clauses.forEach((clause, position) => {
      for (const mention of mentionsOf(clause, LICENSE)) {
        const phrase = clause.slice(mention.start, mention.end);
        if (/technician/i.test(phrase) || /^\s*tech/i.test(clause.slice(mention.end))) continue;
        const use = ownUse(clause, mention);
        if (use !== 'qualification') continue;
        const { cue, group, sure, explicit } = strengthOf(clause, mention, position === 0 && STARTS_AS_DEMAND.test(clause) && !inQualifications(segment) ? { ...segment, section: 'qualifications' } : segment);
        const masked = group.replace(new RegExp(PHARMD, 'gi'), ' ');
        // "Licensed physician, nurse or pharmacist" names the others before the pharmacist.
        const alternative = phrase.search(OTHER_LICENSE) >= 0 || DEGREE_OR_LICENSE.test(clause) || hasAlternative(masked, phrase, OTHER_LICENSE, {
          clause,
          next: clauses[position + 1] ?? segments[index + 1]?.text ?? '',
          previous: clauses[position - 1] ?? '',
        });
        // "pharmacy license" can mean the store's own license, so it needs a personal cue.
        // Under "Licenses and certifications", or among the qualifications of a pharmacist job, it is the applicant's.
        const applicant = CREDENTIAL_HEADING.test(segment.heading ?? '') || (forPharmacist && inQualifications(segment));
        const facility = /^pharmacy\s+licen/i.test(phrase) && !applicant && !/\b(?:active|current|valid|unrestricted|must|hold|possess|state)\b/i.test(clause);
        // "Must reside in California and hold an active pharmacist license in Nevada" is a Nevada license.
        const states = statesIn(partAbout(segment.text, /\blicen[sc]|\bregist|\br\.?\s?ph\b/i));
        const scope: LicenseScope = /\bstate\s+(?:of\s+(?:residence|residency|domicile)|(?:in\s+which|where)\s+(?:you|they|the\s+\w+)\s+(?:live|reside))|\b(?:resident|home)\s+state\b/i.test(segment.text)
          ? 'state of residence'
          : states.length > 0
            ? 'listed states'
            : /\b(?:any|at\s+least\s+one|one\s+or\s+more|an?)\s+(?:u\.?\s?s\.?\s+)?states?\b/i.test(segment.text)
              ? 'any state'
              : 'not stated';
        const timing: LicenseTiming = NOW_AND_LATER.test(clause) ? 'at hire' : AFTER_HIRE.test(clause) ? 'after hire' : AT_HIRE.test(clause) ? 'at hire' : 'not stated';
        const base = { segment, explicit, scope, states: scope === 'listed states' ? states : [], timing };
        if (ruledOut(clause, mention)) findings.push({ ...base, status: 'Not required', sure: true, reason: 'The posting says a pharmacist license is not required' });
        else if (!cue) findings.push({ ...base, status: 'Not stated', sure: false, reason: 'A pharmacist license is mentioned outside the qualifications without saying whether it is needed' });
        else if (cue === 'not required') findings.push({ ...base, status: 'Not required', sure: true, reason: 'The posting says a pharmacist license is not required' });
        else if (cue === 'preferred') findings.push({ ...base, status: 'Preferred', sure: sure && !facility, reason: 'The posting prefers a pharmacist license' });
        else if (cue === 'accepted' || alternative) findings.push({ ...base, status: 'Accepted', sure: sure && !facility, reason: 'A pharmacist license is one of several the posting accepts' });
        else findings.push({ ...base, status: 'Required', sure: sure && !facility, reason: 'The posting requires a pharmacist license' });
      }
    });
  });
  return findings;
}

/** "Must obtain secondary license within 90 days of hire": one license at hire, another one later. */
export const laterLicense = (segments: Segment[]): Segment | null =>
  segments.find((segment) => segment.section !== 'boilerplate' && (NOW_AND_LATER.test(segment.text) || /\b(?:secondary|second|additional|another|other|multiple|multi-?state)\s+(?:\w+\s+){0,2}licen[sc](?:es?|ures?)\b/i.test(segment.text)) && AFTER_HIRE.test(segment.text) && !/technician|nurs|physician/i.test(segment.text)) ?? null;

export interface RoleReading {
  seeksPharmacist: 'yes' | 'no' | 'unsure';
  titleSaysPharmacist: boolean;
  segment: Segment | null;
  reason: string;
}

const SUPPORT_TITLE = /\b(?:recruit\w*|talent|sourcer|coordinator|scheduler|assistant|associate\s+to|support\s+(?:rep|spec|assoc)\w*|sales|account\s+(?:manager|executive)|analyst|engineer|developer|paralegal|trainer|instructor)\b/i;

export const isTechnicianTitle = (title: string): boolean => /\btechnicians?\b|\bpharm(?:acy|acist)?\.?\s+tech\b/i.test(title);
/** "Pharmacist Assistant" and "Pharmacy Aide", but not "Pharmacy Assistant Director". */
export const isHelperTitle = (title: string): boolean => /\bpharmac(?:y|ist)(?:['’]s)?\s+(?:assistant|aide|clerk|cashier)s?\b(?!\s+(?:director|manager|vice|supervisor|professor|dean))/i.test(title);
export const isStudentTitle = (title: string): boolean => /\b(?:intern|interns|internship|extern|externship|student|co-?op|undergraduate|apprentice(?:ship)?)\b/i.test(title) && !/\bfellow/i.test(title);
export const titleSaysPharmacist = (title: string): boolean => /\bpharmacists?\b/i.test(title);

/** Words between "seeking" and "pharmacist" that show the pharmacist is a colleague: "seeking a coordinator to support our pharmacists". */
const SEEKS = /\b(?:seeking|looking\s+for|hiring|recruiting|in\s+search\s+of)\s+(?:an?\s+|our\s+next\s+)?(?:(?!(?:to|with|who|that|for|under|alongside|support\w*|assist\w*|report\w*|help\w*|join)\b)[\w,/&'’-]+\s+){0,7}?pharmacists?\b(?!\s+(?:tech|assist|intern))/i;
const MUST_BE = /\bmust\s+be\s+(?:an?\s+)?(?:(?!(?:by|with|to|under|able|for|or|on|in|reviewed|approved|verified|supervised|overseen)\b)[\w-]+,?\s+){0,3}?pharmacist\b(?!\s+(?:tech|assist|intern)|\s*(?:,|\/|or\b))/i;

export function readRole(title: string, segments: Segment[]): RoleReading {
  if (titleSaysPharmacist(title)) {
    return SUPPORT_TITLE.test(title)
      ? { seeksPharmacist: 'unsure', titleSaysPharmacist: true, segment: null, reason: 'The title includes "pharmacist" but may describe a support role' }
      : { seeksPharmacist: 'yes', titleSaysPharmacist: true, segment: null, reason: 'The job title is a pharmacist role' };
  }
  let unsure: RoleReading | null = null;
  for (const segment of segments) {
    if (segment.section === 'boilerplate') continue;
    const text = segment.text;
    if (!/\bpharmacists?\b/i.test(text)) continue;
    if (SEEKS.test(text)) return { seeksPharmacist: 'yes', titleSaysPharmacist: false, segment, reason: 'The posting says it is looking for a pharmacist' };
    if (MUST_BE.test(text)) return { seeksPharmacist: 'yes', titleSaysPharmacist: false, segment, reason: 'The posting says you must be a pharmacist' };
    if ((segment.section === 'required' || segment.section === 'qualifications') && /\bexperience\s+(?:working\s+)?as\s+an?\s+(?:[\w/-]+\s+){0,3}pharmacist\b|\b(?:clinical\s+|staff\s+|retail\s+|hospital\s+)?pharmacist\s+experience\b/i.test(text) && !/\bprefer|\bplus\b|\bdesir/i.test(text) && !/\bor\b/i.test(text)) {
      return { seeksPharmacist: 'yes', titleSaysPharmacist: false, segment, reason: 'The posting requires experience as a pharmacist' };
    }
    if (!unsure && /^(?:the|this|as\s+(?:an?|our|the))\s+(?:[\w/&-]+\s+){0,6}pharmacist\b(?:,|\s+(?:is|will|role|position|serves|provides|performs|reviews|you)\b)/i.test(text)) {
      unsure = { seeksPharmacist: 'unsure', titleSaysPharmacist: false, segment, reason: 'The description talks about a pharmacist role, but the title and requirements do not confirm it' };
    }
  }
  return unsure ?? { seeksPharmacist: 'no', titleSaysPharmacist: false, segment: null, reason: 'Nothing says the employer is looking for a pharmacist' };
}

// "Physician, pharmacist or nurse with five years in drug safety." One person, so the singular: "pharmacists" are colleagues or customers.
const KIND = String.raw`(?:(?:registered|licensed|clinical|practicing|practising|qualified|certified|experienced|advanced[\s-]practice|medical|health\s?care|allied[\s-]health|retail|hospital|community|specialty|staff)\s+){0,2}`;
const PHARMACIST = String.raw`${KIND}pharmacist(?![\w-])(?:\s*\((?:r\.?\s?ph\.?|pharm\.?\s?d\.?)\))?(?!\s+(?:tech|assist|intern|student|resident))`;
const PROFESSION = String.raw`${KIND}(?:nurse(?:\s+practitioner)?|rn|bsn|np|aprn|physician(?:\s+(?:assistant|associate))?|pa(?:-c)?|md|do|(?:medical\s+)?doctor|dentist|surgeon|midwife|veterinarian|dietiti?an|nutritionist|social\s+worker|(?:\w+\s+)?therapist|physiotherapist|paramedic|psychologist|scientist|clinician|practitioner|professional|provider|hcp|ph\.?\s?d|(?:(?:bachelor|master)(?:['’]?s)?|doctoral|graduate|advanced|medical|nursing|scientific|related)\s+(?:degree|qualification)(?:\s+(?:in|of)\s+(?:\w+\s+){0,2}\w+)?)(?![\w-])(?:\s*\([^()]{1,30}\))?`;
/** "Nurse, pharmacist or bachelor's degree, advanced degree preferred": what is preferred is not one of the list. */
const NOT_ITS_OWN = String.raw`(?!(?:[\w'’]+\s+){1,2}(?:degree|qualification)\s+(?:is\s+)?(?:strongly\s+|highly\s+)?(?:preferred|desired|required|a\s+plus))`;
const ANY_OF_THEM = String.raw`(?:${PHARMACIST}|${PROFESSION})(?:\s*(?:,\s*(?:and\/or\s+|or\s+|${NOT_ITS_OWN})|\/\s*|\s(?:and\/)?or\s+)(?:an?\s+|any\s+|other\s+|similar\s+)*(?:${PHARMACIST}|${PROFESSION})){0,8}`;
const SUCH_AS = String.raw`(?:such\s+as|like|including|for\s+(?:example|instance),?|e\.?\s?g\.?,?|i\.?\s?e\.?,?|ex(?:\.|:))`;
/** What the list may follow: the start of the line, a word for a qualification, or "background as a". */
const WANTED: RegExp[] = [
  String.raw`^\W*(?:(?:education|background|experience|qualifications?|credentials?|licen[cs]\w*|required|requirements?|preferred|minimum|degree|certifications?|training)[^:;.]{0,40}:\s*)?(?:(?:must|should)\s+be\s+|you\s+are\s+|you['’]re\s+|ideally,?\s+)?(?:either\s+)?(?:an?\s+)?(?<list>${ANY_OF_THEM})`,
  String.raw`\b(?:candidates?|applicants?|person|hire)\s+(?:is|are|will\s+be|would\s+be|should\s+be|must\s+be|may\s+be|can\s+be)\s+(?:either\s+)?(?:an?\s+)?(?<list>${ANY_OF_THEM})`,
  String.raw`\b(?:professional|clinician|practitioner|qualification|credential|background|degree|profession|licen[cs]e|licensure|certification|training|education|discipline)s?(?:\s+in\s+[\w-]+(?:\s+(?:and\s+|or\s+)?[\w-]+){0,3}?)?(?:\s+with\s+(?:[\w-]+\s+){0,2}experience)?(?:\s+(?:is|are))?(?:\s+(?:an?\s+)?(?:strongly\s+|highly\s+)?(?:required|preferred|desired|needed|advantage|plus))?\s*(?:\(\s*(?:${SUCH_AS}\s*)?|,?\s+${SUCH_AS}\s+)(?:an?\s+)?(?<list>${ANY_OF_THEM})`,
  String.raw`\b(?:background|experience|work(?:ed|ing)?|train(?:ed|ing)|qualified|qualification|career|history|practice|certified)\s+(?:[\w-]+\s+){0,3}?as\s+(?:either\s+)?(?:an?\s+)?(?<list>${ANY_OF_THEM})`,
].map((source) => new RegExp(source, 'gi'));
/** The same list after these is about colleagues or customers: "Experience educating professionals (nurse, pharmacist)". "Candidates with a clinical background" is not. */
const ABOUT_OTHERS = /(?<!\b(?:candidates?|applicants?|individuals?|someone|those|people)\s)\b(?:with|to|between|among|by|from|educat\w*|train|trains|engag\w*|support\w*|assist\w*|s[eo]ll\w*|call(?:s|ing)?\s+on|interact\w*|communicat\w*|collaborat\w*|partner\w*|relationships?|manag\w*|supervis\w*|lead\w*|mentor\w*|precept\w*|consult\w*|advis\w*|coach\w*|recruit\w*)\s+(?:[\w,/&'’-]+\s+){0,8}$/i;
const LIST_ENDS = /^\s*(?:$|[.,;:)(]|[-–—]|(?:with|who|by\s+(?:training|background|profession)|background|experience|credentials?|degrees?|licen[cs]\w*|required|preferred|desired|strongly|highly|is|are|and|having|in|or|equivalent|etc)\b)/i;
const LIKED = String.raw`(?:preferred|preferable|preferably|desired|desirable|advantage(?:ous)?|plus|bonus|asset|valued|beneficial|ideal)\b`;
const LIKED_AFTER = new RegExp(String.raw`^(?:[\s,)(–—-]*(?:(?:is|are)\s+)?(?:an?\s+)?(?:strongly\s+|highly\s+|big\s+|definite\s+)?|[^,;.]*\b)${LIKED}`, 'i');
const LIKED_BEFORE = /\bprefer\w*|\bideally\b|\bdesir(?:ed|able)\b|\bplus\b|\badvantage\b/i;

/** The employer names a pharmacist as one of the people it would take, without a license or a PharmD in the sentence. */
export function readBackground(segments: Segment[]): (Finding<'Accepted' | 'Preferred'> & { alone: boolean })[] {
  const findings: (Finding<'Accepted' | 'Preferred'> & { alone: boolean })[] = [];
  for (const segment of segments) {
    if (segment.section === 'boilerplate' || !/\bpharmacist\b/i.test(segment.text)) continue;
    for (const clause of clausesOf(segment.text)) {
      // "Must be" and "the ideal candidate is" say who is wanted under any heading. The rest has to stand among the qualifications.
      const anywhere = /^\W*must\s+be\b|\b(?:candidates?|applicants?)\s+(?:is|are|(?:will|would|should|must|may|can)\s+be)\b/i.test(clause);
      if (!inQualifications(segment) && !anywhere) continue;
      for (const pattern of WANTED) {
        for (const match of clause.matchAll(pattern)) {
          const list = match.groups!.list!;
          const start = match.index + match[0].length - list.length;
          const [before, after] = [clause.slice(0, start), clause.slice(start + list.length)];
          if (!/\bpharmacist(?![\w-])/i.test(list) || !LIST_ENDS.test(after) || PEOPLE_AFTER.test(after) || ABOUT_OTHERS.test(clause.slice(0, match.index))) continue;
          const liked = segment.section === 'preferred' || LIKED_AFTER.test(after) || LIKED_BEFORE.test(before);
          const alone = new RegExp(`^${PHARMACIST}$`, 'i').test(list.trim());
          // A pharmacist and nobody else is a pharmacist job, which readRole and readLicense decide. "Pharmacist background preferred" is not.
          if ((alone && !liked) || (!liked && /\bnot\s+(?:required|necessary|mandatory|needed)\b/i.test(after))) continue;
          findings.push({
            status: liked ? 'Preferred' : 'Accepted', segment, sure: true, explicit: true, alone,
            reason: alone ? 'The employer prefers a pharmacist' : liked ? 'The employer prefers one of several backgrounds, and pharmacist is one of them' : 'The employer accepts a pharmacist as one of several backgrounds',
          });
        }
      }
    }
  }
  return findings;
}

/** "Bachelor's degree in business, healthcare, pharmacy, finance or a related field" lists majors. It says nothing about pharmacists. */
function oneMajorOfMany(text: string, match: RegExpExecArray): boolean {
  if (!/\b(?:bachelor|undergraduate|four[- ]year|4[- ]year|college|b\.?\s?[sa]\b)/i.test(match[0])) return false;
  if (/\b(?:master|graduate\s+degree|doctor|advanced|ph\.?\s?d|post-?graduate)/i.test(text)) return false;
  const list = text.slice(match.index, match.index + match[0].length + 160).split(/[.;]\s/)[0]!;
  return (list.match(/,|\bor\b/gi) ?? []).length >= 3;
}

/** A pharmacy degree named without "PharmD", such as "degree in nursing, pharmacy or public health". */
export function readPharmacyDegree(segments: Segment[]): Finding<'Accepted' | 'Preferred'>[] {
  const findings: Finding<'Accepted' | 'Preferred'>[] = [];
  for (const segment of segments) {
    if (!inQualifications(segment) || mentionsPharmD(segment.text)) continue;
    const doctoral = DOCTORAL_PHARMACY.exec(withoutAbbreviations(segment.text));
    if (doctoral && !/technician/i.test(segment.text)) {
      const end = doctoral.index + doctoral[0].length;
      const { cue } = strengthOf(segment.text, { start: doctoral.index, end }, segment);
      // Next to medicine or nursing it is the practitioner's doctorate. Next to chemistry, or as "e.g. PhD", it may be a research degree.
      const practice = /\b(?:medicine|medical|nursing|clinical|health\s?care|practitioner)\b/i.test(`${doctoral[1]} ${segment.text.slice(end, end + 40)}`);
      findings.push({
        status: cue === 'preferred' ? 'Preferred' : 'Accepted',
        segment,
        sure: practice && !/\bph\.?\s?d\b/i.test(doctoral[1]!),
        explicit: false,
        reason: 'A doctoral degree in pharmacy is named, but not the PharmD itself',
      });
      continue;
    }
    const match = new RegExp(PHARMACY_DEGREE, 'i').exec(segment.text);
    if (!match || /technician/i.test(segment.text)) continue;
    // "Bachelor's degree or pharmacy experience" names a field of work, not a degree.
    if (/\bpharmacy\s+(?:benefits?|claims?|experience|operations|management|technician|industry|systems?|network|practice\s+experience|services?|setting|environment|data|business)\b/i.test(segment.text.slice(match.index + match[0].length - 8))) continue;
    if (oneMajorOfMany(segment.text, match)) continue;
    const { cue } = strengthOf(segment.text, { start: match.index, end: match.index + match[0].length }, segment);
    findings.push({
      status: cue === 'preferred' ? 'Preferred' : 'Accepted',
      segment,
      sure: false,
      explicit: false,
      reason: 'A pharmacy degree is named, but not the PharmD itself',
    });
  }
  return findings;
}

const STRENGTH = /\b(?:required|requires?|must|preferred|preferably|desired|plus|accepted|considered|active|current|obtain)\b/i;

/** The part of a sentence that shows the qualification. */
export function clipQualification(text: string): Clip {
  const names = [...[PHARMD, LICENSE, PHARMACY_DEGREE].map((source) => new RegExp(source, 'i')), DOCTORAL_PHARMACY].filter((pattern) => pattern.test(text));
  return clip(text, ...(names.length > 0 ? names : [/\bpharmacists?\b/i]), STRENGTH);
}
