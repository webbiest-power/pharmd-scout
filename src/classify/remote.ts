import { clip, type Clip } from './excerpt.ts';
import { countryKind, isAmericanCountry, namesTheCountry, partAbout, placeKind, stateOfOffice, statesIn, statesInLabel } from './places.ts';
import type { Segment } from './text.ts';

export type RemoteStatus = 'remote' | 'not remote' | 'unsure';
export type RemoteScope = 'nationwide' | 'listed states' | 'near an office' | 'not stated';

export interface Excerpt {
  text: string;
  /** Where on the employer's posting the words come from. */
  from: 'title' | 'location label' | 'work type field' | 'description';
  /** Set when the excerpt is part of a longer sentence. */
  cutBefore?: boolean;
  cutAfter?: boolean;
}

export interface RemoteReading {
  status: RemoteStatus;
  scope: RemoteScope;
  /** Whether the scope comes from the employer's sentences or only from a label such as "Work At Home-Texas". */
  scopeBasis: 'text' | 'label' | null;
  /** States where the employer says you must live, or the states of the offices you must live near. */
  states: string[];
  excludedStates: string[];
  /** The employer's own words on where you must live. */
  residency: string | null;
  /** Office days that apply only to people who live near an office. */
  officeIfNearby: string | null;
  /** On-site training or meetings now and then in a job that is otherwise remote. */
  onsiteAtTimes: string | null;
  /** True when a sentence in the description says the job is remote, not only a label or the title. */
  statedInText: boolean;
  evidence: Excerpt[];
  reason: string;
}

const REMOTE_WORD = /\b(?:remote(?:ly)?|work(?:ing)?[- ](?:at|from)[- ]home|wfh|telecommut\w*|telework\w*|virtual|home[- ](?:based|worker))\b/i;
/** Words that make a sentence say this job is remote, rather than mentioning remote tools, patients or teams. */
const REMOTE_JOB = [
  /\b(?:100\s?%|fully|completely|entirely|permanently|full[- ]time)\s+(?:remote|virtual|work[- ](?:from|at)[- ]home|telecommut\w+)\b/i,
  /\b(?:role|position|job|opportunity|opening|this)\s+(?:is|will be|can be|may be|offers|allows)\s+(?:an?\s+)?(?:\w+\s+){0,3}(?:remote|work[- ](?:from|at)[- ]home|virtual|home[- ]based|telecommut\w+)\b/i,
  /\bremote\s+(?:role|position|job|opportunity|opening|work\s+(?:arrangement|location)|eligible|based|within|in|from|across|anywhere|nationwide|u\.?s)\b/i,
  /\b(?:work|working)\s+(?:remotely|from\s+home|at\s+home|virtually)\b/i,
  /\bwork\s+location(?:\s+assignment)?\s*:\s*(?:fully\s+)?(?:remote|home)\b/i,
  /\bwork\s+location\s+is\s+(?:the\s+|an?\s+|your\s+)?(?:remote|home|virtual)\b/i,
  /\b(?:location|workplace(?:\s+type)?|work\s+(?:type|style|arrangement|model|setting))\s*:\s*(?:[\w,. ]{0,30}\b)?(?:remote|work\s+(?:from|at)\s+home|virtual)\b/i,
  /^#?\s*(?:fully\s+)?remote\b/i,
  /\b(?:flexibility|ability|option|opportunity)\s+to\s+(?:telecommute|telework|work\s+(?:remotely|from\s+home|at\s+home))\b/i,
  /\btelecommut(?:e|ing)\b\W{0,3}(?:from|anywhere|within)\b/i,
  /\bbased\s+remotely\b/i,
  /\b(?:can|may|able\s+to)\s+be\s+(?:supported|performed|done|worked|filled|staffed)\s+(?:fully\s+)?remotely\b/i,
  /#\s?LI[-_ ]?remote\b/i,
];
/** "Previous experience working remotely" is about the applicant's past, not about this job. */
const PAST_EXPERIENCE = /\bexperience\b[^.;,]{0,30}\b(?:work(?:ing)?|in|with|managing|leading)\b[^.;,]{0,40}\b(?:remote(?:ly)?|virtual(?:ly)?|(?:from|at)\s+home)\b/gi;
const ONLY_A_TAG = /^\W*#\s?LI[-_ ]?remote\W*$/i;
const ONLY_A_FLAG = /^remote(?:: yes| \(TELECOMMUTE\))$/i;
/** Employers add tags such as #LI-Hybrid, often at the very end of a posting. */
const HYBRID_TAG = /#\s?LI[-_ ]?hybrid\b/i;
const ONSITE_TAG = /#\s?LI[-_ ]?on-?site\b/i;
const ABOUT_THE_JOB = /\b(?:role|position|job|opportunity|opening|this)\b/i;
/** Remote is mentioned but is about something else, or is limited. */
const NOT_THIS_JOB = /\b(?:remote\s+(?:patients?|monitoring|sites?|teams?|employees|workers|access|support\s+tools?|control|sensing|locations|areas|visits?|audits?|meetings?)|occasional(?:ly)?\s+(?:remote|work)|virtual\s+(?:meetings?|visits?|care|health|reality|assistants?|events?|private|interviews?|platforms?|congress\w*|training)|not\s+(?:a\s+)?(?:remote|eligible)|no\s+remote|if\s+you\s+will\s+be\s+working\s+at\s+home|occasionally\s+or\s+permanently|managing\s+remote|manage\s+remote)\b/i;

/** "Remote is not an option for this position." */
const RULES_OUT_REMOTE =
  /\bremote(?:\s+(?:work(?:ing)?|employment|status|arrangements?|options?|candidates?|applicants?))?\s+(?:is|are|will)\s*(?:not|never|n['’]t)\b|\b(?:is|are)\s*(?:not|n['’]t)\s+(?:an?\s+)?(?:(?:fully|100\s?%)\s+)?(?:remote|work[- ]from[- ]home)\b(?!\s+(?:patient|monitoring))|\bno\s+remote\s+(?:work|options?|candidates?|applicants?)\b|\bnot\s+(?:be\s+)?(?:available|eligible|open)\s+(?:for|to|as)\s+(?:an?\s+)?(?:fully\s+)?remote\b|\bremote\s*:\s*no\b|\bnot\s+(?:be\s+(?:done|performed|worked)\s+)?(?:from|at)\s+(?:your\s+|the\s+)?home\b/i;
/** "Remote work is not available in California" leaves out one state, not remote work. */
const rulesOutRemote = (text: string): boolean => RULES_OUT_REMOTE.test(text) && statesIn(text).length === 0;

/** "Employees working remotely must follow our telecommuter policy" is a house rule. It does not say that this job is remote. */
const POLICY_LINE = /\b(?:employees?|associates?|colleagues?|team\s+members?|staff|those|individuals?|workers?)\s+(?:(?:who|that)\s+(?:are\s+)?)?(?:approved\s+to\s+)?work(?:ing)?\s+(?:remotely|virtually|(?:from|at)\s+home)\b[^.]{0,90}\b(?:polic(?:y|ies)|agreement|guidelines?|requirements?|comply|adhere|follow)\b/i;
/** "You may work from home occasionally." One insurer's line about internet speed says "if you will be working at home occasionally or permanently". */
const NOW_AND_THEN = /\b(?:work(?:ing)?\s+(?:from|at)\s+home|work(?:ing)?\s+remotely|telecommut(?:e|ing)|telework(?:ing)?)\s+(?:only\s+)?(?:occasionally|sometimes|periodically|on\s+occasion|from\s+time\s+to\s+time|when\s+(?:necessary|approved))\b(?!\s+(?:travel|visit|attend|come|report|meet|or\s+permanently))|\b(?:occasional|some|limited|partial)\s+(?:remote\s+work|work[- ](?:from|at)[- ]home|telework\w*|telecommuting)\b(?!\s+experience)/i;
/** "Remote for the first six months" and "temporarily remote" end. */
const ONLY_FOR_NOW = /\btemporarily\s+(?:remote|virtual|work(?:ing)?\s+(?:remotely|from\s+home))\b|\b(?:remote(?:ly)?|virtual|from\s+home)\s+(?:only\s+)?(?:until\b|for\s+the\s+first\b|during\s+(?:the\s+)?(?:pandemic|covid|first|initial)\b)|\binitially\s+(?:remote|virtual)\b|\bremote\s+to\s+start\b/i;
/** "Remote work may be considered" promises nothing. */
const ONLY_MAYBE = /\bremote\s+(?:(?:work(?:ing)?|options?|arrangements?|status|employment)\s+)?(?:may|might|could)\s+be\s+(?:considered|possible|available|an\s+option|approved)\b|\bremote\b[^.;]{0,30}\b(?:negotiable|at\s+(?:the\s+)?(?:manager|supervisor|leader|company)(?:['’]s)?\s+discretion|(?:subject\s+to|upon)\s+(?:\w+\s+){0,2}approval|case[- ]by[- ]case)\b/i;

const HYBRID = /\bhybrid\s+(?:role|position|job|schedule|work|working|model|arrangement|environment|remote|office|basis|setting|opportunity|in|onsite|on-site|eligible)\b|\b(?:role|position|job|schedule|location|assignment|workplace(?:\s+type)?|arrangement|work\s+(?:type|style|model|setting))\b[^.;]{0,30}?\bhybrid\b|^\s*#?\s*hybrid\b/i;
const NUMBER = String.raw`(?:\d|one|two|three|four|five|1|2|3|4|5)`;
const OFFICE_DAYS = new RegExp(
  String.raw`\b${NUMBER}(?:\s*(?:\+|or\s+more|-\s*\d|to\s+${NUMBER}))?\s*(?:\(\d\)\s*)?(?:days?|times|x)\s*(?:a|per|each|\/|every)?\s*(?:week|wk|month)?(?:ly)?\s*(?:in|at|on|from)?[- ]?(?:the\s+|our\s+|an?\s+)?(?:\w+\s+){0,2}(?:office|on-?site|site|in[- ]person|campus|headquarters|hq)\b|\b(?:in[- ]office|on-?site|in[- ]person)\s+(?:\w+\s+){0,3}${NUMBER}\s*(?:\(\d\)\s*)?days?\b`,
  'i',
);
/** "In the office a minimum of four days per week." */
const DAYS_IN_OFFICE = new RegExp(String.raw`\b(?:in|at|from|to)\s+(?:the|our|an?|your)\s+(?:\w+\s+){0,2}office\s+(?:\w+\s+){0,4}${NUMBER}\s*(?:\(\d\)\s*)?(?:\+|or\s+more|-\s*\d|to\s+${NUMBER})?\s*days?\b`, 'i');
const OFFICE_VISITS = new RegExp(
  String.raw`\b(?:an?|${NUMBER}|monthly|weekly|bi-?weekly)\s+(?:\w+\s+){0,2}(?:office|on-?site|in[- ]person|in[- ]office)\s+(?:visits?|days?|meetings?|attendance)\s*(?:per|a|each|every|\/)\s*(?:week|month)\b|\b(?:weekly|monthly|bi-?weekly)\s+(?:office|on-?site|in[- ](?:person|office))\s+(?:visits?|days?|meetings?)\b`,
  'i',
);
const OFFICE_SHARE = /\b(?:in[- ]person|on-?site|in[- ]office|in\s+(?:the|our|your|an)\s+(?:\w+\s+){0,3}office)\b[^.;]{0,60}\b[1-9]\d{0,2}\s?%|\b[1-9]\d{0,2}\s?%\s+(?:of\s+(?:the\s+|your\s+)?(?:time|week)\s+)?(?:in[- ]person|on-?site|in[- ]office|in\s+(?:the|our)\s+office)\b/i;
/** "Washington, D.C. area" and "St. Louis office" hold dots that do not end a sentence. */
const flat = (text: string): string => text.replace(/\b([A-Z])\.\s?(?=[A-Z]\.)/g, '$1').replace(/\b(DC|US|USA|St|Ft|Mt)\./g, '$1');
/** "Expected on campus weekly", "work on site at our facility every month". */
const REGULAR_ATTENDANCE = /\b(?:must|required|expected|attend|work|report|be|come|spend)\b[^.;]{0,60}\b(?:on[- ]?(?:site|campus)|(?:in|at|to|from)\s+(?:our\s+|the\s+|an?\s+|your\s+)?(?:\w+\s+){0,2}(?:office|headquarters|hq|campus|facility))\b[^.;]{0,30}\b(?:weekly|monthly|(?:every|each)\s+(?:other\s+)?(?:week|month|day)|daily|(?:once|twice|three\s+times)\s+(?:a|per|each)\s+(?:week|month)|(?:mon|tues|wednes|thurs|fri)days?)\b/i;
const ELSEWHERE = /\bhome\s+office\b|\b(?:clients?|customers?|patients?|(?<!team\s)members?|providers?|vendors?|sponsors?|stores?)\b/i;
/** "Remote work is limited to one day per week", "work from home up to two days". */
const REMOTE_DAYS = new RegExp(String.raw`\b(?:remote(?:ly)?(?:\s+work(?:ing)?)?|work(?:ing)?\s+(?:from|at)\s+home|wfh|telecommut\w+|telework\w*)(?:\s+\w+){0,2}\s+(?:limited\s+to|up\s+to|only|(?:a\s+)?maximum\s+of)\s+${NUMBER}\s*(?:\(\d\)\s*)?days?\b|\b(?:remotely|(?:from|at)\s+home)\s+(?:[1-4]|one|two|three|four)\s*(?:\(\d\)\s*)?days?\s+(?:a|per|each|every|\/)\s*week\b`, 'i');
/** "Required to adhere to company in-office policies." */
const OFFICE_POLICY = /\b(?:adhere|follow|comply|subject)\b[^.;]{0,60}\bin[- ]office\b[^.;]{0,30}\b(?:polic(?:y|ies)|requirements?|expectations?|schedules?)\b/i;
/** A set share of time or number of days in an office, however it is worded. */
const setsOfficeDays = (text: string): boolean =>
  OFFICE_DAYS.test(text) || DAYS_IN_OFFICE.test(text) || REMOTE_DAYS.test(text) || NOW_AND_THEN.test(text) || OFFICE_POLICY.test(text) ||
  (OFFICE_SHARE.test(text) && !/\btravel/i.test(text)) || ((OFFICE_VISITS.test(text) || REGULAR_ATTENDANCE.test(text)) && !ELSEWHERE.test(text));
const ONSITE = /\b(?:this|the)\s+(?:is\s+an?\s+)?(?:role|position|job|opportunity)?\s*(?:is\s+|will\s+be\s+|requires\s+|is\s+an\s+)?(?:fully\s+|100\s?%\s+)?(?:on-?site|in[- ]office|in[- ]person)\b(?!\s+(?:visits?|meetings?|training|interviews?))|\bwork\s+location(?:\s+assignment)?\s*:\s*(?:on[- ]?(?:site|premises?)|office|flexible)\b|\bmust\s+(?:be\s+able\s+to\s+)?(?:commute|report)\s+(?:daily\s+)?(?:to|in(?:to)?)\b|\bnot\s+(?:a\s+)?remote\b|\bno\s+remote\b/i;
/** "Work in an office in a centralized facility." An "office environment" is a line about working conditions. */
const WORK_IN_OFFICE = /\bwork(?:ing|s)?\s+(?:in|from|at|out\s+of)\s+(?:an?|our|the)\s+(?:\w+\s+){0,2}(?:office|facility|call\s+center|service\s+center)\b(?!\s+(?:environment|setting|conditions?))/i;
const OPTIONAL = /\b(?:option|choose|choice|welcome|prefer\w*|if|may|can|could|or|home\s+office|occasional\w*)\b/i;
const ONSITE_LABEL = /\b(?:on[- ]?site|in[- ]office|in[- ]person|on[- ]premises?)\b/i;
/** One drug maker calls its hybrid jobs "Flex Commuter". */
const HYBRID_LABEL = /\bhybrid\b|\bflex(?:ible)?\s+commuter\b/i;
/** A work type such as "Field Worker" or "Field Based". */
const FIELD_LABEL = /\bfield\b/i;
/**
 * "Flexible work models, including remote and hybrid work arrangements, where possible" is a benefit of the company, not
 * a fact about the job. Two others list "hybrid work model with flexibility" and "flexible hybrid working options" that way.
 */
const COMPANY_PERK = /\bflexible\s+work(?:ing)?\s+(?:models?|arrangements?|options?)\b[^.;]*\b(?:where|when|if)\s+possible\b|\bhybrid\s+work\s+model\s+with\s+flexibility\b|\bflexible\s+hybrid\s+working\s+options\b/i;
const NEAR_OFFICE = /\b(?:if|for\s+(?:all\s+)?(?:hires|employees|candidates|those|team\s+members)|(?:hires|employees|candidates|applicants|those)\s+(?:who|that|within|living|residing|located|based|in))\b[^.]{0,140}\b(?:office|on-?site|in[- ]person)\b/i;
/** "People who live near one of our offices are encouraged to work hybrid" and "remote, unless you live near our site, where we work hybrid". */
const NEAR_SITE_HYBRID = /\b(?:if|unless|hires?|employees|candidates?|applicants?|those|people)\b[^.]{0,120}\b(?:near|close\s+to|within|commut\w+)\b[^.]{0,120}\b(?:offices?|sites?|campus|locations?)\b[^.]{0,120}\bhybrid\b/i;
/** "Hybrid model (T, W, TH) for employees residing within 50 miles of the corporate office." */
const HYBRID_IF_NEAR = /\bhybrid\b[^.]{0,80}\bfor\s+(?:employees|candidates|applicants|hires|those|team\s+members|anyone|people)\b[^.]{0,60}\b(?:within|near|miles|commut\w+)\b|\bhybrid\b[^.]{0,40}\bif\s+(?:you\s+)?(?:are\s+)?(?:located|living|live|residing|reside|based)\b[^.]{0,30}\b(?:within|near)\b/i;
/** "You may work remotely if your location is outside the regional limits." */
const REMOTE_IF_FAR = /\b(?:remote(?:ly)?|from\s+home)\b[^.]{0,60}\bif\b[^.]{0,60}\b(?:outside|beyond|more\s+than\s+\d+)\b/i;
/** "Open to remote work locations but require hybrid work if located within 50 miles of an office" says both in one sentence. */
const REMOTE_UNLESS_NEAR = /\bopen\s+to\s+remote\b[^.;]{0,60}\b(?:but|unless|except)\b[^.;]{0,120}\b(?:within|near|commut\w+)\b/i;
/** "Primarily remote" is not fully remote. */
const MOSTLY_REMOTE = /\b(?:role|position|job|opportunity|schedule|work|this)\b[^.;]{0,30}\b(?:is|are|will\s+be)\s+(?:an?\s+)?(?:primarily|mostly|mainly|largely|predominantly|partially|partly)\s+(?:an?\s+)?(?:remote|virtual|work[- ]from[- ]home|home[- ]based)\b/i;
/** Training, meetings or visits on site now and then. */
const ONSITE_AT_TIMES = /\b(?:on-?site|in[- ]person|face-to-face|in\s+(?:the|our)\s+office)\b[^.;]{0,90}\b(?:training|onboarding|orientation|quarterly|annual(?:ly)?|twice\s+(?:a|per)\s+year|meetings?|from\s+time\s+to\s+time|as\s+(?:needed|required|business)|occasional(?:ly)?|periodic(?:ally)?)\b|\b(?:training|onboarding|orientation|quarterly|annual|occasional|periodic)\b[^.;]{0,50}\b(?:on-?site|in[- ]person|face-to-face)\b/i;
/** "Eligible to work from home but must be available to go on-site as needed." */
const ONSITE_ON_CALL = /\bmust\b[^.;]{0,40}\b(?:available|able|willing|prepared)\s+to\s+(?:go|come|report|work|be|travel|commute)\b[^.;]{0,30}\b(?:on-?site|in[- ]person|(?:in|into|to)\s+(?:the|our|an)\s+(?:\w+\s+)?office)\b[^.;]{0,30}\b(?:as|when|if|whenever)\s+(?:needed|required|requested|necessary)\b/i;
const NOT_A_VISIT = /\binterview|\bvirtual(?:ly)?\s+(?:and|or)\s+in[- ]person|\bin[- ]person\s+(?:and|or|\/)\s*(?:virtual|remote)/i;
/** The posting leaves the door open to remote work without promising it. */
const REMOTE_CONSIDERED = /\b(?:remote|virtual|work(?:ing)?[- ]from[- ]home|telecommut\w+)\b[^.;]{0,60}\b(?:will|may|can|could|would)\s+(?:also\s+)?be\s+considered\b|\b(?:will|may|can|would)\s+(?:also\s+)?consider\b[^.;]{0,60}\b(?:remote|virtual|work[- ]from[- ]home)\b/i;
const NEAR_PLACE = /\b(?:within\s+\d+|commut\w+|locations?\s+(?:falls?|is|are)\s+(?:within|inside|outside)|(?:live|living|located|reside|residing|residence|hires|area|metro)\b)/i;

const FIELD_TITLE = /\b(?:field|territory|regional\s+(?:sales|account|business)|district|medical\s+science\s+liaison|msl|outreach|travel(?:ing|ling)?\s+pharmacist|outside\s+sales|area\s+(?:sales|business))\b/i;
const FIELD_TEXT = /\bfield[- ]based\b|\btravel(?:s|ing|ling)?\s+(?:within|throughout|across)\s+(?:the\s+|an?\s+|your\s+)?(?:assigned|designated)\s+(?:\w+\s+)?(?:areas?|regions?|geograph\w+|counties|districts?|markets?)\b|\bregionally\s+aligned\b|\b(?:assigned|designated|defined|specific|geographic(?:al)?|the|this|your)\s+(?:\w+\s+){0,2}territor(?:y|ies)\b|\bterritory\s+(?:includes?|covers?|consists|encompasses|is|will|management)\b|\b(?:must|required\s+to|should)\s+(?:reside|live|be\s+(?:located|based))\s+(?:in|within)\s+(?:the\s+|or\s+near\s+the\s+)?(?:\w+\s+){0,2}territory\b/i;
const NOT_FIELD = /\b(?:field\s+of|in\s+the\s+field|related\s+field|field\s+(?:medical|teams?|force|sales|reimbursement|colleagues|support|staff|personnel|operations|experience)|field-based\s+(?:teams?|colleagues|staff|medical|employees|personnel))\b/i;

const PEOPLE_SUBJECT = /\b(?:remote|work|working|reside|live|located|candidates?|applicants?|position|role|job|hire|hires|telecommut\w*|home)\b/i;
const SERVED_SUBJECT = /\b(?:members|patients|customers|clients|serv(?:e|es|ing)|network|pharmacies|offices|locations\s+nationwide|plans)\b/i;
const NATIONWIDE = /\b(?:any\s?where|everywhere)\s+(?:in|within|across|throughout|inside)\s+(?:the\s+)?(?:continental\s+|contiguous\s+|lower\s+)?(?:u\.?\s?s\.?(?:a\.?)?(?![a-z])|united\s+states|country|nation)|\bnation-?wide\b|\b(?:across|throughout|within)\s+the\s+(?:continental\s+|contiguous\s+)?(?:u\.?\s?s\.?(?:a\.?)?(?![a-z])|united\s+states)|\b(?:all|any|every)\s+(?:of\s+the\s+)?(?:fifty|50)?\s*(?:u\.?s\.?\s+)?states?\b(?!\s+(?:board|licen|law|regul|and\s+federal|or\s+federal|agenc))/i;
/** "Remote candidates based in the U.S. will be considered" welcomes the whole country. "Must live in the U.S." does not say that much. */
const OPEN_TO_US = /\b(?:candidates?|applicants?|employees?|individuals?)\b[^.;]{0,40}\b(?:based|located|residing|living)\s+(?:anywhere\s+)?(?:in|within)\s+(?:the\s+)?(?:continental\s+|contiguous\s+)?(?:u\.?\s?s\.?(?:a\.?)?(?![a-z])|united\s+states)[^;]{0,40}\b(?:considered|eligible|welcomed?|encouraged|accepted|apply)\b|\bopen\s+to\s+(?:\w+\s+)?(?:candidates?|applicants?)\b[^.;]{0,30}\b(?:in|within|across)\s+(?:the\s+)?(?:u\.?\s?s\.?(?:a\.?)?(?![a-z])|united\s+states)/i;
const RESIDE = /\b(?:(?:must|need(?:s|ed)?\s+to|required\s+to|should|candidates?|applicants?|employees?|individuals?|hires?|open\s+(?:only\s+)?to|limited\s+to|restricted\s+to|you)\b[^.;]{0,60}?\b(?:reside|residing|residents?|live|living|located|based|domiciled)\b\s*(?:in|within|near|of|on)?|residency\s+(?:in|within)|(?:eligible|approved|following|listed|select(?:ed)?)\s+states?|remote\s+(?:in|within|from|only\s+in|-|–|,|\())/i;
const WHOLE_COUNTRY = /\b(?:united\s+states|u\.?s\.?a?\.?|nationwide|national)\b/i;
/** "Candidates not within a reasonable commuting distance from the posting location(s) will not be considered." */
const COMMUTE_ONLY = /\b(?:candidates?|applicants?)\b[^.]{0,60}\bnot\s+(?:living\s+|located\s+|residing\s+)?within\b[^.]{0,40}\bcommut\w+[^.]{0,80}\bnot\s+be\s+considered\b|\bmust\s+(?:reside|live|be\s+(?:located|based))\s+within\s+(?:an?\s+)?(?:(?:reasonable|commutable|commuting)\s+)+(?:distance|range)\b/i;
/** "From home within our authorized states" limits where you can live, even when the states are not listed. */
const APPROVED_STATES = /\b(?:within|in|from|one\s+of)\s+(?:[\w'’]+\s+){0,3}(?:authorized|approved)\s+states\b/i;
/** "Preference for candidates residing in Florida" is a wish, not a rule. */
const ONLY_PREFERS = (text: string): boolean => /\b(?:prefer\w*|ideal(?:ly)?)\b/i.test(text) && !/\b(?:must|only|required)\b/i.test(text);
/** "Indianapolis, IN; San Diego, CA; or remote (US)" lists offices next to remote work anywhere in the country. */
const REMOTE_IN_US = /\bremote\b\s*(?:\(\s*(?:u\.?s\.?a?\.?|united\s+states)(?:[- ](?:based|only|wide))?\s*\)|(?:anywhere\s+)?(?:in|within|across)\s+(?:the\s+)?(?:u\.?s\.?a?\.?(?![a-z])|united\s+states))/i;
/** The 48 states on the mainland, without Alaska and Hawaii. */
const MAINLAND = /\b(?:contiguous|continental|lower\s+48)\b/i;
const LIVES = /\b(?:reside|live|be\s+(?:located|based))\s+(?:in|within)\b/i;
const MUST_LIVE = /\b(?:must|required\s+to|need\s+to)\s+(?:currently\s+)?(?:reside|live|be\s+(?:located|based|a\s+resident))\b/i;
/** "Remote - US" in a title. In "US Advertising and Promotion - Remote" the country belongs to the work. */
const TITLE_NATIONWIDE = /\b(?:remote|virtual|(?:work\s+)?(?:from|at)\s+home)\b[\s\-–—,:(/]*(?:(?:anywhere\s+)?(?:in|within)\s+(?:the\s+)?)?(?:(?:u\.?s\.?a?\.?|united\s+states)(?![a-z])|nation-?wide)|\b(?:u\.?s\.?a?\.?|united\s+states|nation-?wide)[\s\-–—,)/]*(?:based\s+)?(?:remote|virtual)\b/i;
const ABOUT_PAY = /\b(?:pay|paid|salar(?:y|ies)|compensation|wages?|hourly\s+rates?)\b/i;
const GETS_PAID_BACK = /\b(?:internet|stipends?|allowances?|reimburse\w*|expenses?)\b[^.;]*\b(?:payments?|paid|provided|receive|reimburse\w*|expenses?)\b|\b(?:payments?|paid|provided|receive|reimburse\w*)\b[^.;]*\b(?:internet|stipends?|allowances?|expenses?)\b/i;
const EXCLUDES = /\b(?:not\s+(?:be\s+)?(?:available|eligible|open|considered|performed|able|hiring|hired|accepting)|cannot|can\s*not|unable\s+to|excluding|excludes?|except(?:ions?)?(?:\s+(?:for|of))?|does\s+not\s+(?:hire|include)|with\s+the\s+exception\s+of)\b/i;

const labelsOf = (locations: string[], workType: string | null): Excerpt[] => [
  ...(workType ? [{ text: workType, from: 'work type field' as const }] : []),
  ...locations.map((text) => ({ text, from: 'location label' as const })),
];

export function readRemote(title: string, locations: string[], workType: string | null, segments: Segment[], options: { weakRemoteLabels?: string[] } = {}): RemoteReading {
  segments = segments.filter((segment) => !COMPANY_PERK.test(segment.text));
  const readable = segments.filter((segment) => segment.section !== 'boilerplate');
  const labels = labelsOf(locations, workType);
  const describe = (segment: Segment): Excerpt => ({ text: segment.text, from: 'description' });

  const remoteLabels = labels.filter((label) => REMOTE_WORD.test(label.text));
  const weakLabels = labels.filter((label) => (options.weakRemoteLabels ?? []).some((weak) => weak.toLowerCase() === label.text.trim().toLowerCase()));
  const titleRemote = REMOTE_WORD.test(title) && !/\bremote\s+(?:patient|monitoring|sensing|access)\b/i.test(title);
  // "Three days in the office, two days working from home" is a hybrid statement, not a remote one.
  const remoteText = segments.filter((segment) => REMOTE_JOB.some((rule) => rule.test(segment.text.replace(PAST_EXPERIENCE, ' '))) && !NOT_THIS_JOB.test(segment.text) && !rulesOutRemote(segment.text) && !HYBRID.test(segment.text) && !setsOfficeDays(segment.text));
  const unlessNear = readable.filter((segment) => REMOTE_UNLESS_NEAR.test(segment.text));
  const strong: Excerpt[] = [
    ...remoteLabels,
    ...(titleRemote ? [{ text: title, from: 'title' as const }] : []),
    ...[...remoteText, ...unlessNear].map(describe),
  ];

  const refused = readable.find((segment) => rulesOutRemote(segment.text));
  // Some postings say it twice, once for each office or once more under the requirements.
  const ifNearby = readable.filter((segment) => {
    const text = flat(segment.text);
    return NEAR_SITE_HYBRID.test(text) || HYBRID_IF_NEAR.test(text) || REMOTE_IF_FAR.test(text) || (NEAR_OFFICE.test(text) && NEAR_PLACE.test(text) && (setsOfficeDays(text) || /\b(?:required|expected|must|minimum)\b/i.test(text)));
  });
  const place = readPlace(title, locations, readable.filter((segment) => !ifNearby.includes(segment)), strong);
  // "If you live near our office, come in twice a week" is only a side note when the job is open to people elsewhere.
  // "If you live near our office you can telecommute with one visit a month" is the whole arrangement.
  const elsewhere = place.scope === 'nationwide' || unlessNear.length > 0 || remoteText.some((segment) => !ifNearby.includes(segment));
  const officeIfNearby = elsewhere ? ifNearby[0]?.text ?? null : null;
  const mandatory = (segment: Segment) => !elsewhere || !ifNearby.includes(segment);

  const hybrid: Excerpt[] = [
    // "Senior Pharmacist (Hybrid/Remote)" is settled by the sentence that says who comes in.
    ...(/\bhybrid\b/i.test(title) && !(titleRemote && officeIfNearby) ? [{ text: title, from: 'title' as const }] : []),
    ...labels.filter((label) => HYBRID_LABEL.test(label.text)),
    ...readable.filter((segment) => mandatory(segment) && (HYBRID.test(segment.text) || setsOfficeDays(segment.text) || ifNearby.includes(segment))).map(describe),
    ...segments.filter((segment) => HYBRID_TAG.test(segment.text)).map(describe),
  ];
  const onsite: Excerpt[] = [
    ...(ONSITE_LABEL.test(title) ? [{ text: title, from: 'title' as const }] : []),
    ...labels.filter((label) => ONSITE_LABEL.test(label.text)),
    ...readable.filter((segment) => mandatory(segment) && (ONSITE.test(segment.text) || rulesOutRemote(segment.text) || (WORK_IN_OFFICE.test(segment.text) && !OPTIONAL.test(segment.text) && !ELSEWHERE.test(segment.text)))).map(describe),
    ...segments.filter((segment) => ONSITE_TAG.test(segment.text)).map(describe),
  ];
  const field: Excerpt[] = [
    ...labels.filter((label) => label.from === 'work type field' && FIELD_LABEL.test(label.text) && !REMOTE_WORD.test(label.text)),
    ...(FIELD_TITLE.test(title) && !/\bfield\s+(?:enablement|operations|excellence|training|support|communications|analytics|effectiveness)\b/i.test(title) ? [{ text: title, from: 'title' as const }] : []),
    ...readable.filter((segment) => FIELD_TEXT.test(segment.text) && !NOT_FIELD.test(segment.text)).map(describe),
  ];

  const visits = readable.find(
    (segment) => mandatory(segment) && segment.section !== 'duties' && segment.section !== 'preferred' && ONSITE_AT_TIMES.test(segment.text) && !NOT_A_VISIT.test(segment.text),
  );
  const statedInText = remoteText.some((segment) => !ONLY_A_TAG.test(segment.text) && !/\b(?:all|any)\s+employees\b/i.test(segment.text));
  const base = { ...place, officeIfNearby, onsiteAtTimes: visits?.text ?? null, statedInText };
  // Sentences about this job first, then the employer's fields, then general policy lines.
  const weight = (item: Excerpt): number =>
    item.from !== 'description' ? 2 : /\b(?:all|any)\s+employees\b/i.test(item.text) ? 4 : NATIONWIDE.test(item.text) || OPEN_TO_US.test(item.text) ? 0 : ABOUT_THE_JOB.test(item.text) ? 1 : 3;
  // Eight labels for eight states prove one thing, so the first two are enough.
  const labelsShown = strong.filter((item) => item.from === 'location label').slice(2);
  const evidence = dedupe(strong.filter((item) => !labelsShown.includes(item))).sort((a, b) => weight(a) - weight(b)).slice(0, 4);

  // "This is not a remote position" outweighs a yes/no field that someone forgot to change.
  if (refused && !titleRemote && remoteLabels.every((label) => ONLY_A_FLAG.test(label.text))) return { ...base, status: 'not remote', evidence: [describe(refused)], reason: 'The posting rules out remote work' };
  if (field.length > 1 || (field.length > 0 && field[0]!.from !== 'description')) return { ...base, status: 'not remote', evidence: dedupe([...field, ...evidence]).slice(0, 4), reason: 'The posting describes a field-based or territory role' };
  if (hybrid.length > 0 || onsite.length > 0) {
    const against = dedupe([...hybrid, ...onsite]);
    // The employer's work type field settles it, then the title and labels. One sentence against another does not,
    // and neither does a title that says both.
    const fieldSaysRemote = Boolean(workType && REMOTE_WORD.test(workType));
    const titleSaysBoth = titleRemote && /\bhybrid\b/i.test(title);
    const considered = readable.find((segment) => REMOTE_CONSIDERED.test(segment.text));
    if (considered) return { ...base, status: 'unsure', evidence: dedupe([describe(considered), ...against]).slice(0, 4), reason: 'The posting describes office or hybrid work, but says remote will be considered' };
    const settled =
      strong.length === 0 ||
      against.some((item) => item.from === 'work type field') ||
      (against.some((item) => item.from !== 'description') && !fieldSaysRemote && !titleSaysBoth);
    return settled
      ? { ...base, status: 'not remote', evidence: against.slice(0, 3), reason: hybrid.length > 0 ? 'The posting describes a hybrid schedule or office days' : 'The posting describes on-site work' }
      : { ...base, status: 'unsure', evidence: dedupe([...evidence, ...against]).slice(0, 4), reason: 'The posting says remote in one place and office or hybrid in another' };
  }
  if (strong.length === 0) {
    return weakLabels.length > 0
      ? { ...base, status: 'unsure', evidence: weakLabels, reason: `The only sign of remote work is the location label "${weakLabels[0]!.text}", which this employer also uses for hybrid jobs` }
      : { ...base, status: 'not remote', evidence: labels.slice(0, 3), reason: 'Nothing in the posting says the job is remote' };
  }
  if (field.length > 0) return { ...base, status: 'unsure', evidence: dedupe([...field, ...evidence]).slice(0, 4), reason: 'The posting may describe a field-based role' };
  // A yes/no field behind the page is easy to set by mistake. On its own, next to an office address, it proves little.
  if (strong.every((item) => item.from === 'work type field' && ONLY_A_FLAG.test(item.text)) && !locations.some((label) => /^\W*home\b/i.test(label))) {
    return { ...base, status: 'unsure', evidence, reason: 'Only a yes/no field behind the page says remote. The words of the posting do not' };
  }
  const mostly = readable.find((segment) => MOSTLY_REMOTE.test(segment.text));
  if (mostly) return { ...base, status: 'unsure', evidence: dedupe([describe(mostly), ...evidence]).slice(0, 4), reason: 'The posting says the job is mostly remote, not fully remote' };
  const doubt = (segment: Segment, reason: string): RemoteReading => ({ ...base, status: 'unsure', evidence: dedupe([describe(segment), ...evidence]).slice(0, 4), reason });
  if (strong.every((item) => item.from === 'description' && POLICY_LINE.test(item.text))) return { ...base, status: 'unsure', evidence, reason: 'Only a general policy line mentions remote work' };
  const forNow = readable.find((segment) => ONLY_FOR_NOW.test(segment.text) && !/\b(?:training|onboarding|orientation)\b/i.test(segment.text));
  if (forNow) return doubt(forNow, 'Remote work may be only for a time');
  const maybe = readable.find((segment) => ONLY_MAYBE.test(segment.text));
  if (maybe && !titleRemote && remoteText.every((segment) => segment === maybe || ONLY_A_TAG.test(segment.text))) return doubt(maybe, 'The posting says remote work may be possible, not that the job is remote');
  const onCall = readable.find((segment) => mandatory(segment) && ONSITE_ON_CALL.test(segment.text));
  if (onCall) return { ...base, status: 'unsure', evidence: dedupe([describe(onCall), ...evidence]).slice(0, 4), reason: 'You must be able to come on site when needed' };
  return { ...base, status: 'remote', evidence, reason: 'The employer states the job is remote' };
}

const dedupe = (items: Excerpt[]): Excerpt[] => {
  const seen = new Set<string>();
  return items.filter((item) => {
    const key = item.text.toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
};

function readPlace(title: string, locations: string[], segments: Segment[], strong: Excerpt[]): Pick<RemoteReading, 'scope' | 'scopeBasis' | 'states' | 'excludedStates' | 'residency'> {
  const excluded = new Set<string>();
  const required = new Set<string>();
  let residency: string | null = null;
  let commute: string | null = null;
  let nationwide = false;

  for (const segment of segments) {
    let text = segment.text;
    if (segment.section === 'pay' || /\b(?:pay|salary|compensation|wage)\s+(?:range|transparency|scale)/i.test(text)) continue;
    // A license in a state is not a home in that state, but "must reside and be licensed in California" is both.
    const license = /\blicen[sc]/i.exec(text);
    if (license) {
      const home = partAbout(text, LIVES);
      if (home !== text && /\bmust\b/i.test(text)) text = `must ${home}`;
      else if (!MUST_LIVE.test(text)) continue;
      else {
        const before = text.slice(0, license.index);
        if (statesIn(before).length > 0) text = before;
      }
    }
    // "Associates who live in Illinois get a payment for their internet" is about money, not about who may apply.
    if ((GETS_PAID_BACK.test(text) || ABOUT_PAY.test(text) || /\bfor\s+more\s+information\b/i.test(text)) && !/\b(?:must|only|required)\b/i.test(text)) continue;
    // "The United States or Puerto Rico" is the whole country, not one island.
    const named = statesIn(text).filter((state) => state !== 'PR' || !namesTheCountry(text));
    if (named.length > 0 && EXCLUDES.test(text) && PEOPLE_SUBJECT.test(text)) {
      const start = EXCLUDES.exec(text)!.index;
      statesIn(text.slice(start)).forEach((state) => excluded.add(state));
      residency ??= text;
      continue;
    }
    if (COMMUTE_ONLY.test(text)) {
      commute ??= text;
      continue;
    }
    if (REMOTE_IN_US.test(text) && !MUST_LIVE.test(text) && !/\bexcept\b|\bnot\b/i.test(text)) {
      nationwide = true;
      if (named.length > 0 && ONLY_PREFERS(text)) residency ??= text;
      continue;
    }
    if (named.length > 0 && RESIDE.test(text) && ONLY_PREFERS(text)) {
      residency ??= text;
      continue;
    }
    if (named.length > 0 && RESIDE.test(text)) {
      named.forEach((state) => required.add(state));
      residency ??= license ? segment.text : text;
      continue;
    }
    if (OPEN_TO_US.test(text) || (NATIONWIDE.test(text) && PEOPLE_SUBJECT.test(text) && !SERVED_SUBJECT.test(text))) {
      nationwide = true;
      if (MAINLAND.test(text)) ['AK', 'HI'].forEach((state) => excluded.add(state));
      continue;
    }
    if (named.length === 0 && APPROVED_STATES.test(text) && PEOPLE_SUBJECT.test(text)) residency ??= text;
    // A preferred time zone is reported with the working hours, not as a rule about where you live.
    const onlyHours = /\btime\s+zones?\b/i.test(text) && ONLY_PREFERS(text);
    if (RESIDE.test(text) && !onlyHours && /\b(?:time\s+zones?|miles|commut\w+|region)\b/i.test(text)) residency ??= text;
  }

  // Labels such as "Work At Home-Florida" or "Remote - TX" name the state you must live in.
  const remoteLabels = locations.filter((label) => REMOTE_WORD.test(label));
  const labelStates = new Set([...(REMOTE_WORD.test(title) ? statesIn(title) : []), ...remoteLabels.flatMap(statesInLabel)]);
  const labelNationwide =
    (statesIn(title).length === 0 && TITLE_NATIONWIDE.test(title)) ||
    remoteLabels.some((label) => statesInLabel(label).length === 0 && WHOLE_COUNTRY.test(label)) ||
    (strong.length > 0 && locations.some((label) => /\bnationwide\b|\banywhere\b/i.test(label)));

  if (commute && required.size === 0) {
    const offices = new Set(locations.map(stateOfOffice).filter((state): state is string => state !== null));
    return { scope: 'near an office', scopeBasis: 'text', states: [...offices].sort(), excludedStates: [...excluded].sort(), residency: commute };
  }
  if (required.size > 0) return { scope: 'listed states', scopeBasis: 'text', states: [...required].sort(), excludedStates: [...excluded].sort(), residency };
  if (nationwide || labelNationwide) return { scope: 'nationwide', scopeBasis: nationwide ? 'text' : 'label', states: [], excludedStates: [...excluded].sort(), residency };
  if (labelStates.size > 0 && strong.length > 0) {
    return { scope: 'listed states', scopeBasis: 'label', states: [...labelStates].sort(), excludedStates: [...excluded].sort(), residency };
  }
  return { scope: 'not stated', scopeBasis: null, states: [], excludedStates: [...excluded].sort(), residency };
}

export type Country = 'us' | 'foreign' | 'unclear';

/** A job must be tied to the U.S. by the employer's country field, a location label, or its own words. */
export function readCountry(countries: string[], locations: string[], segments: Segment[]): Country {
  if (countries.some(isAmericanCountry)) return 'us';
  if (countries.length > 0 && countries.every((name) => countryKind(name) === 'foreign')) return 'foreign';
  const kinds = locations.map(placeKind);
  if (kinds.includes('us')) return 'us';
  if (kinds.includes('foreign') && !kinds.includes('unclear')) return 'foreign';
  const says = segments.some((segment) => REMOTE_IN_US.test(segment.text) || /\b(?:authorized|eligible|authorization)\s+to\s+work\s+in\s+the\s+(?:u\.?s|united\s+states)|\b(?:anywhere|remote(?:ly)?)\s+(?:in|within)\s+(?:the\s+)?(?:u\.?s|united\s+states)\b/i.test(segment.text));
  return says ? 'us' : 'unclear';
}

const FIELD_FOCUS = /\bfield[- ]based\b|\bterritor(?:y|ies)\b/i;

/** The part of a sentence that shows where the work happens. */
export function clipRemote(text: string): Clip {
  const rule = REMOTE_JOB.find((pattern) => pattern.test(text));
  if (REMOTE_CONSIDERED.test(text)) return clip(text, REMOTE_CONSIDERED);
  return clip(text, ...[OFFICE_SHARE, OFFICE_VISITS, OFFICE_DAYS, HYBRID].filter((pattern) => pattern.test(text)).slice(0, 1), rule, OPEN_TO_US, NATIONWIDE, RESIDE, FIELD_FOCUS, REMOTE_WORD);
}

/** Who an office rule is for: "all hires in the Minneapolis area", "employees residing within 50 miles". */
const WHO_IS_NEAR = /\b(?:hires?|employees?|candidates?|applicants?|associates?|people|those|you)\b[^;]{0,25}?\b(?:in|within|near|living|residing|reside|located|based|live)\b[^;]{0,60}?\b(?:area|miles|metro|region|offices?|sites?|distance|locations?)\b/i;
/** The part of a sentence about living near an office. */
export const clipOffice = (text: string): Clip => clip(text, WHO_IS_NEAR, /\b(?:in[- ]office|on-?site|in[- ]person|offices?|hybrid)\b/i, OFFICE_DAYS, NEAR_PLACE);

export const clipResidency = (text: string): Clip => (COMMUTE_ONLY.test(text) ? clip(text, /\bnot\s+(?:\w+\s+)?within\b.*?\bconsidered\b/i, /\bcommut\w+\s+(?:distance|range)\b/i) : clip(text, RESIDE, EXCLUDES, NATIONWIDE, /\b(?:is|are)\s+(?:\w+\s+)?preferred\b|\bpreference\b/i));
