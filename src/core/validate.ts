import { LIMITS } from './limits';

export class ValidationError extends Error {}

// 제어문자(탭 제외) — 명세: 앞뒤 공백·제어문자 금지
const CONTROL = new RegExp('[\\u0000-\\u0008\\u000A-\\u001F\\u007F\\u2028\\u2029]');

/** 빈 제목은 '제목 없음'으로 저장한다(에디터 placeholder와 같은 동작). */
export function normalizeNoteTitle(raw: string): string {
  const t = raw.replace(/[\r\n]+/g, ' ').trim();
  if (t.length === 0) return '';
  if (CONTROL.test(t)) throw new ValidationError('제목에 제어 문자를 쓸 수 없습니다.');
  return t.slice(0, LIMITS.NOTE_TITLE_MAX);
}

export function validateName(raw: string, what: string): string {
  const t = raw.trim();
  if (t.length < LIMITS.NAME_MIN) throw new ValidationError(`${what} 이름을 입력하세요.`);
  if (t.length > LIMITS.NAME_MAX) throw new ValidationError(`${what} 이름은 ${LIMITS.NAME_MAX}자 이하여야 합니다.`);
  if (CONTROL.test(t)) throw new ValidationError(`${what} 이름에 제어 문자를 쓸 수 없습니다.`);
  return t;
}

export function validateTagName(raw: string): string {
  const t = validateName(raw, '태그');
  if (t.includes(',')) throw new ValidationError('태그 이름에는 쉼표를 쓸 수 없습니다.');
  return t;
}

/** 계정 안에서 대소문자를 무시하고 고유해야 한다. */
export function assertUniqueName(name: string, existing: { name: string; guid: string }[], selfGuid?: string, what = '이름') {
  const lower = name.toLocaleLowerCase();
  if (existing.some((e) => e.guid !== selfGuid && e.name.toLocaleLowerCase() === lower)) {
    throw new ValidationError(`같은 ${what}이(가) 이미 있습니다.`);
  }
}
