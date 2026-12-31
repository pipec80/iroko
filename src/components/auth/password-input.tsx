'use client';

import { useState } from 'react';
import type { ComponentProps } from 'react';
import { useTranslations } from 'next-intl';
import { Eye, EyeOff, Lock } from 'lucide-react';

import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';

type PasswordInputProps = Omit<ComponentProps<typeof Input>, 'type'> & {
  /** Auth forms show a lock icon; dashboard forms use the plain field with only the toggle. */
  showLockIcon?: boolean;
};

/** Password field with a show/hide toggle, shared by every password input in the app. */
export function PasswordInput({ className, showLockIcon = true, ...props }: PasswordInputProps) {
  const t = useTranslations('Auth');
  const [isVisible, setIsVisible] = useState(false);

  return (
    <div className="relative">
      {showLockIcon && (
        <Lock
          className="text-muted-foreground absolute top-1/2 left-3 size-3.75 -translate-y-1/2"
          strokeWidth={1.5}
        />
      )}
      <Input
        className={cn(showLockIcon ? 'h-11 px-10' : 'pr-10', className)}
        type={isVisible ? 'text' : 'password'}
        {...props}
      />
      <button
        type="button"
        onClick={() => setIsVisible((visible) => !visible)}
        aria-label={isVisible ? t('hide_password') : t('show_password')}
        className="text-muted-foreground hover:text-foreground absolute top-1/2 right-1.5 flex size-7 -translate-y-1/2 items-center justify-center rounded-sm transition-colors">
        {isVisible ?
          <EyeOff className="size-3.75" strokeWidth={1.5} />
        : <Eye className="size-3.75" strokeWidth={1.5} />}
      </button>
    </div>
  );
}
