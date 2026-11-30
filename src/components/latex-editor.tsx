"use client";

import { useEffect, useImperativeHandle, useRef, type Ref } from "react";
import Editor, { type Monaco, type OnMount } from "@monaco-editor/react";
import type { editor } from "monaco-editor";
import { Loader2 } from "lucide-react";
import { paragraphPadded, resolveInsertOffset, wrapSnippet } from "@/lib/latex-document";
import { latexLanguageConfig, latexMonarch } from "@/lib/latex-monarch";

export type LatexEditorHandle = {
  getValue: () => string;
  /** Wraps a transcription in math mode and inserts it at the cursor (inside the document body). */
  insertSnippet: (raw: string) => void;
  setError: (error: { line: number | null; message: string } | null) => void;
};

type LatexEditorProps = {
  ref?: Ref<LatexEditorHandle>;
  defaultValue: string;
  onChange?: (value: string) => void;
  onCompileShortcut?: () => void;
};

const MARKER_OWNER = "tectonic";

function registerLatex(monaco: Monaco) {
  if (monaco.languages.getLanguages().some((l: { id: string }) => l.id === "latex")) return;
  monaco.languages.register({ id: "latex", extensions: [".tex"] });
  monaco.languages.setLanguageConfiguration("latex", latexLanguageConfig);
  monaco.languages.setMonarchTokensProvider("latex", latexMonarch);
}

export function LatexEditor({ ref, defaultValue, onChange, onCompileShortcut }: LatexEditorProps) {
  const editorRef = useRef<editor.IStandaloneCodeEditor | null>(null);
  const monacoRef = useRef<Monaco | null>(null);
  const compileRef = useRef(onCompileShortcut);

  useEffect(() => {
    compileRef.current = onCompileShortcut;
  });

  const handleMount: OnMount = (ed, monaco) => {
    editorRef.current = ed;
    monacoRef.current = monaco;
    const compile = () => compileRef.current?.();
    ed.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.Enter, compile);
    ed.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS, compile);
  };

  useImperativeHandle(ref, () => ({
    getValue: () => editorRef.current?.getValue() ?? defaultValue,

    insertSnippet: (raw) => {
      const ed = editorRef.current;
      const model = ed?.getModel();
      const snippet = wrapSnippet(raw);
      if (!ed || !model || !snippet) return;

      const doc = model.getValue();
      const position = ed.getPosition();
      const cursor = position ? model.getOffsetAt(position) : doc.length;
      const offset = resolveInsertOffset(doc, cursor);
      const { text, caretOffsetInText } = paragraphPadded(doc, offset, snippet);

      const at = model.getPositionAt(offset);
      ed.executeEdits("handwriting", [
        {
          range: { startLineNumber: at.lineNumber, startColumn: at.column, endLineNumber: at.lineNumber, endColumn: at.column },
          text,
          forceMoveMarkers: true,
        },
      ]);
      ed.pushUndoStop();
      const caret = model.getPositionAt(offset + caretOffsetInText);
      ed.setPosition(caret);
      ed.revealPositionInCenterIfOutsideViewport(caret);
    },

    setError: (error) => {
      const model = editorRef.current?.getModel();
      const monaco = monacoRef.current;
      if (!model || !monaco) return;
      if (!error) {
        monaco.editor.setModelMarkers(model, MARKER_OWNER, []);
        return;
      }
      const line = Math.min(Math.max(error.line ?? 1, 1), model.getLineCount());
      monaco.editor.setModelMarkers(model, MARKER_OWNER, [
        {
          severity: monaco.MarkerSeverity.Error,
          message: error.message,
          startLineNumber: line,
          startColumn: 1,
          endLineNumber: line,
          endColumn: model.getLineMaxColumn(line),
        },
      ]);
      if (error.line) editorRef.current?.revealLineInCenterIfOutsideViewport(line);
    },
  }));

  return (
    <Editor
      defaultLanguage="latex"
      defaultValue={defaultValue}
      beforeMount={registerLatex}
      onMount={handleMount}
      onChange={(value) => onChange?.(value ?? "")}
      loading={
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="size-4 animate-spin" /> Loading editor…
        </div>
      }
      options={{
        fontSize: 14,
        lineHeight: 21,
        minimap: { enabled: false },
        wordWrap: "on",
        scrollBeyondLastLine: false,
        automaticLayout: true,
        tabSize: 2,
        renderLineHighlight: "line",
        padding: { top: 12, bottom: 12 },
        fixedOverflowWidgets: true,
      }}
    />
  );
}
