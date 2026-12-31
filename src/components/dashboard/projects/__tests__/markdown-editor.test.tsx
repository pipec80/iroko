import { act, fireEvent, render, screen } from '@testing-library/react';
import { EditorView } from '@codemirror/view';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DocumentDraftProvider } from '@/components/providers/document-draft-provider';
import { MarkdownEditor } from '../markdown-editor';

const mocks = vi.hoisted(() => ({ push: vi.fn() }));
vi.mock('@/i18n/routing', () => ({
  Link: ({ children, ...props }: React.ComponentProps<'a'>) => <a {...props}>{children}</a>,
  useRouter: () => ({ push: mocks.push }),
}));
vi.mock('next-intl', () => ({ useTranslations: () => (key: string) => key }));
const props = {
  docId: 'doc-a',
  userId: 'user-a',
  accountId: 'account-a',
  initialContent: '',
  initialRevision: 0,
  docName: 'Document',
  projectName: 'Project',
  projectSlug: 'project',
};
function editorView(): EditorView {
  const dom = document.querySelector<HTMLElement>('.cm-editor');
  const found = dom ? EditorView.findFromDOM(dom) : null;
  if (!found) throw new Error('CodeMirror editor is not mounted');
  return found;
}
function setDoc(value: string) {
  act(() => {
    const view = editorView();
    view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: value } });
  });
}
function selectAll() {
  act(() => {
    const view = editorView();
    view.dispatch({ selection: { anchor: 0, head: view.state.doc.length } });
  });
}
const docText = () => editorView().state.doc.toString();
const renderEditor = (overrides: Partial<React.ComponentProps<typeof MarkdownEditor>> = {}) =>
  render(
    <DocumentDraftProvider userId="user-a" accountId="account-a">
      <MarkdownEditor {...props} saveAction={vi.fn()} {...overrides} />
    </DocumentDraftProvider>,
  );

describe('editor navigation', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
  });
  it.each([0, 1])(
    'restores a draft after %i confirmed saves without a server change',
    async (confirmedSaves) => {
      const saveAction = vi.fn(async (_id: string, _content: string, expected: number) => ({
        success: true as const,
        revision: expected + 1,
      }));
      const view = render(
        <DocumentDraftProvider userId="user-a" accountId="account-a">
          <MarkdownEditor {...props} saveAction={saveAction} />
        </DocumentDraftProvider>,
      );
      if (confirmedSaves) {
        setDoc('confirmed');
        await act(async () => fireEvent.click(screen.getByRole('button', { name: 'save' })));
      }
      setDoc('next draft');
      view.rerender(
        <DocumentDraftProvider userId="user-a" accountId="account-a">
          <div>Other route</div>
        </DocumentDraftProvider>,
      );
      view.rerender(
        <DocumentDraftProvider userId="user-a" accountId="account-a">
          <MarkdownEditor
            {...props}
            initialContent={confirmedSaves ? 'confirmed' : ''}
            initialRevision={confirmedSaves}
            saveAction={saveAction}
          />
        </DocumentDraftProvider>,
      );
      fireEvent.click(screen.getByRole('button', { name: 'restore' }));
      await act(async () => fireEvent.click(screen.getByRole('button', { name: 'save' })));
      expect(saveAction).toHaveBeenLastCalledWith('doc-a', 'next draft', confirmedSaves);
      expect(screen.getByRole('status').textContent).toBe('saved');
    },
  );
  it.each([
    ['content_too_large', 'tooLarge'],
    ['save_failed', 'error'],
  ] as const)('explains %s and keeps the draft', async (error, message) => {
    renderEditor({ saveAction: vi.fn(async () => ({ success: false as const, error })) });
    setDoc('draft');
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'save' })));
    expect(screen.getByRole('status').textContent).toBe(message);
    expect(docText()).toBe('draft');
  });
  it('restores the original revision and keeps the draft when the server has advanced', async () => {
    const saveAction = vi.fn(async (_id: string, _content: string, expected: number) =>
      expected === 0 ?
        { success: false as const, error: 'conflict_or_unavailable' as const }
      : { success: true as const, revision: 2 },
    );
    const view = render(
      <DocumentDraftProvider userId="user-a" accountId="account-a">
        <MarkdownEditor {...props} saveAction={saveAction} />
      </DocumentDraftProvider>,
    );
    setDoc('session A draft');
    view.rerender(
      <DocumentDraftProvider userId="user-a" accountId="account-a">
        <div>Other route</div>
      </DocumentDraftProvider>,
    );
    view.rerender(
      <DocumentDraftProvider userId="user-a" accountId="account-a">
        <MarkdownEditor
          {...props}
          initialContent="session B saved"
          initialRevision={1}
          saveAction={saveAction}
        />
      </DocumentDraftProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'restore' }));
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'save' })));
    expect(saveAction).toHaveBeenCalledWith('doc-a', 'session A draft', 0);
    expect(screen.getByRole('alert').textContent).toContain('conflict');
    expect(docText()).toBe('session A draft');
  });
  it('does not apply a pending result from document A after opening document B', async () => {
    let finish!: (value: { success: true; revision: number }) => void;
    const saveAction = vi.fn(
      () =>
        new Promise<{ success: true; revision: number }>((resolve) => {
          finish = resolve;
        }),
    );
    const view = render(
      <DocumentDraftProvider userId="user-a" accountId="account-a">
        <MarkdownEditor key="doc-a" {...props} saveAction={saveAction} />
      </DocumentDraftProvider>,
    );
    setDoc('private A');
    fireEvent.click(screen.getByRole('button', { name: 'save' }));
    view.rerender(
      <DocumentDraftProvider userId="user-a" accountId="account-a">
        <MarkdownEditor
          key="doc-b"
          {...props}
          docId="doc-b"
          initialContent="B content"
          saveAction={saveAction}
        />
      </DocumentDraftProvider>,
    );
    await act(async () => finish({ success: true, revision: 1 }));
    expect(docText()).toBe('B content');
    expect(screen.getByRole('status').textContent).toBe('saved');
    expect(saveAction).toHaveBeenCalledTimes(1);
    expect(mocks.push).not.toHaveBeenCalled();
  });
  it('offers explicit restoration after a SPA unmount and remount', () => {
    const saveAction = vi.fn().mockResolvedValue({ success: true, revision: 1 });
    const view = render(
      <DocumentDraftProvider userId="user-a" accountId="account-a">
        <MarkdownEditor {...props} saveAction={saveAction} />
      </DocumentDraftProvider>,
    );
    setDoc('unsaved SPA draft');
    view.rerender(
      <DocumentDraftProvider userId="user-a" accountId="account-a">
        <div>Another route</div>
      </DocumentDraftProvider>,
    );
    view.rerender(
      <DocumentDraftProvider userId="user-a" accountId="account-a">
        <MarkdownEditor {...props} saveAction={saveAction} />
      </DocumentDraftProvider>,
    );
    expect(docText()).toBe('');
    fireEvent.click(screen.getByRole('button', { name: 'restore' }));
    expect(docText()).toBe('unsaved SPA draft');
    expect(saveAction).not.toHaveBeenCalled();
  });
  it('keeps a conflicting draft and suspends subsequent writes', async () => {
    const saveAction = vi
      .fn()
      .mockResolvedValue({ success: false, error: 'conflict_or_unavailable' });
    render(
      <DocumentDraftProvider userId="user-a" accountId="account-a">
        <MarkdownEditor {...props} saveAction={saveAction} />
      </DocumentDraftProvider>,
    );
    setDoc('conflicting draft');
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'save' })));
    expect(screen.getByRole('alert').textContent).toContain('conflict');
    expect(docText()).toBe('conflicting draft');
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'save' })));
    expect(saveAction).toHaveBeenCalledTimes(1);
  });
  it('waits for a successful flush before navigating before debounce', async () => {
    let finish!: (value: { success: true; revision: number }) => void;
    const saveAction = vi.fn(
      () =>
        new Promise<{ success: true; revision: number }>((resolve) => {
          finish = resolve;
        }),
    );
    render(
      <DocumentDraftProvider userId="user-a" accountId="account-a">
        <MarkdownEditor {...props} saveAction={saveAction} />
      </DocumentDraftProvider>,
    );
    setDoc('latest');
    fireEvent.click(screen.getByRole('link', { name: 'Project' }));
    expect(saveAction).toHaveBeenCalledWith('doc-a', 'latest', 0);
    expect(mocks.push).not.toHaveBeenCalled();
    await act(async () => finish({ success: true, revision: 1 }));
    expect(mocks.push).toHaveBeenCalledWith('/dashboard/projects/project');
  });
  it('keeps the editor and content when save is rejected', async () => {
    const saveAction = vi.fn().mockResolvedValue({ error: 'unavailable' });
    render(
      <DocumentDraftProvider userId="user-a" accountId="account-a">
        <MarkdownEditor {...props} saveAction={saveAction} />
      </DocumentDraftProvider>,
    );
    setDoc('retained');
    await act(async () => fireEvent.click(screen.getByRole('link', { name: 'Project' })));
    expect(mocks.push).not.toHaveBeenCalled();
    expect(docText()).toBe('retained');
    expect(screen.getByRole('status').textContent).toBe('error');
  });
});

describe('toolbar and view modes', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
  });
  it('wraps the selection in bold from the toolbar and updates the preview', () => {
    renderEditor();
    setDoc('hello');
    selectAll();
    fireEvent.click(screen.getByRole('button', { name: 'bold' }));
    expect(docText()).toBe('**hello**');
    expect(screen.getByTestId('markdown-preview').querySelector('strong')?.textContent).toBe(
      'hello',
    );
  });
  it('undoes and redoes a toolbar change', () => {
    renderEditor();
    setDoc('text');
    selectAll();
    fireEvent.click(screen.getByRole('button', { name: 'italic' }));
    expect(docText()).toBe('_text_');
    fireEvent.click(screen.getByRole('button', { name: 'undo' }));
    expect(docText()).toBe('text');
    fireEvent.click(screen.getByRole('button', { name: 'redo' }));
    expect(docText()).toBe('_text_');
  });
  it('switches between editor-only, split and preview-only and persists the choice', () => {
    const first = renderEditor();
    expect(document.querySelector('.cm-editor')).not.toBeNull();
    expect(screen.getByTestId('markdown-preview')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'viewPreview' }));
    expect(document.querySelector('.cm-editor')).toBeNull();
    expect(screen.getByTestId('markdown-preview')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'viewEditor' }));
    expect(document.querySelector('.cm-editor')).not.toBeNull();
    expect(screen.queryByTestId('markdown-preview')).toBeNull();
    first.unmount();
    renderEditor();
    expect(screen.getByRole('button', { name: 'viewEditor' }).getAttribute('aria-pressed')).toBe(
      'true',
    );
    expect(screen.queryByTestId('markdown-preview')).toBeNull();
  });
  it('ignores an invalid persisted view mode', () => {
    localStorage.setItem('iroko:doc-editor-view:user-a', 'sideways');
    renderEditor();
    expect(screen.getByRole('button', { name: 'viewSplit' }).getAttribute('aria-pressed')).toBe(
      'true',
    );
  });
  it('is read-only and disables the toolbar when the draft cannot be edited', () => {
    render(
      <DocumentDraftProvider userId="someone-else" accountId="account-a">
        <MarkdownEditor {...props} saveAction={vi.fn()} />
      </DocumentDraftProvider>,
    );
    expect(screen.getByRole('textbox').getAttribute('aria-readonly')).toBe('true');
    expect(screen.getByRole('button', { name: 'bold' }).hasAttribute('disabled')).toBe(true);
  });
  it('shows the localized empty-preview message', () => {
    renderEditor();
    expect(screen.getByTestId('markdown-preview').textContent).toContain('emptyPreview');
  });
});
