import { describe, expect, it } from 'vitest';
import { escapeCell } from './csv';

describe('escapeCell', () => {
  it('quotes commas, quotes and line breaks', () => {
    expect(escapeCell('a,b')).toBe('"a,b"');
    expect(escapeCell('say "hi"')).toBe('"say ""hi"""');
    expect(escapeCell('line\nbreak')).toBe('"line\nbreak"');
  });

  it('defuses text that would run as a spreadsheet formula', () => {
    expect(escapeCell('=HYPERLINK("https://evil","x")')).toBe(`"'=HYPERLINK(""https://evil"",""x"")"`);
    expect(escapeCell('+1+1')).toBe("'+1+1");
    expect(escapeCell('@SUM(A1)')).toBe("'@SUM(A1)");
    expect(escapeCell('-2+3')).toBe("'-2+3");
    expect(escapeCell('\tcmd')).toBe("'\tcmd");
  });

  it('leaves numbers, plain numeric text, dates and empty values alone', () => {
    expect(escapeCell(-5)).toBe('-5');
    expect(escapeCell('-5')).toBe('-5');
    expect(escapeCell('12.5')).toBe('12.5');
    expect(escapeCell(null)).toBe('');
    expect(escapeCell(new Date('2026-12-09T00:00:00Z'))).toBe('2026-12-09T00:00:00.000Z');
    expect(escapeCell('Basil chicken')).toBe('Basil chicken');
  });
});
