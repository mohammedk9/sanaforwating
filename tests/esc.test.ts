import { describe, expect, it } from 'vitest';
import { esc } from '../src/ui/dom.ts';

describe('esc', () => {
  it('يُهرب وسوم HTML والاقتباس الأحادي والمزدوج', () => {
    expect(esc('<img src=x onerror="alert(1)">')).toBe('&lt;img src=x onerror=&quot;alert(1)&quot;&gt;');
    expect(esc("a'b")).toBe('a&#39;b');
    expect(esc('أ & ب')).toBe('أ &amp; ب');
  });

  it('يبقي النص العادي كما هو ويتعامل مع null/undefined', () => {
    expect(esc('لاعب سَنا 12')).toBe('لاعب سَنا 12');
    expect(esc(null)).toBe('');
    expect(esc(undefined)).toBe('');
    expect(esc(42)).toBe('42');
  });
});
