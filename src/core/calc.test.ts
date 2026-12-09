import { describe, expect, it } from 'vitest';
import { calculate, formatResult } from './calc';

describe('calc', () => {
  it('basic', () => {
    expect(calculate('1+2*3')).toBe(7);
    expect(calculate('(1+2)*3')).toBe(9);
    expect(calculate('2^10')).toBe(1024);
    expect(calculate('2^3^2')).toBe(512);
    expect(calculate('-3+5')).toBe(2);
    expect(calculate('10 ÷ 4')).toBe(2.5);
    expect(calculate('3×4')).toBe(12);
    expect(calculate('1,200*3')).toBe(3600);
    expect(calculate('50%*200')).toBe(100);
    expect(calculate('7%3')).toBe(1);
    expect(calculate('0.1+0.2')).toBeCloseTo(0.3);
  });
  it('rejects', () => {
    expect(calculate('42')).toBeNull();
    expect(calculate('abc')).toBeNull();
    expect(calculate('1+')).toBeNull();
    expect(calculate('1/0')).toBeNull();
    expect(calculate('alert(1)')).toBeNull();
    expect(calculate('(1+2')).toBeNull();
  });
  it('format', () => {
    expect(formatResult(0.1 + 0.2)).toBe('0.3');
    expect(formatResult(1234567.5)).toBe('1,234,567.5');
    expect(formatResult(-1000)).toBe('-1,000');
  });
});
