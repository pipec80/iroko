import { EditorSelection } from '@codemirror/state';
import type { EditorState, TransactionSpec } from '@codemirror/state';

/** Minimal slice of `EditorView` the commands need, so they run against a bare state in tests. */
export interface CommandTarget {
  readonly state: EditorState;
  dispatch: (spec: TransactionSpec) => void;
}

const URL_PLACEHOLDER = 'https://';
const MAX_HEADING_LEVEL = 3;
const LIST_PREFIX = /^(?:[-*+] \[[ xX]\] |[-*+] |\d+\. )/;

interface LineKind {
  matcher: RegExp;
  /** Prefix text for the line at `index` within the selection. */
  prefix: (index: number) => string;
  /** Whether adding this prefix first strips a different list prefix. */
  replacesList: boolean;
}

const LINE_KINDS = {
  bullet: { matcher: /^[-*+] (?!\[[ xX]\] )/, prefix: () => '- ', replacesList: true },
  numbered: { matcher: /^\d+\. /, prefix: (index) => `${index + 1}. `, replacesList: true },
  task: { matcher: /^[-*+] \[[ xX]\] /, prefix: () => '- [ ] ', replacesList: true },
  quote: { matcher: /^> ?/, prefix: () => '> ', replacesList: false },
} satisfies Record<string, LineKind>;

function wrapInline(target: CommandTarget, marker: string): boolean {
  const { state } = target;
  const size = marker.length;
  const spec = state.changeByRange((range) => {
    const { from, to } = range;
    const wrapped =
      from >= size &&
      state.sliceDoc(from - size, from) === marker &&
      state.sliceDoc(to, to + size) === marker;
    if (wrapped) {
      return {
        changes: [
          { from: from - size, to: from },
          { from: to, to: to + size },
        ],
        range: EditorSelection.range(from - size, to - size),
      };
    }
    if (range.empty) {
      return {
        changes: { from, insert: marker + marker },
        range: EditorSelection.cursor(from + size),
      };
    }
    return {
      changes: [
        { from, insert: marker },
        { from: to, insert: marker },
      ],
      range: EditorSelection.range(from + size, to + size),
    };
  });
  target.dispatch({ ...spec, scrollIntoView: true, userEvent: 'input' });
  return true;
}

export const toggleBold = (target: CommandTarget) => wrapInline(target, '**');
export const toggleItalic = (target: CommandTarget) => wrapInline(target, '_');
export const toggleStrikethrough = (target: CommandTarget) => wrapInline(target, '~~');

export function toggleCode(target: CommandTarget): boolean {
  const { from, to } = target.state.selection.main;
  if (!target.state.sliceDoc(from, to).includes('\n')) return wrapInline(target, '`');
  target.dispatch({
    changes: [
      { from, insert: '```\n' },
      { from: to, insert: '\n```' },
    ],
    scrollIntoView: true,
    userEvent: 'input',
  });
  return true;
}

function selectedLines(state: EditorState) {
  const { from, to } = state.selection.main;
  const first = state.doc.lineAt(from).number;
  const last = state.doc.lineAt(to).number;
  return Array.from({ length: last - first + 1 }, (_, i) => state.doc.line(first + i));
}

function replacePrefixes(
  target: CommandTarget,
  resolve: (lineText: string, index: number) => { length: number; insert: string },
): void {
  const changes = selectedLines(target.state).map((line, index) => {
    const { length, insert } = resolve(line.text, index);
    return { from: line.from, to: line.from + length, insert };
  });
  target.dispatch({ changes, scrollIntoView: true, userEvent: 'input' });
}

function toggleLineKind(target: CommandTarget, kind: LineKind): boolean {
  const lines = selectedLines(target.state);
  const allMatch = lines.every((line) => kind.matcher.test(line.text));
  replacePrefixes(target, (text, index) => {
    if (allMatch) return { length: kind.matcher.exec(text)?.[0].length ?? 0, insert: '' };
    const existing = (kind.replacesList ? LIST_PREFIX : kind.matcher).exec(text)?.[0] ?? '';
    return { length: existing.length, insert: kind.prefix(index) };
  });
  return true;
}

export const toggleBulletList = (target: CommandTarget) =>
  toggleLineKind(target, LINE_KINDS.bullet);
export const toggleNumberedList = (target: CommandTarget) =>
  toggleLineKind(target, LINE_KINDS.numbered);
export const toggleTaskList = (target: CommandTarget) => toggleLineKind(target, LINE_KINDS.task);
export const toggleQuote = (target: CommandTarget) => toggleLineKind(target, LINE_KINDS.quote);

/** Cycles the selected lines through `#`, `##`, `###` and back to plain text. */
export function toggleHeading(target: CommandTarget): boolean {
  const heading = /^(#{1,6}) /;
  const [first] = selectedLines(target.state);
  const level = first ? (heading.exec(first.text)?.[1]?.length ?? 0) : 0;
  const next = level >= MAX_HEADING_LEVEL ? 0 : level + 1;
  replacePrefixes(target, (text) => ({
    length: heading.exec(text)?.[0].length ?? 0,
    insert: next ? `${'#'.repeat(next)} ` : '',
  }));
  return true;
}

function insertWithUrl(target: CommandTarget, opener: string, fallbackLabel: string): boolean {
  const { from, to } = target.state.selection.main;
  const label = target.state.sliceDoc(from, to) || fallbackLabel;
  const urlStart = from + opener.length + label.length + 2;
  target.dispatch({
    changes: { from, to, insert: `${opener}${label}](${URL_PLACEHOLDER})` },
    selection: EditorSelection.range(urlStart, urlStart + URL_PLACEHOLDER.length),
    scrollIntoView: true,
    userEvent: 'input',
  });
  return true;
}

export const insertLink = (target: CommandTarget) => insertWithUrl(target, '[', 'link');
export const insertImage = (target: CommandTarget) => insertWithUrl(target, '![', 'image');

const TABLE_HEADER = 'Column 1';
const TABLE_TEMPLATE = `| ${TABLE_HEADER} | Column 2 |\n| --- | --- |\n|  |  |\n`;

export function insertTable(target: CommandTarget): boolean {
  const { from, to } = target.state.selection.main;
  const line = target.state.doc.lineAt(from);
  const leading = target.state.sliceDoc(line.from, from).trim() ? '\n\n' : '';
  const headerStart = from + leading.length + 2;
  target.dispatch({
    changes: { from, to, insert: leading + TABLE_TEMPLATE },
    selection: EditorSelection.range(headerStart, headerStart + TABLE_HEADER.length),
    scrollIntoView: true,
    userEvent: 'input',
  });
  return true;
}
