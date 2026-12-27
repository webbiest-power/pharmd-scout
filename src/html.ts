/** Employer pages are untrusted. Everything here turns markup into plain text; no employer HTML is ever stored or shown. */

const NAMED: Record<string, string> = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ensp: ' ', emsp: ' ', thinsp: ' ', zwnj: '', zwj: '', shy: '',
  ndash: '–', mdash: '—', lsquo: '‘', rsquo: '’', sbquo: '‚', ldquo: '“', rdquo: '”', bdquo: '„', laquo: '«', raquo: '»',
  bull: '•', middot: '·', hellip: '…', copy: '©', reg: '®', trade: '™', deg: '°', plusmn: '±', times: '×', divide: '÷',
  frac12: '½', frac14: '¼', frac34: '¾', le: '≤', ge: '≥', ne: '≠', asymp: '≈', micro: 'µ', para: '¶', sect: '§', dagger: '†',
  cent: '¢', pound: '£', euro: '€', yen: '¥', rarr: '→', larr: '←', check: '✓', iexcl: '¡', iquest: '¿', ordm: 'º', ordf: 'ª',
  agrave: 'à', aacute: 'á', acirc: 'â', atilde: 'ã', auml: 'ä', aring: 'å', aelig: 'æ', ccedil: 'ç', egrave: 'è', eacute: 'é',
  ecirc: 'ê', euml: 'ë', igrave: 'ì', iacute: 'í', icirc: 'î', iuml: 'ï', ntilde: 'ñ', ograve: 'ò', oacute: 'ó', ocirc: 'ô',
  otilde: 'õ', ouml: 'ö', oslash: 'ø', ugrave: 'ù', uacute: 'ú', ucirc: 'û', uuml: 'ü', szlig: 'ß', Eacute: 'É', Ntilde: 'Ñ',
  Ouml: 'Ö', Uuml: 'Ü', Auml: 'Ä', tab: ' ', newline: ' ', num: '#', dollar: '$', percnt: '%', lpar: '(', rpar: ')', ast: '*',
  plus: '+', comma: ',', period: '.', sol: '/', colon: ':', semi: ';', equals: '=', commat: '@', lowbar: '_', hyphen: '-',
};

export function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z][a-z0-9]*);?/gi, (whole, code: string) => {
    if (code[0] === '#') {
      const point = code[1]?.toLowerCase() === 'x' ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
      if (!Number.isFinite(point) || point <= 0 || point > 0x10ffff || (point >= 0xd800 && point <= 0xdfff)) return ' ';
      return point < 32 ? ' ' : String.fromCodePoint(point);
    }
    if (!whole.endsWith(';')) return whole;
    return NAMED[code] ?? NAMED[code.toLowerCase()] ?? whole;
  });
}

export const tidy = (text: string): string =>
  text
    .replace(/[\u200b-\u200d\u2060\ufeff\u00ad]/g, '')
    .replace(/[\s\u00a0]+/g, ' ')
    .trim();

export interface Block {
  text: string;
  kind: 'heading' | 'bullet' | 'text';
}

const BLOCK_TAGS = new Set([
  'p', 'div', 'li', 'ul', 'ol', 'br', 'hr', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'tr', 'td', 'th', 'table', 'section',
  'article', 'header', 'footer', 'main', 'aside', 'blockquote', 'pre', 'dl', 'dt', 'dd', 'figure', 'title',
]);
const SKIP_TAGS = new Set(['script', 'style', 'noscript', 'template', 'svg', 'iframe', 'object', 'head']);

/** Splits markup into headings, bullets and paragraphs, in reading order. */
export function htmlToBlocks(html: string): Block[] {
  const blocks: Block[] = [];
  let text = '';
  let boldLength = 0;
  let boldDepth = 0;
  let inHeading = false;
  let inItem = false;
  let skip: string | null = null;

  const flush = () => {
    const raw = tidy(text);
    const allBold = raw.length > 0 && boldLength >= raw.replace(/\s/g, '').length * 0.9;
    text = '';
    boldLength = 0;
    if (!raw) return;
    for (const piece of splitInlineBullets(raw)) {
      if (!piece.text) continue;
      const bullet = piece.bullet || inItem;
      const heading = !bullet && (inHeading || (allBold && piece.text.length <= 120) || looksLikeHeading(piece.text));
      blocks.push({ text: piece.text, kind: heading ? 'heading' : bullet ? 'bullet' : 'text' });
    }
  };

  const token = /<!--[\s\S]*?-->|<(\/?)([a-zA-Z][a-zA-Z0-9]*)((?:"[^"]*"|'[^']*'|[^'">])*)>|([^<]+|<)/g;
  for (const match of html.matchAll(token)) {
    const [whole, slash, name, attributes, plain] = match;
    if (whole.startsWith('<!--')) continue;
    if (name) {
      const tag = name.toLowerCase();
      const closing = slash === '/';
      if (skip) {
        if (closing && tag === skip) skip = null;
        continue;
      }
      if (SKIP_TAGS.has(tag)) {
        if (!closing && !attributes?.trim().endsWith('/')) skip = tag;
        continue;
      }
      if (tag === 'b' || tag === 'strong') {
        boldDepth = Math.max(0, boldDepth + (closing ? -1 : 1));
        continue;
      }
      if (!BLOCK_TAGS.has(tag)) continue;
      flush();
      if (/^h[1-6]$/.test(tag)) inHeading = !closing;
      if (tag === 'li') inItem = !closing;
      if ((tag === 'ul' || tag === 'ol') && closing) inItem = false;
    } else if (plain && !skip) {
      const decoded = decodeEntities(plain);
      text += decoded;
      if (boldDepth > 0) boldLength += decoded.replace(/\s/g, '').length;
    }
  }
  flush();
  return blocks;
}

function splitInlineBullets(text: string): { text: string; bullet: boolean }[] {
  if (!/[•▪●◦‣∙·]\s/.test(text)) return [{ text: text.replace(/^[•▪●◦‣∙·]\s*/, ''), bullet: /^[•▪●◦‣∙]/.test(text) }];
  const parts = text.split(/\s*[•▪●◦‣∙]\s*/);
  return parts.map((part, index) => ({ text: part.trim(), bullet: index > 0 })).filter((part) => part.text);
}

/** Some employers write section names as plain paragraphs, so the usual names count without bold or a colon. */
const TOPIC = String.raw`(?:qualifications?|requirements?|responsibilities|duties|education|experience|skills|knowledge|abilities|competenc(?:y|ies)|credentials|licen[sc]ure|licenses?|certifications?|training)`;
const KNOWN_HEADING = new RegExp(
  String.raw`^(?:(?:(?:minimum|basic|required|preferred|desired|additional|other|key|essential|core|primary|professional|job|position)\s+)*${TOPIC}(?:\s*(?:&|and|or|\/|,)\s*(?:(?:required|preferred)\s+)?${TOPIC})*|(?:job|position|role)\s+(?:summary|description|overview|purpose|details)|roles?\s*(?:&|and)\s*responsibilities|what\s+you(?:['’]ll|\s+will)?\s+(?:do|gain|learn|bring|need)|who\s+you\s+are|(?:pay|salary)\s+range|time\s+type|anticipated\s+weekly\s+hours|work\s+(?:location|schedule|arrangement))$`,
  'i',
);

const looksLikeHeading = (text: string): boolean =>
  (text.length <= 70 && KNOWN_HEADING.test(text)) ||
  (text.length <= 70 && /:$/.test(text) && !/[.;]/.test(text.slice(0, -1))) ||
  (text.length >= 4 && text.length <= 70 && /[A-Z]/.test(text) && text === text.toUpperCase() && !/[.$\d]/.test(text));

export const blocksToText = (blocks: Block[]): string =>
  blocks.map((block) => (block.kind === 'heading' ? `# ${block.text}` : block.kind === 'bullet' ? `- ${block.text}` : block.text)).join('\n');

export const textToBlocks = (text: string): Block[] =>
  text
    .split('\n')
    .filter((line) => line.trim())
    .map((line) =>
      line.startsWith('# ') ? { text: line.slice(2), kind: 'heading' } : line.startsWith('- ') ? { text: line.slice(2), kind: 'bullet' } : { text: line, kind: 'text' },
    );

/** Finds schema.org JobPosting data that career pages publish for search engines. */
export function findJobPosting(html: string): Record<string, any> | null {
  for (const match of html.matchAll(/<script\b[^>]*type\s*=\s*["']?application\/ld\+json["']?[^>]*>([\s\S]*?)<\/script>/gi)) {
    let data: unknown;
    try {
      data = JSON.parse(match[1]!.replace(/[\u0000-\u001f]+/g, ' ').trim());
    } catch {
      continue;
    }
    const queue: unknown[] = [data];
    while (queue.length > 0) {
      const item = queue.shift();
      if (Array.isArray(item)) queue.push(...item);
      else if (item && typeof item === 'object') {
        const record = item as Record<string, any>;
        const type = record['@type'];
        if (type === 'JobPosting' || (Array.isArray(type) && type.includes('JobPosting'))) return record;
        if (Array.isArray(record['@graph'])) queue.push(...record['@graph']);
      }
    }
  }
  return taggedJobPosting(html);
}

/** SuccessFactors career sites write the same facts into the page's tags (itemprop="…") instead of a data block. */
function taggedJobPosting(html: string): Record<string, any> | null {
  const contents = (name: string): string[] =>
    [...html.matchAll(new RegExp(`<meta\\b[^>]*\\bitemprop="${name}"[^>]*>`, 'gi'))].map((tag) => decodeEntities(/\bcontent="([^"]*)"/i.exec(tag[0])?.[1] ?? '').trim()).filter(Boolean);
  const inside = (name: string): string | null => {
    const open = new RegExp(`<(\\w+)\\b[^>]*\\bitemprop="${name}"[^>]*>`, 'i').exec(html);
    if (!open || open[1]!.toLowerCase() === 'meta') return null;
    const from = open.index + open[0].length;
    let depth = 1;
    for (const tag of html.slice(from).matchAll(new RegExp(`<(/?)${open[1]}\\b[^>]*>`, 'gi'))) {
      depth += tag[1] ? -1 : 1;
      if (depth === 0) return html.slice(from, from + tag.index);
    }
    return null;
  };
  const [title, description] = [inside('title'), inside('description')];
  if (!title || !description) return null;
  // Some sites cut "Ridgefield, CT-US" into pieces such as "Unit" and "Co". Only a real country code makes the pieces usable.
  const [town, region, country] = ['addressLocality', 'addressRegion', 'addressCountry'].map((name) => contents(name)[0]);
  const whole = /^[A-Z]{2}$/.test(country ?? '') || (country ?? '').length > 3;
  const main = town ? [{ address: whole ? { addressLocality: town, addressRegion: region, addressCountry: country } : { addressLocality: town } }] : [];
  // Further places are written as "Warsaw, PL, 00-844".
  const more = contents('streetAddress').map((line) => line.split(',').map((part) => part.trim())).map((parts) => {
    const code = parts.findLastIndex((part) => /^[A-Z]{2}$/.test(part));
    return { address: code > 0 ? { addressLocality: parts.slice(0, code).join(', '), addressCountry: parts[code] } : { addressLocality: parts.join(', ') } };
  });
  return {
    '@type': 'JobPosting',
    title: tidy(decodeEntities(title.replace(/<[^>]+>/g, ' '))).replace(/^title:\s*/i, ''),
    description,
    datePosted: contents('datePosted')[0] ?? null,
    jobLocation: [...main, ...more],
  };
}

/** Reads the JSON object a page assigns to one of its script variables, such as "phApp.ddo = {…}". */
export function scriptObject(html: string, variable: string): any {
  const at = html.indexOf(variable);
  const from = at < 0 ? -1 : html.indexOf('{', at + variable.length);
  if (from < 0 || !/^\s*=\s*$/.test(html.slice(at + variable.length, from))) return null;
  let depth = 0;
  let quoted = false;
  for (let index = from; index < html.length; index += 1) {
    const character = html[index];
    if (quoted) {
      if (character === '\\') index += 1;
      else if (character === '"') quoted = false;
    } else if (character === '"') quoted = true;
    else if (character === '{') depth += 1;
    else if (character === '}') {
      depth -= 1;
      if (depth > 0) continue;
      try {
        return JSON.parse(html.slice(from, index + 1));
      } catch {
        return null;
      }
    }
  }
  return null;
}

/** The page's own main heading. */
export const pageHeading = (html: string): string => {
  const match = /<h1\b[^>]*>([\s\S]*?)<\/h1>/i.exec(html);
  return match ? tidy(decodeEntities(match[1]!.replace(/<[^>]+>/g, ' '))) : '';
};

/** All the readable words on a page, for closure notices and requisition numbers. */
export const pageText = (html: string): string => htmlToBlocks(html).map((block) => block.text).join('\n');
