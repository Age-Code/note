import { expect, test } from 'vitest';
import { isEmail, parseRecipients } from './sendNote';

test('메일 받는 사람 나누기', () => {
  expect(parseRecipients(' A@x.com, b@y.com; a@x.com\nc@z.org ')).toEqual(['a@x.com', 'b@y.com', 'c@z.org']);
  expect(isEmail('a@x.com')).toBe(true);
  expect(isEmail('a@x')).toBe(false);
  expect(isEmail('a b@x.com')).toBe(false);
});
