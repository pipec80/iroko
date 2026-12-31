import { act, fireEvent, within } from '@testing-library/react';
import { usePathname } from 'next/navigation';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import GlobalError from '../global-error';

vi.mock('@sentry/nextjs', () => ({ captureException: vi.fn() }));
vi.mock('next/font/local', () => ({ default: () => ({ variable: 'fixture-geist' }) }));
vi.mock('next/navigation', () => ({ usePathname: vi.fn() }));

describe('GlobalError', () => {
  beforeEach(() => {
    vi.mocked(usePathname).mockReturnValue('/es/dashboard');
  });

  it('offers a retry without exposing private error details', () => {
    const retry = vi.fn();
    const frame = document.createElement('iframe');
    document.body.append(frame);
    const errorDocument = frame.contentDocument;
    if (!errorDocument) throw new Error('Could not create the error document');
    const root = createRoot(errorDocument);
    act(() =>
      root.render(<GlobalError error={new Error('private database detail')} retry={retry} />),
    );

    try {
      const page = within(errorDocument.body);
      expect(page.queryByText(/private database detail/i)).toBeNull();
      fireEvent.click(page.getByRole('button', { name: /reintentar/i }));
      expect(retry).toHaveBeenCalledOnce();
    } finally {
      act(() => root.unmount());
      frame.remove();
    }
  });

  it.each([
    ['/es/dashboard', 'es', 'Reintentar'],
    ['/en/dashboard', 'en', 'Try again'],
    ['/pt/dashboard', 'pt', 'Tentar novamente'],
    ['/fr/dashboard', 'fr', 'Réessayer'],
    ['/unrecognized', 'es', 'Reintentar'],
  ])('renders localized recovery for %s without a locale provider', (path, locale, retry) => {
    vi.mocked(usePathname).mockReturnValue(path);
    const markup = renderToStaticMarkup(
      <GlobalError error={new Error('unexpected')} retry={vi.fn()} />,
    );
    const document = new DOMParser().parseFromString(markup, 'text/html');

    expect(document.documentElement.lang).toBe(locale);
    expect(document.documentElement.classList.contains('fixture-geist')).toBe(true);
    expect(document.querySelector('button')?.textContent).toBe(retry);
  });
});
