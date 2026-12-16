'use client';

import { defaultKeymap, history, historyKeymap } from '@codemirror/commands';
import { markdown, markdownLanguage } from '@codemirror/lang-markdown';
import { Annotation, Compartment, EditorState } from '@codemirror/state';
import { EditorView, keymap } from '@codemirror/view';
import { useEffect, useRef } from 'react';

import { cn } from '@/lib/utils';

import { insertLink, toggleBold, toggleItalic } from './markdown-commands';
import { markdownHighlighting } from './markdown-highlight';

/** Marks transactions that mirror the `value` prop so they are not echoed to `onChange`. */
const externalSync = Annotation.define<boolean>();

interface CodeMirrorMarkdownEditorProps {
  value: string;
  onChange: (value: string) => void;
  readOnly: boolean;
  ariaLabel: string;
  /** Receives the live view once mounted and `null` when it is destroyed. */
  onViewChange: (view: EditorView | null) => void;
  className?: string;
}

export function CodeMirrorMarkdownEditor({
  value,
  onChange,
  readOnly,
  ariaLabel,
  onViewChange,
  className,
}: CodeMirrorMarkdownEditorProps) {
  const host = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView | null>(null);
  const onChangeRef = useRef(onChange);
  const onViewChangeRef = useRef(onViewChange);
  const editable = useRef(new Compartment());
  const initial = useRef({ value, readOnly, ariaLabel });
  useEffect(() => {
    onChangeRef.current = onChange;
    onViewChangeRef.current = onViewChange;
  });

  useEffect(() => {
    if (!host.current) return;
    const { value: doc, readOnly: locked, ariaLabel: label } = initial.current;
    const view = new EditorView({
      parent: host.current,
      state: EditorState.create({
        doc,
        extensions: [
          history(),
          keymap.of([
            { key: 'Mod-b', run: toggleBold },
            { key: 'Mod-i', run: toggleItalic },
            { key: 'Mod-k', run: insertLink },
            ...defaultKeymap,
            ...historyKeymap,
          ]),
          markdown({ base: markdownLanguage }),
          markdownHighlighting,
          EditorView.lineWrapping,
          EditorView.contentAttributes.of({ 'aria-label': label, spellcheck: 'false' }),
          editable.current.of([EditorView.editable.of(!locked), EditorState.readOnly.of(locked)]),
          EditorView.updateListener.of((update) => {
            const echoed = update.transactions.some((tr) => tr.annotation(externalSync));
            if (update.docChanged && !echoed) onChangeRef.current(update.state.doc.toString());
          }),
        ],
      }),
    });
    viewRef.current = view;
    onViewChangeRef.current(view);
    return () => {
      onViewChangeRef.current(null);
      view.destroy();
      viewRef.current = null;
    };
  }, []);

  useEffect(() => {
    const view = viewRef.current;
    if (!view || view.state.doc.toString() === value) return;
    view.dispatch({
      changes: { from: 0, to: view.state.doc.length, insert: value },
      annotations: externalSync.of(true),
    });
  }, [value]);

  useEffect(() => {
    viewRef.current?.dispatch({
      effects: editable.current.reconfigure([
        EditorView.editable.of(!readOnly),
        EditorState.readOnly.of(readOnly),
      ]),
    });
  }, [readOnly]);

  return <div ref={host} className={cn('min-h-0 overflow-hidden', className)} />;
}
