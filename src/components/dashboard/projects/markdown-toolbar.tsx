'use client';

import { redo, undo } from '@codemirror/commands';
import type { EditorView } from '@codemirror/view';
import {
  Bold,
  Code,
  Columns2,
  Eye,
  Heading,
  Image as ImageIcon,
  Italic,
  Link as LinkIcon,
  List,
  ListChecks,
  ListOrdered,
  PenLine,
  Quote,
  Redo2,
  Strikethrough,
  Table,
  Undo2,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { useTranslations } from 'next-intl';

import type { EditorViewMode } from '@/hooks/use-editor-view-mode';
import { cn } from '@/lib/utils';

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
} from './markdown-commands';
import type { CommandTarget } from './markdown-commands';

interface ToolbarAction {
  label: string;
  icon: LucideIcon;
  run: (view: EditorView) => void;
}

const asTarget =
  (command: (target: CommandTarget) => boolean) =>
  (view: EditorView): void => {
    command(view);
  };

const ACTION_GROUPS: ToolbarAction[][] = [
  [
    { label: 'undo', icon: Undo2, run: (view) => undo(view) },
    { label: 'redo', icon: Redo2, run: (view) => redo(view) },
  ],
  [
    { label: 'bold', icon: Bold, run: asTarget(toggleBold) },
    { label: 'italic', icon: Italic, run: asTarget(toggleItalic) },
    { label: 'heading', icon: Heading, run: asTarget(toggleHeading) },
    { label: 'strikethrough', icon: Strikethrough, run: asTarget(toggleStrikethrough) },
  ],
  [
    { label: 'bulletList', icon: List, run: asTarget(toggleBulletList) },
    { label: 'numberedList', icon: ListOrdered, run: asTarget(toggleNumberedList) },
    { label: 'taskList', icon: ListChecks, run: asTarget(toggleTaskList) },
    { label: 'quote', icon: Quote, run: asTarget(toggleQuote) },
  ],
  [
    { label: 'code', icon: Code, run: asTarget(toggleCode) },
    { label: 'table', icon: Table, run: asTarget(insertTable) },
    { label: 'link', icon: LinkIcon, run: asTarget(insertLink) },
    { label: 'image', icon: ImageIcon, run: asTarget(insertImage) },
  ],
];

const VIEW_MODE_OPTIONS: { mode: EditorViewMode; label: string; icon: LucideIcon }[] = [
  { mode: 'editor', label: 'viewEditor', icon: PenLine },
  { mode: 'split', label: 'viewSplit', icon: Columns2 },
  { mode: 'preview', label: 'viewPreview', icon: Eye },
];

// text-foreground/80 keeps icons readable on the toolbar surface in both themes.
const buttonClass =
  'text-foreground/80 hover:bg-surface-3 hover:text-foreground focus-visible:ring-ring flex size-8 items-center justify-center rounded-md transition-colors focus-visible:ring-2 focus-visible:outline-none disabled:pointer-events-none disabled:opacity-40';

const activeModeClass =
  'bg-primary text-primary-foreground hover:bg-primary hover:text-primary-foreground';

interface MarkdownToolbarProps {
  view: EditorView | null;
  disabled: boolean;
  viewMode: EditorViewMode;
  onViewModeChange: (mode: EditorViewMode) => void;
}

export function MarkdownToolbar({
  view,
  disabled,
  viewMode,
  onViewModeChange,
}: MarkdownToolbarProps) {
  const t = useTranslations('documentEditor');
  const actionsDisabled = disabled || !view || viewMode === 'preview';
  return (
    <div
      role="toolbar"
      aria-label={t('toolbar')}
      className="border-border flex shrink-0 flex-wrap items-center gap-1 border-b px-4 py-1.5"
      style={{ background: 'var(--surface-3)' }}>
      {ACTION_GROUPS.map((group, index) => (
        <div key={group[0]?.label} className="flex items-center gap-0.5">
          {index > 0 && <span aria-hidden className="bg-foreground/20 mx-1.5 h-5 w-px" />}
          {group.map(({ label, icon: Icon, run }) => (
            <button
              key={label}
              type="button"
              title={t(label)}
              aria-label={t(label)}
              disabled={actionsDisabled}
              // Keep the editor focused and its selection intact while clicking.
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => {
                if (!view) return;
                run(view);
                view.focus();
              }}
              className={buttonClass}>
              <Icon size={16} strokeWidth={1.75} />
            </button>
          ))}
        </div>
      ))}
      <div
        className="ml-auto flex items-center gap-0.5 rounded-lg p-0.5"
        style={{ background: 'var(--surface-1)' }}>
        {VIEW_MODE_OPTIONS.map(({ mode, label, icon: Icon }) => (
          <button
            key={mode}
            type="button"
            title={t(label)}
            aria-label={t(label)}
            aria-pressed={viewMode === mode}
            onClick={() => onViewModeChange(mode)}
            className={cn(buttonClass, viewMode === mode && activeModeClass)}>
            <Icon size={16} strokeWidth={1.75} />
          </button>
        ))}
      </div>
    </div>
  );
}
