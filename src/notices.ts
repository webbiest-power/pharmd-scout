/** Wording that says a job is closed, even on a page that loads normally. */
const CLOSED = [
  /\b(?:job|position|role|posting|requisition|opportunity|opening)\s+(?:you\s+(?:are|were)\s+(?:looking\s+for|trying\s+to\s+(?:apply|view|access)[\w\s]*)\s+)?(?:is|has|was)\s+(?:now\s+|been\s+|already\s+|currently\s+)*(?:closed|filled|expired|removed|cancell?ed|unavailable|no\s+longer|not\s+available)\b/i,
  /\bno\s+longer\s+(?:available|accepting|open|posted|active|exists?)\b/i,
  /\b(?:page|job|posting)\s+(?:you(?:['’]re|\s+are)\s+looking\s+for|requested)\s+(?:does\s*n['’o]t|cannot|can['’]t|could\s+not|was\s+not|is\s+not)\b/i,
  /\b(?:job|posting|requisition)\s+(?:was\s+)?not\s+found\b/i,
  /\bapplications?\s+(?:are|is|have)\s+(?:now\s+|been\s+)?closed\b/i,
];
/** "Open until the position is filled" is not a closure notice. */
const NOT_YET = /\b(?:until|once|when|after|if|unless|before)\s+(?:the\s+|this\s+|a\s+|an\s+|all\s+)?(?:\w+\s+)?$/i;

export function closureNotice(text: string): string | null {
  for (const line of text.split('\n')) {
    for (const rule of CLOSED) {
      const match = rule.exec(line);
      if (match && !NOT_YET.test(line.slice(Math.max(0, match.index - 30), match.index))) return line.slice(0, 200);
    }
  }
  return null;
}
