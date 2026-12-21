/**
 * Test helper that narrows `T | null | undefined` to `T` and fails loudly with
 * a descriptive message instead of relying on a non-null assertion.
 */
export function must<T>(value: T | null | undefined, message = 'expected value to be defined'): T {
  if (value === null || value === undefined) throw new Error(message);
  return value;
}
