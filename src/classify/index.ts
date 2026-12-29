import { textToBlocks } from '../html.ts';
import type { AiReader, AiReading } from './ai.ts';
import { readDeadline, readEmployment, readExperience, readHours, readPay, readTravel, type Deadline, type EmploymentType, type Hours, type Pay, type Travel } from './facts.ts';
import {
  clipQualification, isHelperTitle, isStudentTitle, isTechnicianTitle, laterLicense, readBackground, readDegree, readLicense, readPharmacyDegree, readRole, titleSaysPharmacist,
  type DegreeStatus, type LicenseFinding, type LicenseScope, type LicenseStatus, type LicenseTiming,
} from './qualify.ts';
import { clipOffice, clipRemote, clipResidency, readCountry, readRemote, type Country, type Excerpt, type RemoteReading } from './remote.ts';
import type { Clip } from './excerpt.ts';
import type { SemanticMatcher } from './semantic.ts';
import { aimedAtMachines, toSegments, type Segment } from './text.ts';
import { STATES, statesInLabel } from './places.ts';

/**
 * Raise this when the rules change. Stored descriptions are then read again without contacting employers. Raise it too
 * when pages are read in a new way: every site is then visited again, and jobs it could not open before are opened.
 */
export const RULES_VERSION = 'rules-16';

export type View = 'pharmacist' | 'hidden' | 'eligible';
export type Decision = 'publish' | 'review' | 'exclude';

export interface Evidence extends Excerpt {
  proves: string;
}

export interface Classification {
  version: string;
  decision: Decision;
  /** Why it was left out or needs a person to look. */
  reasons: string[];
  views: View[];
  titleSaysPharmacist: boolean;
  /** `unclear` is set when a PharmD is mentioned, but not whether it is needed. */
  degree: { status: DegreeStatus; alsoPreferred: boolean; unclear?: boolean };
  license: {
    status: LicenseStatus; scope: LicenseScope; states: string[]; timing: LicenseTiming;
    /** One license is needed at hire and another one later. */
    anotherLater: boolean;
    /** Besides the listed states, the state you live in. */
    alsoResidence?: boolean;
    unclear?: boolean;
  };
  remote: Pick<RemoteReading, 'status' | 'scope' | 'scopeBasis' | 'states' | 'excludedStates' | 'residency' | 'officeIfNearby' | 'onsiteAtTimes'>;
  country: Country;
  employment: EmploymentType[];
  pay: Pay | null;
  travel: Travel | null;
  hours: Hours[];
  experience: string[];
  deadline: Deadline | null;
  why: string;
  evidence: { qualification: Evidence[]; remote: Excerpt[] };
  decidedBy: string;
}

export interface PostingText {
  employer: string;
  title: string;
  locations: string[];
  countries: string[];
  workTypeLabel: string | null;
  employmentLabel: string | null;
  /** Plain text produced by blocksToText. */
  description: string;
}

export interface ClassifyOptions {
  semantic?: SemanticMatcher | null;
  ai?: AiReader | null;
  weakRemoteLabels?: string[];
}

const DEGREE_ORDER: DegreeStatus[] = ['Unspecified', 'Preferred', 'Accepted', 'Required'];
const LICENSE_ORDER: LicenseStatus[] = ['Not stated', 'Not required', 'Preferred', 'Accepted', 'Required'];

/** Hyphens that do not break and invisible marks inside words. "Field‑based" must be judged like "field-based". */
const plain = (text: string): string => text.replace(/[\u2010\u2011]/g, '-').replace(/[\u00ad\u200b-\u200d\u2060\ufeff]/g, '');

export async function classify(given: PostingText, options: ClassifyOptions = {}): Promise<Classification> {
  const posting: PostingText = { ...given, title: plain(given.title), locations: given.locations.map(plain), workTypeLabel: given.workTypeLabel && plain(given.workTypeLabel), description: plain(given.description) };
  const everything = toSegments(textToBlocks(posting.description));
  const segments = everything.filter((segment) => !aimedAtMachines(segment.text));
  const planted = everything.length > segments.length;
  const role = readRole(posting.title, segments);
  const degrees = readDegree(segments);
  const licenses = readLicense(segments, titleSaysPharmacist(posting.title));
  const pharmacyDegrees = readPharmacyDegree(segments);
  const backgrounds = readBackground(segments);
  const remote = readRemote(posting.title, posting.locations, posting.workTypeLabel, segments, { weakRemoteLabels: options.weakRemoteLabels });
  const travel = readTravel(segments);

  const sureDegrees = [...degrees, ...pharmacyDegrees].filter((finding) => finding.sure && finding.status !== 'Not required' && finding.status !== 'Unspecified');
  const required = sureDegrees.filter((finding) => finding.status === 'Required');
  const accepted = sureDegrees.filter((finding) => finding.status === 'Accepted');
  const preferred = sureDegrees.filter((finding) => finding.status === 'Preferred');
  let degreeStatus: DegreeStatus = 'Unspecified';
  if (required.length > 0 && (accepted.length === 0 || required.some((finding) => finding.explicit))) degreeStatus = 'Required';
  else if (accepted.length + required.length > 0) degreeStatus = 'Accepted';
  else if (preferred.length > 0) degreeStatus = 'Preferred';

  const license = mergeLicense(licenses.filter((finding) => finding.sure));
  // "Clinical Pharmacist (TX License Required)" names the state only in the title.
  const titled = titleSaysPharmacist(posting.title) && /\blicen[sc](?:e|ure)\s+(?:is\s+)?required\b/i.test(posting.title) && license.states.length === 0 ? statesInLabel(posting.title) : [];
  if (titled.length > 0) Object.assign(license, { status: 'Required', scope: 'listed states', states: titled });
  if (license.status === 'Not stated' && licenses.some((finding) => !finding.sure)) license.unclear = true;
  const second = license.status === 'Required' && license.timing === 'at hire' ? laterLicense(segments) : null;
  if (second) license.anotherLater = true;
  // "Remote in Arizona or New Mexico" and "Tennessee pharmacist license required" are in the U.S., even when the label only says "Remote".
  const stated = readCountry(posting.countries, posting.locations, segments);
  const country = stated === 'unclear' && remote.states.length + license.states.length > 0 ? 'us' : stated;
  const state: Draft = {
    posting, segments, remote, country, travel,
    titleHas: titleSaysPharmacist(posting.title),
    degreeStatus,
    alsoPreferred: preferred.length > 0 && degreeStatus !== 'Preferred' && degreeStatus !== 'Unspecified',
    degreeUnclear: degrees.some((finding) => !finding.sure && finding.status !== 'Not required'),
    license,
    seeksPharmacist: role.seeksPharmacist,
    background: (backgrounds.find((finding) => finding.status === 'Accepted') ?? backgrounds[0])?.reason ?? null,
    roleSegment: role.segment,
    roleReason: role.reason,
    doubts: [],
    evidence: [],
    planted,
    decidedBy: 'rules',
  };

  for (const finding of sureDegrees) {
    const status = finding.status === 'Required' && degreeStatus !== 'Required' ? degreeStatus : finding.status;
    state.evidence.push({ text: finding.segment.text, from: 'description', proves: `PharmD ${String(status).toLowerCase()}` });
  }
  for (const finding of licenses.filter((item) => item.sure && item.status !== 'Not stated')) {
    const later = license.timing === 'at hire' && finding.timing === 'after hire' && finding.status === 'Required';
    if (later) license.anotherLater = true;
    state.evidence.push({ text: finding.segment.text, from: 'description', proves: later ? 'Another license needed after hire' : `Pharmacist license ${finding.status.toLowerCase()}` });
  }
  if (titled.length > 0) state.evidence.push({ text: posting.title, from: 'title', proves: 'Pharmacist license required' });
  if (second) state.evidence.push({ text: second.text, from: 'description', proves: 'Another license needed after hire' });
  if (role.seeksPharmacist === 'yes') {
    state.evidence.push(role.segment ? { text: role.segment.text, from: 'description', proves: role.reason } : { text: posting.title, from: 'title', proves: 'Pharmacist job title' });
  }

  if (viewsOf({ ...state, background: null }).length === 0) {
    for (const finding of backgrounds) state.evidence.push({ text: finding.segment.text, from: 'description', proves: `Pharmacist ${finding.status.toLowerCase()}` });
  }

  if (viewsOf(state).length === 0) {
    const doubtful = [...degrees, ...licenses].filter((finding) => !finding.sure);
    for (const finding of [...doubtful, ...pharmacyDegrees]) {
      state.doubts.push(finding.reason);
      state.evidence.push({ text: finding.segment.text, from: 'description', proves: 'Unclear wording' });
    }
    if (role.seeksPharmacist === 'unsure') {
      state.doubts.push(role.reason);
      if (role.segment) state.evidence.push({ text: role.segment.text, from: 'description', proves: 'Unclear wording' });
    }
    if (state.doubts.length === 0 && options.semantic && remote.status !== 'not remote' && country !== 'foreign') {
      for (const hit of await options.semantic.find(segments)) {
        state.doubts.push('The wording is close in meaning to a pharmacist qualification');
        state.evidence.push({ text: hit.segment.text, from: 'description', proves: 'Similar meaning' });
      }
    }
  }

  let result = settle(state);
  if (result.decision === 'review' && options.ai) {
    const reading = await options.ai
      .read({ employer: posting.employer, title: posting.title, locations: posting.locations, workType: posting.workTypeLabel, segments })
      .catch((error: Error) => {
        console.warn(`AI review skipped for "${posting.title}": ${error.message}`);
        return null;
      });
    if (reading) result = settle(applyAi(state, reading));
  }
  return result;
}

interface Draft {
  posting: PostingText;
  segments: Segment[];
  remote: RemoteReading;
  country: Country;
  travel: Travel | null;
  titleHas: boolean;
  degreeStatus: DegreeStatus;
  alsoPreferred: boolean;
  degreeUnclear: boolean;
  license: Classification['license'];
  seeksPharmacist: 'yes' | 'no' | 'unsure';
  /** What the employer says when it names a pharmacist as one of the people it would take. */
  background: string | null;
  roleSegment: Segment | null;
  roleReason: string;
  doubts: string[];
  evidence: Evidence[];
  /** The posting has text aimed at automated readers, so a person should look before it is shown. */
  planted: boolean;
  decidedBy: string;
}

function mergeLicense(findings: LicenseFinding[]): Classification['license'] {
  const top = [...findings].sort((a, b) => LICENSE_ORDER.indexOf(b.status) - LICENSE_ORDER.indexOf(a.status))[0];
  if (!top) return { status: 'Not stated', scope: 'not stated', states: [], timing: 'not stated', anotherLater: false };
  const same = findings.filter((finding) => finding.status === top.status);
  // A list of states says more than "the state you live in". An employer can ask for both.
  const scoped = same.find((finding) => finding.scope === 'listed states') ?? same.find((finding) => finding.scope !== 'not stated') ?? top;
  const alsoResidence = scoped.scope === 'listed states' && same.some((finding) => finding.scope === 'state of residence');
  const atHire = same.some((finding) => finding.timing === 'at hire');
  return {
    status: top.status,
    scope: scoped.scope,
    states: [...new Set(same.flatMap((finding) => finding.states))].sort(),
    timing: atHire ? 'at hire' : same.find((finding) => finding.timing !== 'not stated')?.timing ?? 'not stated',
    anotherLater: atHire && same.some((finding) => finding.timing === 'after hire'),
    ...(alsoResidence ? { alsoResidence } : {}),
  };
}

function viewsOf(state: Draft): View[] {
  const views: View[] = [];
  if (state.degreeStatus === 'Required' && !state.titleHas) views.push('hidden');
  if (state.degreeStatus === 'Accepted' || state.degreeStatus === 'Preferred' || state.license.status === 'Accepted' || state.license.status === 'Preferred') views.push('eligible');
  if (state.seeksPharmacist === 'yes' || state.license.status === 'Required') views.push('pharmacist');
  // It counts only when nothing stronger is stated.
  if (views.length === 0 && state.background) views.push('eligible');
  return views;
}

function settle(state: Draft): Classification {
  const { posting, remote, country, travel } = state;
  const views = viewsOf(state);
  const reasons: string[] = [];
  let decision = 'publish' as Decision;
  const exclude = (reason: string) => {
    decision = 'exclude';
    reasons.push(reason);
  };

  if (isTechnicianTitle(posting.title)) exclude('Technician role');
  else if (isHelperTitle(posting.title)) exclude('Pharmacy support role');
  else if (isStudentTitle(posting.title)) exclude('Student or intern role');
  else if (views.length === 0 && state.doubts.length === 0) exclude('No pharmacist, license or PharmD qualification stated');
  else if (country === 'foreign') exclude('Outside the U.S.');
  else if (remote.status === 'not remote') exclude(remote.reason);
  else {
    if (views.length === 0) reasons.push(...new Set(state.doubts));
    if (remote.status === 'unsure') reasons.push(remote.reason);
    if (country === 'unclear') reasons.push('The posting does not say the job is in the U.S.');
    // Heavy travel is a flag when the employer writes that the job is remote. With only a label to go on, or almost
    // constant travel, a person should look.
    if (travel?.maxPercent && travel.maxPercent >= (remote.statedInText ? 80 : 50)) reasons.push(`Travel of up to ${travel.maxPercent}% may mean a field-based role`);
    if (state.planted) reasons.push('The posting contains text aimed at automated readers');
    if (reasons.length > 0) decision = 'review';
  }

  const source = `${posting.title}\n${posting.locations.join('\n')}\n${posting.workTypeLabel ?? ''}\n${posting.description}`;
  // Every excerpt is short and copied word for word. Anything that is not in the posting is dropped.
  const exact = <T extends Excerpt>(items: T[], shorten: (text: string) => Clip): T[] => {
    const seen = new Set<string>();
    return items
      .map((item) => (item.from === 'description' ? { ...item, ...shorten(item.text) } : item))
      .filter((item) => {
        if (seen.has(item.text) || !source.includes(item.text)) return false;
        seen.add(item.text);
        return true;
      });
  };

  return {
    version: RULES_VERSION,
    decision,
    reasons,
    views: decision === 'exclude' ? [] : views,
    titleSaysPharmacist: state.titleHas,
    degree: { status: state.degreeStatus, alsoPreferred: state.alsoPreferred, ...(state.degreeStatus === 'Unspecified' && state.degreeUnclear ? { unclear: true } : {}) },
    license: state.license,
    remote: {
      status: remote.status, scope: remote.scope, scopeBasis: remote.scopeBasis, states: remote.states, excludedStates: remote.excludedStates,
      residency: remote.residency && clipResidency(remote.residency).text, officeIfNearby: remote.officeIfNearby && clipOffice(remote.officeIfNearby).text,
      onsiteAtTimes: remote.onsiteAtTimes && clipOffice(remote.onsiteAtTimes).text,
    },
    country,
    employment: readEmployment(posting.employmentLabel, posting.title, state.segments),
    pay: readPay(state.segments),
    travel,
    hours: readHours(state.segments),
    experience: readExperience(state.segments),
    deadline: readDeadline(state.segments),
    why: explain(state),
    evidence: { qualification: onePerPoint(exact(state.evidence, clipQualification)), remote: exact(remote.evidence, clipRemote).slice(0, 3) },
    decidedBy: state.decidedBy,
  };
}

/** One excerpt for each thing it proves. Unclear wording keeps every excerpt, because a person has to weigh them. */
const onePerPoint = (items: Evidence[]): Evidence[] =>
  items.filter((item, index) => /^Unclear|^Similar/.test(item.proves) || items.findIndex((other) => other.proves === item.proves) === index).slice(0, 5);

function applyAi(state: Draft, reading: AiReading): Draft {
  const next: Draft = { ...state, doubts: [], evidence: state.evidence.filter((item) => item.proves !== 'Unclear wording' && item.proves !== 'Similar meaning'), decidedBy: `ai:${reading.model}` };
  if (viewsOf(state).length === 0) {
    const degree = { required: 'Required', accepted: 'Accepted', preferred: 'Preferred' }[reading.degree as string] as DegreeStatus | undefined;
    const license = { required: 'Required', accepted: 'Accepted', preferred: 'Preferred' }[reading.license as string] as LicenseStatus | undefined;
    if (degree && DEGREE_ORDER.indexOf(degree) > 0) next.degreeStatus = degree;
    if (license) next.license = { ...next.license, status: license };
    next.seeksPharmacist = reading.seeksPharmacist === 'yes' ? 'yes' : 'no';
    for (const segment of reading.qualification) next.evidence.push({ text: segment.text, from: 'description', proves: degree ? `PharmD ${degree.toLowerCase()}` : license ? `Pharmacist license ${license.toLowerCase()}` : 'Pharmacist role' });
    if ([reading.degree, reading.license, reading.seeksPharmacist].includes('unclear')) next.doubts.push('AI could not settle the wording either');
  }
  if (state.remote.status === 'unsure' && reading.remote !== 'unclear') {
    const excerpts = reading.remoteEvidence.map((segment): Excerpt => ({ text: segment.text, from: 'description' }));
    next.remote = {
      ...state.remote,
      status: reading.remote === 'fully_remote' && (excerpts.length > 0 || state.remote.evidence.length > 0) ? 'remote' : reading.remote === 'fully_remote' ? 'unsure' : 'not remote',
      evidence: excerpts.length > 0 ? excerpts : state.remote.evidence,
      reason: reading.remote === 'field_based' ? 'The posting describes a field-based or territory role' : reading.remote === 'hybrid_or_onsite' ? 'The posting describes office or on-site work' : state.remote.reason,
    };
  }
  return next;
}

const listStates = (codes: string[]): string => codes.map((code) => STATES[code] ?? code).join(', ');

function explain(state: Draft): string {
  const parts: string[] = [];
  if (state.degreeStatus === 'Required') parts.push('The employer requires a PharmD.');
  if (state.degreeStatus === 'Accepted') parts.push(state.alsoPreferred ? 'The employer accepts a PharmD as one of several qualifications and also prefers it.' : 'The employer accepts a PharmD as one of several qualifications.');
  if (state.degreeStatus === 'Preferred') parts.push('The employer prefers a PharmD.');
  const where = state.license.scope === 'listed states' && state.license.states.length > 0 ? ` (${listStates(state.license.states)})` : '';
  if (state.license.status === 'Required') parts.push(`It requires a pharmacist license${where}${state.license.timing === 'after hire' ? ', which can come after you start' : ''}.`);
  if (state.license.status === 'Accepted') parts.push(`A pharmacist license${where} is one of several it accepts.`);
  if (state.license.status === 'Preferred') parts.push(`It prefers a pharmacist license${where}.`);
  if (state.seeksPharmacist === 'yes' && state.license.status !== 'Required') parts.push(`${state.roleReason}.`);
  if (parts.length === 0 && state.background) parts.push(`${state.background}.`);
  if (parts.length > 0 && !state.titleHas) parts.push('The title leaves out "pharmacist", so a title search would miss it.');
  return parts.join(' ');
}
