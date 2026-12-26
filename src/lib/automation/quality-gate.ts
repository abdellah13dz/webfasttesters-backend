/**
 * Editorial checks that run before an automation can publish an article.
 *
 * A blocking issue keeps the article as a draft. A warning is returned with the
 * response and does not stop publication. Set EDITORIAL_QUALITY_GATE to `warn`
 * to report without blocking, or `off` to skip the checks.
 */

export type GateSeverity = 'block' | 'warn';

export type GateIssue = {
  code: string;
  severity: GateSeverity;
  message: string;
  /** Short piece of the article that caused the issue. */
  evidence?: string;
};

export type GateArticle = {
  title: string;
  slug: string;
  description: string;
  content: string;
  coverImage?: string | null;
  seoTitle?: string | null;
  seoDescription?: string | null;
};

export type GateMode = 'block' | 'warn' | 'off';

export function qualityGateMode(value = process.env.EDITORIAL_QUALITY_GATE): GateMode {
  return value === 'warn' || value === 'off' ? value : 'block';
}

function toText(html: string): string {
  return html
    .replace(/<(style|script)\b[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<\/(p|li|h[1-6]|td|th|div|blockquote)>/gi, '. ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&#39;|&rsquo;|’/g, "'")
    .replace(/\s+/g, ' ')
    .replace(/([.!?])(?:\s*\.)+/g, '$1')
    .trim();
}

function sentences(text: string): string[] {
  return text.split(/(?<=[.!?])\s+/);
}

const NEGATED = /\b(no|not|never|cannot|can't|don't|doesn't|nobody|without|avoid|beware|walk away|absence|unrealistic|false)\b/i;

function findClaim(text: string, pattern: RegExp): string | undefined {
  return sentences(text).find((s) => pattern.test(s) && !NEGATED.test(s) && !/\?[."'\s]*$/.test(s));
}

function clip(value: string): string {
  const clean = value.replace(/\s+/g, ' ').trim();
  return clean.length > 140 ? `${clean.slice(0, 137)}...` : clean;
}

function titleWords(title: string): Set<string> {
  const stop = new Set(['the', 'a', 'an', 'for', 'to', 'of', 'in', 'on', 'and', 'your', 'how', 'what', 'is', 'with', 'guide', 'complete']);
  return new Set(
    title
      .toLowerCase()
      .replace(/[^a-z0-9 ]+/g, ' ')
      .split(' ')
      .filter((word) => word && !stop.has(word) && !/^20\d\d$/.test(word))
  );
}

/** Share of meaningful words two titles have in common, from 0 to 1. */
export function titleSimilarity(a: string, b: string): number {
  const left = titleWords(a);
  const right = titleWords(b);
  if (!left.size || !right.size) return 0;
  const shared = [...left].filter((word) => right.has(word)).length;
  return shared / (left.size + right.size - shared);
}

export function checkArticleQuality(
  article: GateArticle,
  published: { slug: string; title: string }[] = []
): GateIssue[] {
  const issues: GateIssue[] = [];
  const html = article.content;
  const text = toText(html);
  const all = `${article.title}. ${article.description}. ${text}`;
  const words = text.split(' ').filter(Boolean).length;
  const add = (code: string, severity: GateSeverity, message: string, evidence?: string) =>
    issues.push({ code, severity, message, ...(evidence ? { evidence: clip(evidence) } : {}) });

  // Truth: claims nobody can support
  const guarantee = findClaim(
    all,
    /guarantee\w*[^.]{0,60}\b(approv\w*|production|access|publish\w*|pass)\b|\b(approval|production access)\b[^.]{0,30}\bguarante/i
  );
  if (guarantee) add('approval_guarantee', 'block', 'Promises approval or production access. Only Google decides.', guarantee);

  const rate = findClaim(all, /\b(9\d(\.\d+)?|100)\s?%[^.]{0,50}\b(success|approv|pass|accept|satisf)|\b(success|approval|pass) rate\b[^.]{0,30}\d+(\.\d+)?\s?%/i);
  if (rate) add('unsupported_rate', 'block', 'States a success or approval rate with no published data behind it.', rate);

  const wrongRule = findClaim(all, /\bgoogle(?: play)?(?:'s)?\s+(?:requires?|minimum|rule|requirement)[^.]{0,40}\b(15 testers|16 days|20 testers)\b/i);
  if (wrongRule) add('wrong_google_rule', 'block', 'Google asks for 12 testers for 14 consecutive days. 15 testers and 16 days is our service.', wrongRule);

  const customers = findClaim(all, /\b(helped|trusted by|used by)\b[^.]{0,30}\b\d[\d,]{2,}\+?\s+(apps|developers|customers|teams)/i);
  if (customers) add('unsupported_customer_count', 'block', 'States a customer or app count with no source.', customers);

  const competitor = findClaim(all, /\b(freelancers?|competitors?|other services|fiverr|upwork)\b[^.]{0,60}\$\s?\d+/i);
  if (competitor) add('competitor_price', 'warn', 'States a competitor price. Add a source and date, or remove it.', competitor);

  if (/planned around the closed testing window|small saas team/i.test(text)) {
    add('stock_case_study', 'block', 'Contains the repeated example case study. Use a real, approved case or a labelled example.');
  } else if (/<h[2-4][^>]*>[^<]*case study/i.test(html) && !/illustrative|hypothetical|example/i.test(text)) {
    add('unverified_case_study', 'warn', 'Contains a case study. Confirm it is real and the customer agreed.');
  }

  // Google policy facts need Google's own pages
  const mentionsPolicy = /\bgoogle(?: play)?\b[^.]{0,60}\b(requires?|policy|policies|must|rule|review)\b/i.test(text);
  if (mentionsPolicy && !/href=["']https:\/\/(support|play|developer|developers)\.(google|android)\.com\//i.test(html)) {
    add('missing_official_source', 'block', 'Describes Google rules without linking to an official Google page.');
  }

  // Unfinished or machine-made leftovers
  const note = text.match(/[^.]*(prior sections remain|further expansion|as an ai (language )?model|\[insert[^\]]*\]|lorem ipsum|\bTODO\b|yourdomain\.com)[^.]*/i)
    ?? html.match(/[^"']*yourdomain\.com[^"']*/i);
  if (note) add('editor_note', 'block', 'Contains an editor note or placeholder.', note[0]);

  if (/<(html|head|body|title)\b|<link[^>]+canonical|<meta\b/i.test(html)) {
    add('full_web_page', 'block', 'The content is a full web page. Send only the article body.');
  }
  if (/<h1\b/i.test(html)) add('extra_h1', 'block', 'The page already shows the title as H1. Start sections with H2.');

  // Structure
  if (words < 300) add('too_thin', 'block', `Only ${words} words. The page would not answer a search on its own.`);
  if (words > 4500) add('too_long', 'warn', `${words} words. Check for repetition and cut what does not help.`);
  if ((html.match(/<h2\b/gi) ?? []).length < 2) add('no_structure', words >= 300 ? 'block' : 'warn', 'Needs at least two H2 sections.');

  const seen = new Set<string>();
  for (const [, body] of html.matchAll(/<p\b[^>]*>([\s\S]*?)<\/p>/gi)) {
    const paragraph = toText(body).toLowerCase();
    if (paragraph.length < 80) continue;
    if (seen.has(paragraph)) {
      add('repeated_paragraph', 'block', 'The same paragraph appears twice.', paragraph);
      break;
    }
    seen.add(paragraph);
  }

  // Overlap with live articles
  const twin = published
    .filter((other) => other.slug !== article.slug)
    .find((other) => titleSimilarity(other.title, article.title) >= 0.75);
  if (twin) add('duplicate_topic', 'block', 'Covers the same topic as a live article. Improve that one instead.', `/blog/${twin.slug}`);

  // Links
  const links = [...html.matchAll(/<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)];
  const internal = links.filter(([, href]) => /^\/(?!\/)|^https?:\/\/(www\.)?fasttesters\.com/i.test(href));
  if (internal.length < 2) add('few_internal_links', 'warn', 'Link to at least two related pages.');
  const vague = links.find(([, , label]) => /^(click here|here|read more|learn more|this)$/i.test(toText(label).replace(/\.$/, '')));
  if (vague) add('vague_link_text', 'warn', 'Link text should say where the link goes.', vague[0]);

  // Search listing and images
  const seoTitle = article.seoTitle?.trim() || article.title.trim();
  if (seoTitle.length > 65) add('long_seo_title', 'warn', `Search title has ${seoTitle.length} characters. Google may cut it.`, seoTitle);
  const seoDescription = article.seoDescription?.trim() || '';
  if (seoDescription.length < 70 || seoDescription.length > 160) {
    add('meta_description', 'warn', `Meta description has ${seoDescription.length} characters. Aim for 70 to 160.`);
  }
  if (!article.coverImage) add('missing_cover', 'warn', 'No cover image.');
  if (/<img\b(?![^>]*\balt=)[^>]*>/i.test(html)) add('missing_alt', 'warn', 'An image has no alt text.');

  return issues;
}

export function blockingIssues(issues: GateIssue[]): GateIssue[] {
  return issues.filter((issue) => issue.severity === 'block');
}

/** For edits to a live article: only problems the edit adds. Old ones must not stop a correction. */
export function newBlockingIssues(before: GateIssue[], after: GateIssue[]): GateIssue[] {
  const known = new Set(blockingIssues(before).map((issue) => issue.code));
  return blockingIssues(after).filter((issue) => !known.has(issue.code));
}
