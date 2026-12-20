// Secret and PII scanner (PLAN §4.7). Pure: it returns positions, never the matched text,
// so findings can be logged or stored without copying a secret. Provider patterns follow
// Gitleaks' public rules.

/** Bump when a rule changes: every record stores the version that checked it. */
export const SCANNER_VERSION = '2';

export interface Finding {
  rule: string;
  kind: 'secret' | 'pii';
  /** String offsets into the scanned text, end exclusive. */
  start: number;
  end: number;
}

interface Rule {
  id: string;
  kind?: 'pii';
  /** Global. A group named `v` narrows the finding to that part of the match. */
  re: RegExp;
  accept?: (value: string) => boolean;
}

// Order is priority: when two rules match the same text, the earlier one is reported.
const RULES: readonly Rule[] = [
  {
    id: 'private-key',
    re: /-----BEGIN [A-Z ]{0,30}PRIVATE KEY-----(?:[\s\S]*?-----END [A-Z ]{0,30}PRIVATE KEY-----|\s*[A-Za-z0-9+/][\s\S]*)/g,
  },
  { id: 'age-secret-key', re: /\bAGE-SECRET-KEY-1[0-9A-Z]{58}\b/g },
  { id: 'aws-access-key', re: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g },
  { id: 'github-token', re: /\bgh[pousr]_[A-Za-z0-9]{36,255}\b/g },
  { id: 'github-fine-grained-token', re: /\bgithub_pat_[A-Za-z0-9_]{50,255}\b/g },
  { id: 'gitlab-token', re: /\bglpat-[A-Za-z0-9_-]{20,}/g },
  { id: 'slack-token', re: /\bxox[abprs]-[A-Za-z0-9-]{20,}/g },
  { id: 'slack-webhook', re: /https:\/\/hooks\.slack\.com\/services\/[A-Za-z0-9/_+-]{30,}/g },
  { id: 'stripe-key', re: /\b[rs]k_(?:live|test)_[A-Za-z0-9]{20,}/g },
  { id: 'google-api-key', re: /\bAIza[A-Za-z0-9_-]{35}/g },
  { id: 'anthropic-key', re: /\bsk-ant-[A-Za-z0-9_-]{32,}/g },
  { id: 'openai-key', re: /\bsk-(?:proj-|svcacct-)?[A-Za-z0-9_-]{40,}/g },
  { id: 'npm-token', re: /\bnpm_[A-Za-z0-9]{36}\b/g },
  { id: 'sendgrid-key', re: /\bSG\.[A-Za-z0-9_-]{22}\.[A-Za-z0-9_-]{43}/g },
  {
    id: 'jwt',
    re: /\beyJ[A-Za-z0-9_-]{5,1000}\.eyJ[A-Za-z0-9_-]{2,4000}\.[A-Za-z0-9_-]{10,1000}/g,
  },
  {
    id: 'url-credentials',
    re: /:\/\/[^\s/:@]{0,100}:(?<v>[^\s/@]{3,200})@/dg,
    // Placeholders such as ${DB_PASSWORD}, <password> or "password" are not secrets.
    accept: (v) => !/^(?:[$<{%*].*|\[redacted:.*|password|pass|secret|token)$/i.test(v),
  },
  {
    id: 'email',
    kind: 'pii',
    re: /(?<![A-Za-z0-9._%+-])[A-Za-z0-9._%+-]{1,64}@(?:[A-Za-z0-9-]{1,63}\.){1,8}[A-Za-z]{2,24}\b/g,
    // git@host:path is an SSH remote, not a mailbox.
    accept: (v) => !v.startsWith('git@'),
  },
  // International numbers need a leading "+", national ones the (123) 456-7890 shape.
  // Bare digit runs are too often ids, dates or amounts.
  {
    id: 'phone',
    kind: 'pii',
    re: /(?<![\w+])(?:\+\d(?:[ -]?\d){8,13}|\(\d{3}\) ?\d{3}-\d{4})(?!\w)/g,
  },
  {
    id: 'high-entropy',
    // No "/" or "-" in the class, so paths, URLs and branch names fall apart into short words.
    re: /(?<![A-Za-z0-9+_])[A-Za-z0-9+_]{32,512}={0,2}(?![A-Za-z0-9+_=])/g,
    // Mixed case and two digits skips hex hashes, ULIDs and names like getUserCache2.
    accept: (v) => /[a-z]/.test(v) && /[A-Z]/.test(v) && /\d\D*\d/.test(v) && entropy(v) >= 4,
  },
];

/** Shannon entropy in bits per character. */
function entropy(value: string): number {
  const counts = new Map<string, number>();
  for (const c of value) counts.set(c, (counts.get(c) ?? 0) + 1);
  let bits = 0;
  for (const n of counts.values()) bits -= (n / value.length) * Math.log2(n / value.length);
  return bits;
}

/** Findings in text order, without overlaps. */
export function scan(text: string): Finding[] {
  const found: Finding[] = [];
  for (const { id, kind, re, accept } of RULES) {
    for (const match of text.matchAll(re)) {
      const [start, end] = match.indices?.groups?.v ?? [match.index, match.index + match[0].length];
      if (accept && !accept(text.slice(start, end))) continue;
      if (found.some((f) => start < f.end && end > f.start)) continue;
      found.push({ rule: id, kind: kind ?? 'secret', start, end });
    }
  }
  return found.sort((a, b) => a.start - b.start);
}
