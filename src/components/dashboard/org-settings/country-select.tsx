import { useId, useState } from 'react';
import CountryFlag from 'react-country-flag';
import { useLocale, useTranslations } from 'next-intl';
import { Check, ChevronDown, Search } from 'lucide-react';
import { Popover, ScrollArea } from 'radix-ui';

import { countryOptions, filterCountries, isCountryCode } from '@/lib/countries';
import { cn } from '@/lib/utils';

type CountrySelectProps = {
  name: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
};

/** Searchable country picker; submits the ISO 3166-1 alpha-2 code in a hidden input. */
export function CountrySelect({ name, label, value, onChange }: CountrySelectProps) {
  const t = useTranslations('OrgSettings');
  const locale = useLocale();
  const labelId = useId();
  const listId = useId();
  const [isOpen, setIsOpen] = useState(false);
  const [query, setQuery] = useState('');

  const options = countryOptions(locale);
  const visible = filterCountries(options, query);
  const hasCode = isCountryCode(value);
  const selectedName = hasCode ? options.find((option) => option.code === value)?.name : value;

  function select(code: string) {
    onChange(code);
    setIsOpen(false);
    setQuery('');
  }

  return (
    <div className="space-y-1.5">
      <span id={labelId} className="text-foreground block text-sm font-semibold">
        {label}
      </span>
      <input type="hidden" name={name} value={value} />
      <Popover.Root open={isOpen} onOpenChange={setIsOpen}>
        <Popover.Trigger asChild>
          <button
            type="button"
            role="combobox"
            aria-labelledby={labelId}
            aria-expanded={isOpen}
            aria-controls={listId}
            className="border-border-strong focus-visible:border-primary focus-visible:ring-primary/20 flex h-11 w-full items-center gap-2 rounded-md border bg-transparent px-3 text-left text-sm transition-all outline-none focus-visible:ring-3">
            {hasCode && (
              <CountryFlag
                countryCode={value}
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
                className="placeholder:text-muted-foreground flex h-9 w-full bg-transparent text-sm outline-none"
                placeholder={t('general_country_search')}
                aria-label={t('general_country_search')}
                value={query}
                onChange={(event) => setQuery(event.target.value)}
              />
            </div>
            <ScrollArea.Root className="h-64">
              <ScrollArea.Viewport className="size-full">
                <div id={listId} role="listbox" aria-labelledby={labelId} className="py-1">
                  {visible.map((option) => (
                    <button
                      key={option.code}
                      type="button"
                      role="option"
                      aria-selected={option.code === value}
                      onClick={() => select(option.code)}
                      className="hover:bg-accent hover:text-accent-foreground flex w-full items-center gap-2.5 px-3 py-1.5 text-left text-sm">
                      <CountryFlag
                        countryCode={option.code}
                        svg
                        aria-hidden="true"
                        style={{ width: '1.4em', height: '1em', flexShrink: 0 }}
                      />
                      <span className="flex-1 truncate">{option.name}</span>
                      {option.code === value && (
                        <Check className="text-primary size-4" strokeWidth={2} />
                      )}
                    </button>
                  ))}
                  {visible.length === 0 && (
                    <p className="text-muted-foreground px-3 py-4 text-center text-sm">
                      {t('general_country_empty')}
                    </p>
                  )}
                </div>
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
