import { json, jsonParseLinter } from "@codemirror/lang-json";
import { syntaxHighlighting } from "@codemirror/language";
import { linter, lintGutter, type Diagnostic } from "@codemirror/lint";
import { EditorState, StateField } from "@codemirror/state";
import { Decoration, type DecorationSet } from "@codemirror/view";
import { classHighlighter } from "@lezer/highlight";
import { basicSetup, EditorView } from "codemirror";
import { useEffect, useRef } from "react";
import { parseExact, roundedMessage } from "../../src/server/json.js";
import { newLines } from "./fields";

/** Returns what is wrong with the text, or undefined if it can be saved. */
export function findProblem(text: string): string | undefined {
  if (!text.trim()) return "Enter a JSON value.";
  try {
    const { rounded } = parseExact(text);
    return rounded && roundedMessage(rounded);
  } catch (error) {
    return (error as Error).message;
  }
}

const parseLinter = jsonParseLinter();

function lint(view: EditorView): Diagnostic[] {
  const text = view.state.doc.toString();
  if (!text.trim()) return [];
  const syntax = parseLinter(view);
  if (syntax.length > 0) return syntax;
  const { rounded } = parseExact(text);
  if (!rounded) return [];
  const from = text.indexOf(rounded);
  return [{ from, to: from + rounded.length, severity: "error", message: roundedMessage(rounded) }];
}

/** Lights the lines that the text before this one did not have. */
const changedLines = (was: string) => StateField.define<DecorationSet>({
  create: ({ doc }) => Decoration.set(newLines(doc.toString(), was).flatMap((lit, index) => (lit ? [Decoration.line({ class: "lit" }).range(doc.line(index + 1).from)] : []))),
  update: (lines, { changes }) => lines.map(changes),
  provide: (field) => EditorView.decorations.from(field),
});

const nonce = document.querySelector<HTMLMetaElement>('meta[name="csp-nonce"]')!.content;

interface Props {
  /** Read once. Give the component a new `key` to load other text. */
  initial: string;
  /** What the editor showed before, when this text is a newer version of the same entry. */
  was: string | undefined;
  readOnly: boolean;
  onChange(text: string): void;
}

export function JsonEditor({ initial, was, readOnly, onChange }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const latest = useRef(onChange);
  latest.current = onChange;

  useEffect(() => {
    const view = new EditorView({
      parent: host.current!,
      doc: initial,
      extensions: [
        EditorView.cspNonce.of(nonce),
        basicSetup,
        json(),
        // Plain class names, so styles.css can colour both themes.
        syntaxHighlighting(classHighlighter),
        lintGutter(),
        was === undefined ? [] : changedLines(was),
        linter(lint, { delay: 200 }),
        EditorView.lineWrapping,
        EditorView.contentAttributes.of({ "aria-label": "Value as JSON" }),
        EditorState.readOnly.of(readOnly),
        EditorView.updateListener.of((update) => {
          if (update.docChanged) latest.current(update.state.doc.toString());
        }),
      ],
    });
    return () => view.destroy();
  }, []);

  return <div className="json-editor" ref={host} />;
}
