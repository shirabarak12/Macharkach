import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';

it('no screen text has a slash form such as "מסכים/ה"', () => {
  const found: string[] = [];
  for (const dir of ['src', 'shared', 'server']) {
    for (const name of readdirSync(dir, { recursive: true, encoding: 'utf8' })) {
      if (!/\.tsx?$/.test(name) || name.includes('.test.')) continue;
      readFileSync(join(dir, name), 'utf8')
        .split('\n')
        .forEach((line, i) => /[א-ת]\/[א-ת]/.test(line) && found.push(`${dir}/${name}:${i + 1}`));
    }
  }
  expect(found).toEqual([]);
});
