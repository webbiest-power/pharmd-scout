export const STATES: Record<string, string> = {
  AL: 'Alabama', AK: 'Alaska', AZ: 'Arizona', AR: 'Arkansas', CA: 'California', CO: 'Colorado', CT: 'Connecticut', DE: 'Delaware',
  DC: 'District of Columbia', FL: 'Florida', GA: 'Georgia', HI: 'Hawaii', ID: 'Idaho', IL: 'Illinois', IN: 'Indiana', IA: 'Iowa',
  KS: 'Kansas', KY: 'Kentucky', LA: 'Louisiana', ME: 'Maine', MD: 'Maryland', MA: 'Massachusetts', MI: 'Michigan', MN: 'Minnesota',
  MS: 'Mississippi', MO: 'Missouri', MT: 'Montana', NE: 'Nebraska', NV: 'Nevada', NH: 'New Hampshire', NJ: 'New Jersey', NM: 'New Mexico',
  NY: 'New York', NC: 'North Carolina', ND: 'North Dakota', OH: 'Ohio', OK: 'Oklahoma', OR: 'Oregon', PA: 'Pennsylvania', RI: 'Rhode Island',
  SC: 'South Carolina', SD: 'South Dakota', TN: 'Tennessee', TX: 'Texas', UT: 'Utah', VT: 'Vermont', VA: 'Virginia', WA: 'Washington',
  WV: 'West Virginia', WI: 'Wisconsin', WY: 'Wyoming', PR: 'Puerto Rico',
};

const BY_NAME = new Map(Object.entries(STATES).map(([code, name]) => [name.toLowerCase(), code]));
BY_NAME.set('washington dc', 'DC').set('washington d.c.', 'DC').set('washington, d.c.', 'DC').set('washington, dc', 'DC').set('d.c.', 'DC');
const NAMES = [...BY_NAME.keys()].sort((a, b) => b.length - a.length).map((name) => name.replace(/[.]/g, '\\.')).join('|');
const NAME_PATTERN = new RegExp(`(?<![a-z])(${NAMES})(?![a-z])`, 'gi');
const CODE_PATTERN = new RegExp(`\\b(${Object.keys(STATES).join('|')})\\b`, 'g');
const startsWithState = (text: string): boolean => new RegExp(`^(?:${NAMES})\\b`, 'i').test(text) || new RegExp(`^(?:${Object.keys(STATES).join('|')})\\b`).test(text);
/** Codes that are also everyday words or credentials. They count only in a clear list or after a city. */
const DOUBTFUL = new Set(['IN', 'OR', 'ME', 'OK', 'HI', 'ID', 'PA', 'MA', 'MD', 'MS', 'DO', 'CO', 'DE', 'LA', 'AL', 'PR', 'MT', 'MO', 'NE', 'CT', 'NP', 'ND', 'VA']);

/** States named in a sentence, by name or postal code. */
export function statesIn(text: string): string[] {
  const found = new Set<string>();
  // "Arizona, Florida, Ohio, OR Texas": a shouted "or", not Oregon.
  text = text.replace(/\bOR(?=\s+([A-Za-z.]+(?:\s[A-Za-z]+)?))/g, (word, next: string) => (startsWithState(next) ? 'or' : word));
  const withoutCities = text.replace(/\bNew York City\b/gi, 'New York').replace(/\bKansas City\b/gi, ' ').replace(/\bWashington University\b/gi, ' ');
  for (const match of withoutCities.matchAll(NAME_PATTERN)) found.add(BY_NAME.get(match[1]!.toLowerCase())!);
  const codes = [...withoutCities.matchAll(CODE_PATTERN)].map((match) => ({ code: match[1]!, index: match.index }));
  const certain = codes.filter((entry) => !DOUBTFUL.has(entry.code));
  for (const entry of codes) {
    const before = withoutCities.slice(Math.max(0, entry.index - 24), entry.index);
    const after = withoutCities.slice(entry.index + 2, entry.index + 26);
    const afterCity = /[A-Z][a-z.]+,\s*$/.test(before);
    const inCodeList = certain.length > 0 && (/\b[A-Z]{2}\s*(?:,|\/|&|\band\b|\bor\b)\s*(?:and\s+|or\s+|&\s*)?$/.test(before) || /^\s*(?:,|\/|&|\band\b|\bor\b)\s*(?:and\s+|or\s+|&\s*)?[A-Z]{2}\b/.test(after));
    const asPlace = /(?:state of|\bin|\bfrom)\s+(?:the\s+)?$/i.test(before) && !/^\s*(?:or|and|,)?\s*(?:license|degree|RN|DO|PharmD)/i.test(after);
    if (!DOUBTFUL.has(entry.code) || afterCity || inCodeList || (asPlace && /^\s*(?:[.,;)]|$|only|state|residents?)/i.test(after))) found.add(entry.code);
  }
  return [...found].sort();
}

/** Splits a sentence where a new demand starts: "must reside in California | hold an active license in Nevada". */
const NEW_DEMAND = /;\s*|,?\s+(?:and|but|with)\s+(?=(?:(?:must|currently|also|be|an?|valid|active|current|able|to)\s+)*(?:hold|obtain|have|maintain|possess|reside|live|located|licen[sc]))/i;

/** The part of a sentence that names states for one subject, such as the license or the home. The whole sentence when it names one place for both. */
export function partAbout(text: string, subject: RegExp): string {
  const parts = text.split(NEW_DEMAND);
  const own = parts.filter((part) => subject.test(part) && statesIn(part).length > 0);
  return own.length > 0 && own.length < parts.length ? own.join(' ') : text;
}

/** States named by a location label. A label is short and formal, so "Remote-MO" and "USA-PA-Remote" are safe to read as codes. */
export function statesInLabel(label: string): string[] {
  const codes = [...label.matchAll(/(?<![A-Za-z])([A-Z]{2})(?![A-Za-z])/g)].map((match) => match[1]!).filter((code) => code in STATES);
  return [...new Set([...statesIn(label), ...codes])].sort();
}

/** The state an office is in, from labels such as "IN-INDIANAPOLIS, 220 VIRGINIA AVE", "Georgia - Atlanta" and "Irvine, California". */
export function stateOfOffice(label: string): string | null {
  const parts = label.split(',').map((part) => part.trim());
  const leading = /^([A-Z]{2})\s*-/.exec(parts[0]!)?.[1];
  if (leading && leading in STATES) return leading;
  for (const part of parts) {
    const [first] = statesInLabel(part);
    if (first) return first;
  }
  return null;
}

const FOREIGN =
  /\b(?:argentina|australia|austria|bangladesh|belgium|brazil|brasil|bulgaria|canada|ontario|quebec|toronto|chile|china|shanghai|beijing|colombia|costa rica|croatia|czech|denmark|dominican republic|ecuador|egypt|estonia|finland|france|germany|deutschland|greece|guatemala|hong kong|hungary|india|bangalore|bengaluru|hyderabad|mumbai|chennai|gurgaon|gurugram|noida|indonesia|ireland|dublin|israel|italy|japan|tokyo|jordan|kenya|korea|latvia|lebanon|lithuania|malaysia|mexico(?!,? (?:mo|ny|me))|morocco|netherlands|new zealand|nigeria|norway|pakistan|panama|peru|philippines|manila|poland|portugal|qatar|romania|russia|saudi arabia|serbia|singapore|slovakia|slovenia|south africa|spain|sweden|switzerland|taiwan|taipei|thailand|tunisia|turkey|turkiye|türkiye|uae|united arab emirates|ukraine|united kingdom|england|scotland|wales|uruguay|venezuela|vietnam)\b/i;
const AMERICAN = /\b(?:united states(?: of america)?|u\.?s\.?a?\.?)(?![a-z])/i;

export const namesTheCountry = (text: string): boolean => AMERICAN.test(text);

const REGIONS = new Intl.DisplayNames(['en'], { type: 'region', fallback: 'none' });
const LETTERS = [...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'];
const COUNTRIES = new Set(LETTERS.flatMap((a) => LETTERS.map((b) => REGIONS.of(a + b)?.toLowerCase())).filter(Boolean));
const AMERICAN_AREAS = new Set(['united states', 'puerto rico', 'guam', 'american samoa', 'northern mariana islands', 'u.s. virgin islands', 'u.s. outlying islands']);

/** In a country field "DE" is Germany and "CA" is Canada, although they are also Delaware and California. */
export function countryName(value: string): string {
  const code = value.trim().toUpperCase();
  if (code === 'UK') return 'United Kingdom';
  return /^[A-Z]{2}$/.test(code) ? REGIONS.of(code) ?? value.trim() : value.trim();
}

/** Stands in for the country when a site names the state for every U.S. job and this job has none. */
export const ABROAD = 'Outside the country';

/** True for the name or code of a country other than the U.S. */
const isForeignCountry = (value: string): boolean => {
  const name = countryName(value).toLowerCase();
  if (name === ABROAD.toLowerCase()) return true;
  return (COUNTRIES.has(name) && !AMERICAN_AREAS.has(name)) || /\bchin(?:a|ese)\b/i.test(name);
};

export type PlaceKind = 'us' | 'foreign' | 'unclear';

/** Says whether a location label is in the U.S. Labels such as "Home", "3 Locations" or "Remote" stay unclear and get read in full. */
export function placeKind(label: string): PlaceKind {
  if (AMERICAN.test(label.replace(/\bus\b(?=\s+[a-z])/g, ' ')) || /\bNew Mexico\b/i.test(label)) return 'us';
  if (statesIn(label).length > 0 && !/\bcanada\b/i.test(label)) return 'us';
  if (/,\s*[A-Z]{2}(?:\s+\d{5})?$/.test(label.trim()) && STATES[label.trim().replace(/\s+\d{5}$/, '').slice(-2)]) return 'us';
  if (FOREIGN.test(label)) return 'foreign';
  return 'unclear';
}

/** What a country field says. */
export const countryKind = (value: string): PlaceKind => (isForeignCountry(value) ? 'foreign' : placeKind(countryName(value)));

export const isAmericanCountry = (name: string): boolean => /^(?:united states(?: of america)?|u\.?s\.?a?\.?|us)$/i.test(name.trim());
