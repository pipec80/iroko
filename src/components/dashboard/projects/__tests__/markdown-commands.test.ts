import { EditorSelection, EditorState } from '@codemirror/state';
import type { Transaction, TransactionSpec } from '@codemirror/state';
import { describe, expect, it } from 'vitest';

import {
  insertImage,
  insertLink,
  insertTable,
  toggleBold,
  toggleBulletList,
  toggleCode,
  toggleHeading,
  toggleItalic,
  toggleNumberedList,
  toggleQuote,
  toggleStrikethrough,
  toggleTaskList,
} from '../markdown-commands';
import type { CommandTarget } from '../markdown-commands';

function harness(doc: string, anchor: number, head = anchor) {
  const target: CommandTarget & { state: EditorState } = {
    state: EditorState.create({ doc, selection: EditorSelection.single(anchor, head) }),
    dispatch(spec: TransactionSpec | Transaction) {
      target.state = target.state.update(spec as TransactionSpec).state;
    },
  };
  return target;
}
const text = (t: { state: EditorState }) => t.state.doc.toString();
const selected = (t: { state: EditorState }) => {
  const { from, to } = t.state.selection.main;
  return t.state.sliceDoc(from, to);
};

describe('inline wrappers', () => {
  it('wraps the selection with bold markers', () => {
    const h = harness('hello world', 0, 5);
    toggleBold(h);
    expect(text(h)).toBe('**hello** world');
    expect(selected(h)).toBe('hello');
  });
  it('removes bold markers when the selection is already wrapped', () => {
    const h = harness('**hello** world', 2, 7);
    toggleBold(h);
    expect(text(h)).toBe('hello world');
  });
  it('inserts an empty pair and places the cursor between markers', () => {
    const h = harness('x', 1);
    toggleItalic(h);
    expect(text(h)).toBe('x__');
    expect(h.state.selection.main.head).toBe(2);
  });
  it('wraps with strikethrough markers', () => {
    const h = harness('gone', 0, 4);
    toggleStrikethrough(h);
    expect(text(h)).toBe('~~gone~~');
  });
  it('uses inline backticks for single-line code and a fence for multi-line code', () => {
    const inline = harness('a', 0, 1);
    toggleCode(inline);
    expect(text(inline)).toBe('`a`');
    const block = harness('a\nb', 0, 3);
    toggleCode(block);
    expect(text(block)).toBe('```\na\nb\n```');
  });
});

describe('line prefixes', () => {
  it('cycles heading levels and removes the heading after level three', () => {
    const h = harness('Title', 0);
    toggleHeading(h);
    expect(text(h)).toBe('# Title');
    toggleHeading(h);
    expect(text(h)).toBe('## Title');
    toggleHeading(h);
    expect(text(h)).toBe('### Title');
    toggleHeading(h);
    expect(text(h)).toBe('Title');
  });
  it('prefixes every selected line with bullets and toggles them off', () => {
    const h = harness('a\nb', 0, 3);
    toggleBulletList(h);
    expect(text(h)).toBe('- a\n- b');
    toggleBulletList(h);
    expect(text(h)).toBe('a\nb');
  });
  it('numbers lines incrementally', () => {
    const h = harness('a\nb\nc', 0, 5);
    toggleNumberedList(h);
    expect(text(h)).toBe('1. a\n2. b\n3. c');
  });
  it('creates task items and quotes', () => {
    const task = harness('todo', 0);
    toggleTaskList(task);
    expect(text(task)).toBe('- [ ] todo');
    const quote = harness('said', 0);
    toggleQuote(quote);
    expect(text(quote)).toBe('> said');
  });
  it('switches a bullet list to a numbered list instead of stacking prefixes', () => {
    const h = harness('- a', 0);
    toggleNumberedList(h);
    expect(text(h)).toBe('1. a');
  });
});

describe('insertions', () => {
  it('turns the selection into a link and selects the url', () => {
    const h = harness('see docs', 4, 8);
    insertLink(h);
    expect(text(h)).toBe('see [docs](https://)');
    expect(selected(h)).toBe('https://');
  });
  it('uses a placeholder label when nothing is selected', () => {
    const h = harness('', 0);
    insertLink(h);
    expect(text(h)).toBe('[link](https://)');
  });
  it('inserts an image by url with the selection as alt text', () => {
    const h = harness('logo', 0, 4);
    insertImage(h);
    expect(text(h)).toBe('![logo](https://)');
    expect(selected(h)).toBe('https://');
  });
  it('inserts a table template on its own lines', () => {
    const h = harness('intro', 5);
    insertTable(h);
    expect(text(h)).toContain('intro\n\n| ');
    expect(text(h)).toContain('| --- |');
  });
});
