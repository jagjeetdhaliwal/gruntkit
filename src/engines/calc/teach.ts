// Practice sheets for children: times tables to print and arithmetic worksheets with
// an answer key. Worksheets are random but repeatable: the same seed gives the same sheet.
import type { Engine } from '../../registry.ts';
import { randomSource } from '../design/util.ts';
import { need } from './util.ts';

function readTables(text: string): number[] {
  const out: number[] = [];
  for (const part of String(text).split(/[\s,;]+/).filter(Boolean)) {
    const range = /^(\d+)\s*(?:-|to|\.\.)\s*(\d+)$/.exec(part);
    if (range) {
      const [from, to] = [Number(range[1]), Number(range[2])];
      need(from <= to, `"${part}" runs backwards; write the smaller number first`);
      need(to - from <= 100, 'At most 100 tables at a time');
      for (let n = from; n <= to; n++) out.push(n);
    } else {
      need(/^-?\d+(\.\d+)?$/.test(part), `"${part}" is not a number or a range such as 2-12`);
      out.push(Number(part));
    }
  }
  need(out.length > 0, 'Give a table such as 7, a list such as 2, 5, 10 or a range such as 1-12');
  need(out.length <= 100, 'At most 100 tables at a time');
  need(out.every((n) => Math.abs(n) <= 1_000_000), 'Tables are limited to numbers up to 1,000,000');
  return [...new Set(out)];
}

const fmt = (n: number) => String(Number(n.toPrecision(12)));

export const multiplicationTable: Engine = {
  id: 'calc-multiplication-table',
  params: {
    tables: { type: 'string', default: '1-12', description: 'Which tables: one number (7), a list (2, 5, 10) or a range (1-12).' },
    from: { type: 'number', default: 1, description: 'Multiply from this number.' },
    to: { type: 'number', default: 12, description: 'Multiply up to this number (at most 100 rows).' },
    layout: { type: 'enum', values: ['list', 'grid'], default: 'list', description: 'list writes each table as 7 × 1 = 7 lines; grid draws one square chart with the tables down the side.' },
  },
  run({ tables: tablesText, from, to, layout }) {
    need(Number.isInteger(from) && Number.isInteger(to), '"from" and "to" must be whole numbers');
    need(to >= from, '"to" must be at least "from"');
    need(to - from < 100, 'At most 100 rows per table');
    need(Math.abs(from) <= 1_000_000 && Math.abs(to) <= 1_000_000, '"from" and "to" are limited to ±1,000,000');
    const tables = readTables(tablesText);
    const multipliers = Array.from({ length: to - from + 1 }, (_, i) => from + i);
    const rows = tables.map((t) => ({ table: t, products: multipliers.map((m) => Number((t * m).toPrecision(12))) }));
    let text: string;
    if (layout === 'grid') {
      const width = Math.max(...rows.flatMap((r) => r.products.map((p) => fmt(p).length)), ...multipliers.map((m) => String(m).length), ...tables.map((t) => fmt(t).length + 0)) + 1;
      const pad = (s: string) => s.padStart(width);
      const header = `${pad('×')} |${multipliers.map((m) => pad(String(m))).join('')}`;
      text = [header, '-'.repeat(header.length), ...rows.map((r) => `${pad(fmt(r.table))} |${r.products.map((p) => pad(fmt(p))).join('')}`)].join('\n');
    } else {
      text = rows.map((r) => {
        const width = Math.max(...multipliers.map((m) => String(m).length));
        return [`${fmt(r.table)} times table`, ...multipliers.map((m, i) => `${fmt(r.table)} × ${String(m).padStart(width)} = ${fmt(r.products[i]!)}`)].join('\n');
      }).join('\n\n');
    }
    return { text, data: { tables: rows.map((r) => ({ table: r.table, products: r.products })), multipliers } };
  },
};

const OPERATIONS = ['add', 'subtract', 'multiply', 'divide', 'mixed'] as const;
const SIGN = { add: '+', subtract: '−', multiply: '×', divide: '÷' } as const;

export const mathWorksheet: Engine = {
  id: 'calc-math-worksheet',
  params: {
    operation: { type: 'enum', values: OPERATIONS, default: 'add', description: 'Kind of sums: add, subtract, multiply, divide or a mix of all four.' },
    count: { type: 'number', default: 50, description: 'How many questions, 1 to 500.' },
    min: { type: 'number', default: 1, description: 'Smallest number to use.' },
    max: { type: 'number', default: 20, description: 'Largest number to use (for divide, the largest divisor and answer).' },
    negatives: { type: 'boolean', default: false, description: 'Allow subtraction answers below zero; otherwise the larger number comes first.' },
    columns: { type: 'number', default: 2, description: 'Questions per line on the sheet, 1 to 6.' },
    seed: { type: 'string', default: '', description: 'Any text; the same seed and settings always give the same sheet. Empty picks a random seed, which is reported.' },
  },
  run({ operation, count, min, max, negatives, columns, seed }) {
    need(Number.isInteger(count) && count >= 1 && count <= 500, '"count" must be a whole number from 1 to 500');
    need(Number.isInteger(min) && Number.isInteger(max), '"min" and "max" must be whole numbers');
    need(max >= min, '"max" must be at least "min"');
    need(Math.abs(min) <= 1_000_000 && Math.abs(max) <= 1_000_000, '"min" and "max" are limited to ±1,000,000');
    need(Number.isInteger(columns) && columns >= 1 && columns <= 6, '"columns" must be a whole number from 1 to 6');
    if (operation === 'divide' || operation === 'mixed') need(max >= 1, 'Division needs "max" of at least 1, so there is a divisor other than 0');
    let used = String(seed);
    if (used === '') {
      const random = randomSource('');
      used = Array.from({ length: 8 }, () => 'abcdefghijkmnpqrstuvwxyz23456789'[Math.floor(random() * 32)]).join('');
    }
    const random = randomSource(used);
    const pick = (lo: number, hi: number) => lo + Math.floor(random() * (hi - lo + 1));
    const questions: { question: string; answer: number }[] = [];
    for (let i = 0; i < count; i++) {
      const op = operation === 'mixed' ? (['add', 'subtract', 'multiply', 'divide'] as const)[Math.floor(random() * 4)]! : operation as keyof typeof SIGN;
      let a = pick(min, max);
      let b = pick(min, max);
      let answer: number;
      if (op === 'add') answer = a + b;
      else if (op === 'subtract') {
        if (!negatives && b > a) [a, b] = [b, a];
        answer = a - b;
      } else if (op === 'multiply') answer = a * b;
      else {
        // Whole-number answers: pick the divisor and the answer, then multiply.
        const divisor = pick(Math.max(1, min), max);
        answer = pick(Math.max(0, min), max);
        a = divisor * answer;
        b = divisor;
      }
      const show = (n: number) => (n < 0 ? `(${n})` : String(n));
      questions.push({ question: `${show(a)} ${SIGN[op]} ${show(b)} =`, answer });
    }
    const numberWidth = String(count).length;
    const cell = (i: number, withAnswer: boolean) => `${String(i + 1).padStart(numberWidth)}. ${questions[i]!.question} ${withAnswer ? questions[i]!.answer : '____'}`;
    const width = Math.max(...questions.map((_, i) => cell(i, false).length, 0)) + 4;
    const sheet = (withAnswer: boolean) => {
      const lines: string[] = [];
      for (let i = 0; i < questions.length; i += columns) {
        lines.push(questions.slice(i, i + columns).map((_, j) => cell(i + j, withAnswer).padEnd(j === columns - 1 ? 0 : width)).join('').trimEnd());
      }
      return lines.join('\n');
    };
    const title = { add: 'Addition', subtract: 'Subtraction', multiply: 'Multiplication', divide: 'Division', mixed: 'Mixed practice' }[operation as (typeof OPERATIONS)[number]];
    return {
      text: `${title}: ${count} question${count === 1 ? '' : 's'}, numbers ${min} to ${max}\nName: ____________  Date: ________  Score: ___ / ${count}\n\n${sheet(false)}\n\nAnswers\n\n${sheet(true)}\n\nSeed: ${used}`,
      data: { questions, seed: used },
    };
  },
};
