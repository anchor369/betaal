import { describe, it, expect } from 'vitest';
import * as fc from 'fast-check';

describe('sanity', () => {
  it('arithmetic works', () => {
    expect(1 + 1).toBe(2);
  });

  it('fast-check is importable and functional', () => {
    // Property: addition of two non-negative integers is non-negative
    fc.assert(
      fc.property(fc.nat(), fc.nat(), (a, b) => a + b >= 0),
    );
  });
});
