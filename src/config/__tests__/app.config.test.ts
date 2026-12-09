import { describe, it, expect } from 'vitest';
import { appConfig } from '../app.config';

describe('appConfig', () => {
  it('enables Projects and the Robot vertical in the shared configuration', () => {
    expect(appConfig.features.projects).toBe(true);
    expect(appConfig.features.verticals.robot).toBe(true);
  });
  it('has a non-empty name and brand', () => {
    expect(appConfig.name.length).toBeGreaterThan(0);
    expect(appConfig.brand.length).toBeGreaterThan(0);
  });

  it('has a valid support email', () => {
    expect(appConfig.supportEmail).toMatch(/@/);
  });

  it('defaultLocale is included in locales', () => {
    expect(appConfig.locales).toContain(appConfig.defaultLocale);
  });

  it('feature toggles are booleans', () => {
    expect(typeof appConfig.features.billing).toBe('boolean');
    expect(typeof appConfig.features.projects).toBe('boolean');
    expect(typeof appConfig.features.members).toBe('boolean');
    expect(typeof appConfig.features.activityLog).toBe('boolean');
    expect(typeof appConfig.features.cookieConsent).toBe('boolean');
    expect(typeof appConfig.features.analytics).toBe('boolean');
    expect(typeof appConfig.features.onboarding).toBe('boolean');
    expect(typeof appConfig.features.verticals.robot).toBe('boolean');
  });

  it('theme vars are CSS variable references', () => {
    expect(appConfig.theme.primaryColor).toMatch(/^var\(--/);
    expect(appConfig.theme.accentColor).toMatch(/^var\(--/);
  });
});
