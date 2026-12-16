import { useId, useState } from 'react';
import type { KeyboardEvent } from 'react';
import CountryFlag from 'react-country-flag';
import { useLocale, useTranslations } from 'next-intl';
import { Check, ChevronDown, Search } from 'lucide-react';
import { Popover, ScrollArea } from 'radix-ui';

import { countryOptions, filterCountries, resolveCountryCode } from '@/lib/countries';
import type { CountryOption } from '@/lib/countries';
import { cn } from '@/lib/utils';

type CountrySelectProps = {
  name: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
};

/**
 * Searchable country picker that submits an ISO 3166-1 alpha-2 code (or `''`) in a hidden input.
 * Legacy free-text values are resolved by name; an unknown one is submitted as-is so the
 * server can ask the owner to pick from the list.
 */
export function CountrySelect({ name, label, value, onChange }: CountrySelectProps) {
  const t = useTranslations('OrgSettings');
  const locale = useLocale();
  const triggerId = useId();
  const listId = useId();
  const [isOpen, setIsOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);

  const options = countryOptions(locale);
  const code = resolveCountryCode(value, locale);
  const submitted = code ?? value;
  const selectedName = code ? options.find((option) => option.code === code)?.name : value;
  const choices: CountryOption[] = [
    ...(submitted && !query ? [{ code: '', name: t('general_country_none') }] : []),
    ...filterCountries(options, query),
  ];
  const optionId = (index: number) => `${listId}-${index}`;

  function changeOpen(open: boolean) {
    setIsOpen(open);
    setQuery('');
    setActiveIndex(0);
  }

  function select(choice: CountryOption) {
    onChange(choice.code);
    changeOpen(false);
  }

  function handleSearchKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    const last = choices.length - 1;
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setActiveIndex((index) => Math.min(index + 1, last));
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setActiveIndex((index) => Math.max(index - 1, 0));
    } else if (event.key === 'Enter') {
      event.preventDefault();
      const choice = choices[activeIndex];
      if (choice) select(choice);
    }
  }

  return (
    <div className="space-y-1.5">
      <label htmlFor={triggerId} className="text-foreground block text-sm font-semibold">
        {label}
      </label>
      <input type="hidden" name={name} value={submitted} />
      <Popover.Root open={isOpen} onOpenChange={changeOpen}>
        <Popover.Trigger asChild>
          <button
            id={triggerId}
            type="button"
            role="combobox"
            aria-expanded={isOpen}
            aria-controls={isOpen ? listId : undefined}
            aria-haspopup="listbox"
            className="border-border-strong focus-visible:border-primary focus-visible:ring-primary/20 flex h-11 w-full items-center gap-2 rounded-md border bg-transparent px-3 text-left text-sm transition-all outline-none focus-visible:ring-3">
            {code && (
              <CountryFlag
                countryCode={code}
                svg
                aria-hidden="true"
                style={{ width: '1.25em', height: '0.9em', flexShrink: 0 }}
              />
            )}
            <span className={cn('flex-1 truncate', !selectedName && 'text-muted-foreground')}>
              {selectedName || t('general_field_country_placeholder')}
            </span>
            <ChevronDown
              className={cn(
                'text-muted-foreground size-4 transition-transform duration-200',
                isOpen && 'rotate-180',
              )}
              strokeWidth={1.75}
            />
          </button>
        </Popover.Trigger>
        <Popover.Portal>
          <Popover.Content
            align="start"
            sideOffset={4}
            className="bg-popover text-popover-foreground border-border z-50 w-(--radix-popover-trigger-width) overflow-hidden rounded-lg border shadow-lg">
            <div className="border-border flex items-center gap-2 border-b px-3">
              <Search className="text-muted-foreground size-3.5 shrink-0" strokeWidth={1.5} />
              <input
                role="combobox"
                aria-expanded="true"
                aria-controls={listId}
                aria-autocomplete="list"
                aria-activedescendant={choices[activeIndex] ? optionId(activeIndex) : undefined}
                className="placeholder:text-muted-foreground flex h-9 w-full bg-transparent text-sm outline-none"
                placeholder={t('general_country_search')}
                aria-label={t('general_country_search')}
                value={query}
                onChange={(event) => {
                  setQuery(event.target.value);
                  setActiveIndex(0);
                }}
                onKeyDown={handleSearchKeyDown}
              />
            </div>
            <ScrollArea.Root className="h-64">
              <ScrollArea.Viewport className="size-full">
                <div id={listId} role="listbox" aria-label={label} className="py-1">
                  {choices.map((choice, index) => (
                    <div
                      key={choice.code || 'none'}
                      id={optionId(index)}
                      role="option"
                      tabIndex={-1}
                      aria-selected={choice.code === submitted}
                      onClick={() => select(choice)}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter' || event.key === ' ') select(choice);
                      }}
                      onMouseEnter={() => setActiveIndex(index)}
                      className={cn(
                        'flex w-full cursor-pointer items-center gap-2.5 px-3 py-1.5 text-left text-sm',
                        index === activeIndex && 'bg-accent text-accent-foreground',
                      )}>
                      {choice.code ?
                        <CountryFlag
                          countryCode={choice.code}
                          svg
                          aria-hidden="true"
                          style={{ width: '1.4em', height: '1em', flexShrink: 0 }}
                        />
                      : <span className="w-[1.4em] shrink-0" aria-hidden="true" />}
                      <span className="flex-1 truncate">{choice.name}</span>
                      {choice.code === submitted && (
                        <Check className="text-primary size-4" strokeWidth={2} />
                      )}
                    </div>
                  ))}
                </div>
                {choices.length === 0 && (
                  <p role="status" className="text-muted-foreground px-3 py-4 text-center text-sm">
                    {t('general_country_empty')}
                  </p>
                )}
              </ScrollArea.Viewport>
              <ScrollArea.Scrollbar
                orientation="vertical"
                className="border-border/50 flex w-2 touch-none border-l p-0.5 select-none">
                <ScrollArea.Thumb className="bg-border relative flex-1 rounded-full" />
              </ScrollArea.Scrollbar>
            </ScrollArea.Root>
          </Popover.Content>
        </Popover.Portal>
      </Popover.Root>
    </div>
  );
}
