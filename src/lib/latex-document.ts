export const DEFAULT_DOCUMENT = String.raw`\documentclass[11pt]{article}
\usepackage[margin=1in]{geometry}
\usepackage{amsmath, amssymb, amsthm, mathtools}
\usepackage{bm}

\begin{document}

% Write on the canvas and press Compile: recognized handwriting is inserted at
% your cursor (or here, if the cursor is outside the document body).

\end{document}
`;

const BEGIN_DOC = "\\begin{document}";
const END_DOC = "\\end{document}";

function looksLikeProse(s: string): boolean {
  if (s.includes("$")) return true;
  if (/[\\^_=<>]/.test(s)) return false;
  return /[A-Za-z]{3,}\s+[A-Za-z]{3,}/.test(s);
}

/**
 * Puts a raw transcription into the right math mode so it typesets as math.
 * Purely syntactic: the snippet's content is never altered.
 */
export function wrapSnippet(raw: string): string {
  const s = raw.trim();
  if (!s) return s;

  if (/^\\begin\{(aligned|gathered|split|cases|array|[pbvBV]?matrix)\}/.test(s)) {
    return `\\[\n${s}\n\\]`;
  }
  if (/^(\\begin\{|\\\[|\$\$|\\section|\\subsection|\\item)/.test(s)) return s;
  if (looksLikeProse(s)) return s;

  if (/\\\\/.test(s)) {
    const env = s.includes("&") ? "align*" : "gather*";
    return `\\begin{${env}}\n${s}\n\\end{${env}}`;
  }
  return `\\[\n${s}\n\\]`;
}

/** Character range where body content may go: after \begin{document}, before \end{document}. */
export function documentBodyRange(doc: string): { start: number; end: number } | null {
  const begin = doc.indexOf(BEGIN_DOC);
  const end = doc.lastIndexOf(END_DOC);
  if (begin === -1 || end === -1 || end < begin) return null;
  return { start: begin + BEGIN_DOC.length, end };
}

/**
 * Returns where a snippet should go: the cursor if it's inside the document
 * body, otherwise just before \end{document} (or the end of the text).
 */
export function resolveInsertOffset(doc: string, cursor: number): number {
  const body = documentBodyRange(doc);
  if (!body) return cursor;
  if (cursor > body.start && cursor <= body.end) return cursor;
  return body.end;
}

/**
 * Builds the text to insert at `offset` so the snippet sits on its own
 * paragraph (blank line before and after), without stacking extra blank lines.
 */
export function paragraphPadded(doc: string, offset: number, snippet: string) {
  const before = doc.slice(0, offset);
  const after = doc.slice(offset);

  const trailingNewlines = before.match(/\n*$/)![0].length;
  const leadingNewlines = after.match(/^\n*/)![0].length;
  const atStart = before.trim().length === 0;
  const atEnd = after.trim().length === 0;

  const prefix = atStart ? "" : "\n".repeat(Math.max(0, 2 - trailingNewlines));
  const suffix = atEnd ? "\n" : "\n".repeat(Math.max(0, 2 - leadingNewlines));
  return { text: prefix + snippet + suffix, caretOffsetInText: prefix.length + snippet.length };
}
