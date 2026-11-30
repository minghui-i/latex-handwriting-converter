import { describe, expect, it } from "vitest";
import {
  DEFAULT_DOCUMENT,
  paragraphPadded,
  resolveInsertOffset,
  wrapSnippet,
} from "@/lib/latex-document";

describe("wrapSnippet", () => {
  it("wraps single-line math in display math", () => {
    expect(wrapSnippet("1+1=2")).toBe("\\[\n1+1=2\n\\]");
  });

  it("uses align* for aligned multi-line math", () => {
    expect(wrapSnippet("x &= 1 \\\\ y &= 2")).toBe("\\begin{align*}\nx &= 1 \\\\ y &= 2\n\\end{align*}");
  });

  it("uses gather* for unaligned multi-line math", () => {
    expect(wrapSnippet("a+b \\\\ c+d")).toBe("\\begin{gather*}\na+b \\\\ c+d\n\\end{gather*}");
  });

  it("puts inner environments like aligned inside display math", () => {
    expect(wrapSnippet("\\begin{aligned} x&=1 \\end{aligned}")).toBe(
      "\\[\n\\begin{aligned} x&=1 \\end{aligned}\n\\]",
    );
  });

  it("leaves prose and full environments untouched", () => {
    expect(wrapSnippet("The answer is $x^2$.")).toBe("The answer is $x^2$.");
    expect(wrapSnippet("Hello world today")).toBe("Hello world today");
    expect(wrapSnippet("\\begin{equation} E=mc^2 \\end{equation}")).toBe(
      "\\begin{equation} E=mc^2 \\end{equation}",
    );
  });

  it("never changes the transcribed content itself", () => {
    const raw = "2+2=5";
    expect(wrapSnippet(raw)).toContain(raw);
  });
});

describe("resolveInsertOffset", () => {
  const doc = DEFAULT_DOCUMENT;
  const bodyEnd = doc.lastIndexOf("\\end{document}");

  it("redirects a cursor in the preamble to just before \\end{document}", () => {
    expect(resolveInsertOffset(doc, 0)).toBe(bodyEnd);
  });

  it("redirects a cursor after \\end{document}", () => {
    expect(resolveInsertOffset(doc, doc.length)).toBe(bodyEnd);
  });

  it("keeps a cursor that is inside the body", () => {
    const inside = doc.indexOf("\\begin{document}") + "\\begin{document}".length + 1;
    expect(resolveInsertOffset(doc, inside)).toBe(inside);
  });
});

describe("paragraphPadded", () => {
  it("separates the snippet from its neighbours with one blank line", () => {
    const doc = "before\nafter";
    const { text } = paragraphPadded(doc, "before\n".length, "X");
    expect(doc.slice(0, 7) + text + doc.slice(7)).toBe("before\n\nX\n\nafter");
  });

  it("does not stack blank lines that already exist", () => {
    const doc = "before\n\n\n\nafter";
    const offset = "before\n\n".length;
    const { text } = paragraphPadded(doc, offset, "X");
    expect(doc.slice(0, offset) + text + doc.slice(offset)).toBe("before\n\nX\n\nafter");
  });
});
