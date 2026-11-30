import type { languages } from "monaco-editor";

export const latexLanguageConfig: languages.LanguageConfiguration = {
  comments: { lineComment: "%" },
  brackets: [
    ["{", "}"],
    ["[", "]"],
    ["(", ")"],
  ],
  autoClosingPairs: [
    { open: "{", close: "}" },
    { open: "[", close: "]" },
    { open: "(", close: ")" },
    { open: "$", close: "$" },
  ],
  surroundingPairs: [
    { open: "{", close: "}" },
    { open: "[", close: "]" },
    { open: "(", close: ")" },
    { open: "$", close: "$" },
  ],
};

export const latexMonarch: languages.IMonarchLanguage = {
  tokenizer: {
    root: [
      [/%.*$/, "comment"],
      [/\\(begin|end)(?=\{)/, "keyword", "@envName"],
      [/\\(documentclass|usepackage|section\*?|subsection\*?|title|author|date|maketitle)\b/, "keyword"],
      [/\\[a-zA-Z@]+\*?/, "type"],
      [/\\./, "type"],
      [/\$\$|\$|\\\[|\\\]|\\\(|\\\)/, "string"],
      [/[{}]/, "delimiter.bracket"],
      [/[[\]]/, "delimiter.square"],
      [/&/, "operator"],
      [/\d+(\.\d+)?/, "number"],
    ],
    envName: [
      [/\{/, "delimiter.bracket"],
      [/[a-zA-Z*]+/, "variable"],
      [/\}/, "delimiter.bracket", "@pop"],
    ],
  },
};
