import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { ContactForm } from '../contact-form';

const { submit } = vi.hoisted(() => ({ submit: vi.fn() }));
vi.mock('../actions', () => ({ submitContactForm: submit }));
vi.mock('next-intl', () => ({ useTranslations: () => (key: string) => key }));

function fillContactForm() {
  fireEvent.change(screen.getByLabelText('form_name_label'), { target: { value: 'Ada' } });
  fireEvent.change(screen.getByLabelText('form_email_label'), {
    target: { value: 'ada@example.com' },
  });
  fireEvent.change(screen.getByLabelText('form_message_label'), { target: { value: 'Hola' } });
}

describe('ContactForm', () => {
  it('associates validation feedback only with the field in error and preserves the draft', async () => {
    submit.mockResolvedValue({ fieldErrors: { email: ['invalid_email_format'] } });
    render(<ContactForm />);
    fillContactForm();
    fireEvent.click(screen.getByRole('button', { name: 'form_submit' }));

    const feedback = await screen.findByText('error_invalid_email_format');
    const email = screen.getByLabelText<HTMLInputElement>('form_email_label');
    const name = screen.getByLabelText<HTMLInputElement>('form_name_label');
    expect(email.getAttribute('aria-invalid')).toBe('true');
    expect(email.getAttribute('aria-describedby')).toBe(feedback.id);
    await waitFor(() => expect(document.activeElement).toBe(email));
    expect(name.getAttribute('aria-invalid')).not.toBe('true');
    expect(name.value).toBe('Ada');
    expect(email.value).toBe('ada@example.com');
  });

  it('reports send failure globally and clears the draft after a successful retry', async () => {
    submit.mockResolvedValueOnce({ error: 'send_failed' }).mockResolvedValueOnce({ success: true });
    render(<ContactForm />);
    fillContactForm();
    fireEvent.click(screen.getByRole('button', { name: 'form_submit' }));

    expect((await screen.findByRole('alert')).textContent).toBe('error_generic');
    const name = screen.getByLabelText<HTMLInputElement>('form_name_label');
    expect(name.getAttribute('aria-invalid')).not.toBe('true');
    expect(name.value).toBe('Ada');

    fireEvent.click(screen.getByRole('button', { name: 'form_submit' }));
    expect((await screen.findByRole('status')).textContent).toBe('form_success');
    expect(name.value).toBe('');
  });

  it('announces the rate limit and preserves the draft', async () => {
    submit.mockResolvedValueOnce({ error: 'rate_limited' });
    render(<ContactForm />);
    fillContactForm();
    fireEvent.click(screen.getByRole('button', { name: 'form_submit' }));

    expect((await screen.findByRole('alert')).textContent).toBe('error_rate_limited');
    expect(screen.getByLabelText<HTMLInputElement>('form_email_label').value).toBe(
      'ada@example.com',
    );
  });
});
