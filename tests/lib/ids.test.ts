import { describe, expect, test } from 'vitest';
import { newId, randomToken } from '../../src/lib/ids.js';

describe('newId', () => {
  test('has prefix and 12 lowercase base32 chars', () => {
    expect(newId('usr')).toMatch(/^usr_[a-km-np-z2-9]{12}$/);
  });

  test('is practically unique', () => {
    const ids = new Set(Array.from({ length: 5000 }, () => newId('evt')));
    expect(ids.size).toBe(5000);
  });

  test('randomToken honours custom alphabet and length', () => {
    expect(randomToken(8, 'AB')).toMatch(/^[AB]{8}$/);
  });
});
