import { describe, expect, it } from "vitest";
import { findForbiddenConstruct, summarizeFailure } from "../compiler/src/compile.mjs";

describe("findForbiddenConstruct", () => {
  it.each([
    ["\\input{/etc/passwd}", "\\input"],
    ["\\include{secrets}", "\\include"],
    ["\\expandafter\\csname input\\endcsname{/etc/hostname}", "\\csname"],
    ["\\catcode`\\@=11", "\\catcode"],
    ["\\^^69nput{/etc/passwd}", "^^"],
    ["\\includegraphics{/app/.env}", "\\includegraphics"],
    ["\\setmainfont[Path=/etc/]{x}", "Path="],
  ])("blocks %s", (source, needle) => {
    expect(findForbiddenConstruct(source)).toContain(needle);
  });

  it.each([
    "\\[ \\int_0^1 x^2\\,dx \\]",
    "\\begin{align*} x &= 1 \\end{align*}",
    "\\fontsize{12}{14}\\selectfont text",
    "\\inputlineno and \\readme are not \\input",
  ])("allows ordinary LaTeX: %s", (source) => {
    const stripped = source.replace("are not \\input", "");
    expect(findForbiddenConstruct(stripped)).toBeNull();
  });
});

describe("summarizeFailure", () => {
  it("extracts the TeX error and line number", () => {
    const log = "note: Running TeX ...\n! Undefined control sequence.\nl.5 \\foo\n";
    expect(summarizeFailure(log)).toMatchObject({ message: "Undefined control sequence.", line: 5 });
  });

  it("explains a package that isn't bundled offline", () => {
    const log = 'warning: failure fetching "tikz.sty" from network (1/3)\n! LaTeX Error: File `tikz.sty\' not found.\nl.4 \\usepackage';
    expect(summarizeFailure(log)).toMatchObject({ message: expect.stringContaining('"tikz.sty" isn\'t available'), line: 4 });
  });

  it("explains an empty document", () => {
    const log = "No pages of output.\nerror: did not produce main.xdv";
    expect(summarizeFailure(log).message).toMatch(/body is empty/);
  });
});
