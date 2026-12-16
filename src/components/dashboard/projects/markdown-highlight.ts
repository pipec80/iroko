import { syntaxTree } from '@codemirror/language';
import type { Extension } from '@codemirror/state';
import { Decoration, EditorView, ViewPlugin } from '@codemirror/view';
import type { DecorationSet, ViewUpdate } from '@codemirror/view';

const MARKER_NODES = new Set([
  'HeaderMark',
  'EmphasisMark',
  'CodeMark',
  'QuoteMark',
  'ListMark',
  'LinkMark',
  'StrikethroughMark',
  'TaskMarker',
  'TableDelimiter',
]);

const NODE_CLASSES: Record<string, string> = {
  ATXHeading1: 'cm-md-heading',
  ATXHeading2: 'cm-md-heading',
  ATXHeading3: 'cm-md-heading',
  ATXHeading4: 'cm-md-heading',
  ATXHeading5: 'cm-md-heading',
  ATXHeading6: 'cm-md-heading',
  SetextHeading1: 'cm-md-heading',
  SetextHeading2: 'cm-md-heading',
  StrongEmphasis: 'cm-md-strong',
  Emphasis: 'cm-md-em',
  Strikethrough: 'cm-md-strike',
  InlineCode: 'cm-md-code',
  FencedCode: 'cm-md-code',
  CodeBlock: 'cm-md-code',
  Blockquote: 'cm-md-quote',
  Link: 'cm-md-link',
  Image: 'cm-md-link',
  URL: 'cm-md-url',
};

const decorations = new Map<string, Decoration>();
function decorationFor(className: string): Decoration {
  const existing = decorations.get(className);
  if (existing) return existing;
  const created = Decoration.mark({ class: className });
  decorations.set(className, created);
  return created;
}

function buildDecorations(view: EditorView): DecorationSet {
  const ranges: ReturnType<Decoration['range']>[] = [];
  const tree = syntaxTree(view.state);
  for (const { from, to } of view.visibleRanges) {
    tree.iterate({
      from,
      to,
      enter: (node) => {
        const className = MARKER_NODES.has(node.name) ? 'cm-md-marker' : NODE_CLASSES[node.name];
        if (className && node.to > node.from) {
          ranges.push(decorationFor(className).range(node.from, node.to));
        }
      },
    });
  }
  return Decoration.set(ranges, true);
}

const highlightPlugin = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    constructor(view: EditorView) {
      this.decorations = buildDecorations(view);
    }
    update(update: ViewUpdate) {
      const treeChanged = syntaxTree(update.startState) !== syntaxTree(update.state);
      if (update.docChanged || update.viewportChanged || treeChanged) {
        this.decorations = buildDecorations(update.view);
      }
    }
  },
  { decorations: (plugin) => plugin.decorations },
);

const highlightTheme = EditorView.theme({
  '&': {
    height: '100%',
    backgroundColor: 'var(--surface-base)',
    color: 'var(--text-primary)',
    fontSize: '13px',
  },
  '&.cm-focused': { outline: 'none' },
  '.cm-scroller': {
    fontFamily: 'var(--font-mono), ui-monospace, monospace',
    lineHeight: '1.7',
    overflow: 'auto',
  },
  '.cm-content': { padding: '20px', caretColor: 'var(--text-primary)' },
  '.cm-cursor': { borderLeftColor: 'var(--text-primary)' },
  '.cm-selectionBackground, &.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground':
    { backgroundColor: 'var(--surface-3)' },
  '.cm-md-marker': { opacity: '0.45' },
  '.cm-md-heading': { fontWeight: '700' },
  '.cm-md-strong': { fontWeight: '700' },
  '.cm-md-em': { fontStyle: 'italic' },
  '.cm-md-strike': { textDecoration: 'line-through' },
  '.cm-md-code': { backgroundColor: 'var(--surface-2)', borderRadius: '3px' },
  '.cm-md-quote': { opacity: '0.8', fontStyle: 'italic' },
  '.cm-md-link': { color: 'var(--primary)' },
  '.cm-md-url': { opacity: '0.6', textDecoration: 'underline' },
});

/** Dimmed-marker markdown highlighting built from token classes and the app's design tokens. */
export const markdownHighlighting: Extension = [highlightPlugin, highlightTheme];
