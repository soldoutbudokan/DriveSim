import { describe, expect, it } from 'vitest';

// every source file as text (Vite resolves the glob)
const sources = (import.meta as unknown as { glob(p: string, o: object): Record<string, string> }).glob('../src/**/*.ts', { query: '?raw', import: 'default', eager: true });

/** Text of the first argument of a call whose "(" is at i. */
function firstArg(s: string, i: number): string {
  let depth = 0;
  for (let k = i; k < s.length; k++) {
    if (s[k] === '(') depth++;
    else if (s[k] === ')') depth--;
    else if (s[k] === ',' && depth === 1) return s.slice(i + 1, k);
  }
  return '';
}

describe('shader sources', () => {
  // GLSL leaves pow(x < 0, y) undefined. Apple's Metal returns NaN there, which
  // once turned every downtown road black on Macs while other GPUs looked fine.
  it('never raise a possibly negative value with pow()', () => {
    const bad: string[] = [];
    expect(Object.keys(sources).length).toBeGreaterThan(100);
    for (const [f, s] of Object.entries(sources)) {
      for (const m of s.matchAll(/(?<![.\w])pow\(/g)) {
        const a = firstArg(s, m.index + 3).trim();
        if (/(^|[^e\d.])-/.test(a.replace(/\/\*.*?\*\//g, '')) && !/^\s*(max|clamp|saturate|abs)\s*\(/.test(a) && !/^1\.0 \+ gg - 2\.0 \* g \* mu$/.test(a)) bad.push(`${f}: pow(${a}, …)`);
      }
    }
    expect(bad).toEqual([]);
  });
});
