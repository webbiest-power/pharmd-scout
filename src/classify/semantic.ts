import type { Segment } from './text.ts';

/**
 * Catches unusual wording that the credential patterns do not know, by comparing the meaning of a sentence
 * with known examples. It runs a small model on this machine; nothing is sent anywhere.
 *
 * A match only sends a job to AI or human review. Meaning alone never publishes a job.
 */
const QUALIFIES = [
  'Doctor of Pharmacy degree is required',
  'Must be licensed to practice pharmacy',
  'Must hold an active pharmacist license',
  'Graduate of an accredited school of pharmacy',
  'Doctoral level clinical training in pharmacy',
  'Professional degree in pharmacy or medicine',
  'Licensed clinician such as a pharmacist',
  'Healthcare professional degree with drug therapy expertise',
  'Holds a state credential to practice pharmacy',
  'Registered as a pharmacist with a state board',
  'Completion of a pharmacy residency program',
];
const DOES_NOT = [
  'Pharmacy technician certification is required',
  'Experience working in a retail pharmacy',
  'Knowledge of pharmacy benefit management',
  'Experience processing pharmacy claims',
  'Works with pharmacists and physicians',
  'Works under the supervision of a licensed pharmacist',
  'Active registered nurse license required',
  'Bachelor degree in business or a related field',
  'Advanced degree in life sciences',
  'Master of Public Health or related degree',
  'High school diploma or GED',
  'Experience in the pharmaceutical industry',
  'Strong written and verbal communication skills',
  'Current driver license',
  'Bachelor degree in healthcare administration',
];
/** Pharmacy as a field of work ("pharmacy benefit management experience") says nothing about a credential. */
const FIELD_OF_WORK = /\bpharmac(?:y|ist)\s+(?:benefits?(?:\s+manage\w+)?|technicians?|claims?|experience|operations|customer\s+service|industry|systems?|services?|network|business|data)\b/gi;
const NAMES_PHARMACY = /\bpharmac(?:y|ies|ists?)\b|\bapothecar|\bpharmacotherap|\bdrug\s+(?:therapy|information)\b/i;
const NAMES_CREDENTIAL = /\b(?:degree|doctora\w*|licen[sc]\w*|credential\w*|regist(?:ered|ration)|graduat\w*|school|college|residency|fellowship|board|trained|training|certifi\w*)\b/i;
/**
 * Only sentences that name pharmacy and a credential are compared. Without this check the model also picked
 * "6 years of sales experience within pharmaceutical" and "licensed pharmacy technician" in the first live search.
 */
export const worthReading = (text: string): boolean => {
  const rest = text.replace(FIELD_OF_WORK, ' ');
  return NAMES_PHARMACY.test(rest) && NAMES_CREDENTIAL.test(rest) && !/\btechnicians?\b|\bhigh\s+school\b|\bGED\b/i.test(text);
};

export const MINIMUM_SIMILARITY = 0.74;
export const MINIMUM_MARGIN = 0.04;

export interface SemanticMatcher {
  /** Sentences whose meaning is close to a pharmacist qualification. */
  find(segments: Segment[]): Promise<{ segment: Segment; score: number }[]>;
}

type Vector = ArrayLike<number>;

const cosine = (a: Vector, b: Vector): number => {
  let dot = 0;
  let aa = 0;
  let bb = 0;
  for (let i = 0; i < a.length; i += 1) {
    dot += a[i]! * b[i]!;
    aa += a[i]! * a[i]!;
    bb += b[i]! * b[i]!;
  }
  return dot / Math.sqrt(aa * bb || 1);
};

let loading: Promise<SemanticMatcher | null> | null = null;

/** Loads the model once. Returns null, with a warning, if the optional packages are missing. */
export function loadSemanticMatcher(): Promise<SemanticMatcher | null> {
  loading ??= (async () => {
    try {
      const { initModel } = await import('@energetic-ai/embeddings');
      const { modelSource } = await import('@energetic-ai/model-embeddings-en');
      const model = await initModel(modelSource);
      const embed = async (texts: string[]): Promise<Vector[]> => (await model.embed(texts)) as unknown as Vector[];
      const [yes, no] = [await embed(QUALIFIES), await embed(DOES_NOT)];
      return {
        async find(segments) {
          const readable = segments.filter((segment) => ['required', 'preferred', 'qualifications', 'other'].includes(segment.section) && segment.text.length <= 600 && worthReading(segment.text));
          if (readable.length === 0) return [];
          const vectors = await embed(readable.map((segment) => segment.text));
          return readable
            .map((segment, index) => {
              const best = Math.max(...yes.map((example) => cosine(example, vectors[index]!)));
              const worst = Math.max(...no.map((example) => cosine(example, vectors[index]!)));
              return { segment, score: best, margin: best - worst };
            })
            .filter((item) => item.score >= MINIMUM_SIMILARITY && item.margin >= MINIMUM_MARGIN)
            .map(({ segment, score }) => ({ segment, score }));
        },
      };
    } catch (error) {
      console.warn(`Meaning-based matching is off: ${(error as Error).message}`);
      return null;
    }
  })();
  return loading;
}
