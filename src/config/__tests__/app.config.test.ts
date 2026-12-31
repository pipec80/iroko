import { describe, it, expect, vi } from 'vitest';
import { appConfig } from '../app.config';

describe('appConfig', () => {
  it('excludes the deferred Projects/editor and Robot modules from the MVP', () => {
    expect(appConfig.features.projects).toBe(false);
    expect(appConfig.features.verticals.robot).toBe(false);
  });

  it.each([
    ['true', 'false', true, false],
    ['false', 'true', false, true],
    ['true', 'true', true, true],
  ] as const)(
    'configures Projects and Robot independently (%s, %s)',
    async (projects, robot, expectedProjects, expectedRobot) => {
      vi.stubEnv('NEXT_PUBLIC_PROJECTS_ENABLED', projects);
      vi.stubEnv('NEXT_PUBLIC_ROBOT_ENABLED', robot);
      vi.resetModules();
      try {
        const { appConfig: configuredApp } = await import('../app.config');
        expect(configuredApp.features.projects).toBe(expectedProjects);
        expect(configuredApp.features.verticals.robot).toBe(expectedRobot);
      } finally {
        vi.unstubAllEnvs();
        vi.resetModules();
      }
    },
  );
  it.each([
    ['false', false],
    ['true', true],
  ])('follows the payments switch derived at build time (%s)', async (value, expected) => {
    vi.stubEnv('NEXT_PUBLIC_BILLING_ENABLED', value);
    vi.resetModules();
    try {
      expect((await import('../app.config')).appConfig.features.billing).toBe(expected);
    } finally {
      vi.unstubAllEnvs();
      vi.resetModules();
    }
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
