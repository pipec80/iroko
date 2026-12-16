import { describe, expect, it } from 'vitest';

import { homeIconWash, productModules } from '../product-modules';

describe('productModules home cards', () => {
  it('should not paint any home icon with ink, which disappears on the dark theme', () => {
    const colors = productModules.flatMap((module) => (module.home ? [module.home.color] : []));

    expect(colors.length).toBeGreaterThan(0);
    expect(colors).not.toContain('var(--color-ink)');
  });

  it('should give the Robot card the palette green', () => {
    const robot = productModules.find((module) => module.id === 'robot');

    expect(robot?.home?.color).toBe('var(--color-success)');
  });
});

describe('homeIconWash', () => {
  it('should tint a CSS variable color with color-mix instead of a hex alpha suffix', () => {
    expect(homeIconWash('var(--color-cobalt)')).toBe(
      'color-mix(in srgb, var(--color-cobalt) 10%, transparent)',
    );
  });
});
