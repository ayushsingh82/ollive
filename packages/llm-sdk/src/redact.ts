// Best-effort PII redaction applied to previews *before* they leave the SDK,
// so raw emails / cards / phone numbers are never stored in inference_logs.
//
// This is deliberately conservative regex matching — it favours catching the
// common cases over perfect precision. For production you'd swap in a proper
// detector (e.g. Presidio) behind the same `redact()` interface.

const PATTERNS: Array<[RegExp, string]> = [
  // emails
  [/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g, '[REDACTED_EMAIL]'],
  // credit-card-like 13-16 digit runs (allowing spaces/dashes)
  [/\b(?:\d[ -]*?){13,16}\b/g, '[REDACTED_CARD]'],
  // US SSN
  [/\b\d{3}-\d{2}-\d{4}\b/g, '[REDACTED_SSN]'],
  // phone numbers (loose international/US)
  [/(?:\+?\d{1,3}[\s.-]?)?(?:\(?\d{3}\)?[\s.-]?)\d{3}[\s.-]?\d{4}\b/g, '[REDACTED_PHONE]'],
  // IPv4
  [/\b(?:\d{1,3}\.){3}\d{1,3}\b/g, '[REDACTED_IP]'],
];

export function redactPII(input: string): string {
  let out = input;
  for (const [re, replacement] of PATTERNS) {
    out = out.replace(re, replacement);
  }
  return out;
}

/** Truncate + (optionally) redact a string for safe storage as a preview. */
export function toPreview(
  text: string,
  opts: { maxChars: number; redact: boolean },
): string {
  const cleaned = opts.redact ? redactPII(text) : text;
  if (cleaned.length <= opts.maxChars) return cleaned;
  return cleaned.slice(0, opts.maxChars) + '…';
}
