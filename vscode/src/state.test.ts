import { describe, expect, it } from 'vitest';
import { readiness } from './state';

describe('readiness', () => {
  it.each([
    [{ trusted: false, contentMappersEnabled: false, ts7Enabled: false }, 'untrusted'],
    [{ trusted: true, contentMappersEnabled: false, ts7Enabled: false }, 'mappers-disabled'],
    [{ trusted: true, contentMappersEnabled: true, ts7Enabled: false }, 'ts7-off'],
    [{ trusted: true, contentMappersEnabled: true, ts7Enabled: true }, 'ready'],
  ] as const)('ordersTheBlockingConditions %o', (conditions, expected) => {
    expect(readiness(conditions)).toBe(expected);
  });
});
