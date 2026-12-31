import { describe, expect, it } from 'vitest';
import { findTarget, matchNote, parseQuery, resolveDate, tokenize } from './search';
import type { Note } from './types';

const NOW = new Date(2026, 11, 5, 12).getTime(); // 2026-12-05 (토)
const DAY = 86_400_000;
const base: Note = {
  guid: 'n', notebookGuid: 'work', title: '주간 회의록', content: null,
  contentText: '예산 검토와 Evernote 이전 계획', contentHash: '', contentLength: 0,
  created: NOW - 3 * DAY, updated: NOW - DAY, deleted: null, active: true,
  tagGuids: ['t1'], attributes: {}, hasTodo: true, hasCheckedTodo: false, hasUncheckedTodo: true, usn: 0, dirty: false,
};
const ctx = {
  now: NOW,
  notebookName: (g: string) => ({ work: '업무', home: '집' })[g] ?? '',
  notebookStack: (g: string) => (g === 'work' ? '회사' : null),
  tagName: (g: string) => ({ t1: '회의', t2: '완료' })[g] ?? '',
};
const m = (q: string, n: Partial<Note> = {}) => matchNote(parseQuery(q), { ...base, ...n }, ctx);

describe('검색 문법', () => {
  it('따옴표 안 공백을 유지한다', () => {
    expect(tokenize('notebook:"내 업무" 회의')).toEqual(['notebook:"내 업무"', '회의']);
  });
  it('단어는 모두 포함(AND), 대소문자 무시', () => {
    expect(m('예산 evernote')).toBe(true);
    expect(m('예산 여행')).toBe(false);
  });
  it('구절·접두어·제외', () => {
    expect(m('"이전 계획"')).toBe(true);
    expect(m('"계획 이전"')).toBe(false);
    expect(m('Ever*')).toBe(true);
    expect(m('-예산')).toBe(false);
  });
  it('any: 는 OR', () => {
    expect(m('any: 여행 예산')).toBe(true);
    expect(m('any: 여행 휴가')).toBe(false);
  });
  it('intitle / notebook / stack / tag', () => {
    expect(m('intitle:회의')).toBe(true);
    expect(m('intitle:예산')).toBe(false);
    expect(m('notebook:업무')).toBe(true);
    expect(m('notebook:집')).toBe(false);
    expect(m('stack:회사')).toBe(true);
    expect(m('tag:회의 -tag:완료')).toBe(true);
    expect(m('tag:*')).toBe(true);
    expect(m('-tag:*')).toBe(false);
  });
  it('created / updated 상대·절대 날짜', () => {
    expect(m('created:day-2')).toBe(false);
    expect(m('created:day-3')).toBe(true);
    expect(m('updated:day-1')).toBe(true);
    expect(m('created:20261201')).toBe(true);
    expect(m('created:20261203')).toBe(false);
    expect(resolveDate('month', NOW)).toBe(new Date(2026, 11, 1).getTime());
  });
  it('todo:', () => {
    expect(m('todo:false')).toBe(true);
    expect(m('todo:true')).toBe(false);
    expect(m('todo:*')).toBe(true);
  });
  it('resource: 와 파일 이름', () => {
    const resources = [{ hash: '0'.repeat(32), mime: 'image/png', size: 1, fileName: '영수증.png' }, { hash: '1'.repeat(32), mime: 'application/pdf', size: 1, fileName: 'a.pdf' }];
    expect(m('resource:image/*', { resources })).toBe(true);
    expect(m('resource:application/pdf', { resources })).toBe(true);
    expect(m('resource:audio/*', { resources })).toBe(false);
    expect(m('-resource:image/*', { resources })).toBe(false);
    expect(m('resource:image/*')).toBe(false);
    expect(m('영수증', { resources })).toBe(true);
  });
  it('괄호·OR·NOT', () => {
    expect(m('(여행 OR 예산) 회의록')).toBe(true);
    expect(m('(여행 OR 휴가) 회의록')).toBe(false);
    expect(m('여행 OR 예산')).toBe(true);
    expect(m('예산 AND 계획')).toBe(true);
    expect(m('NOT 예산')).toBe(false);
    expect(m('-(여행 OR 예산)')).toBe(false);
    expect(m('-(여행 OR 휴가)')).toBe(true);
    expect(m('notebook:업무 NOT (todo:true OR tag:완료)')).toBe(true);
    expect(m('notebook:업무 NOT (todo:false OR tag:완료)')).toBe(false);
    expect(m('((예산')).toBe(true); // 닫히지 않은 괄호
    expect(m('함수() 예산')).toBe(false); // 낱말 속 괄호는 글자
    expect(tokenize('-(a "b c") 함수()')).toEqual(['-', '(', 'a', '"b c"', ')', '함수()']);
    expect(m('any: 여행 (휴가 OR 예산)')).toBe(true);
    expect(parseQuery('(회의 OR -tag:x) 예산').terms.map((t) => t.value)).toEqual(['회의', 'x', '예산']);
  });
});

describe('첨부에서 뽑은 글 (AI 글자 인식·받아쓰기)', () => {
  const res = [{ hash: 'a'.repeat(32), mime: 'image/png', size: 1, fileName: 'r.png' }];
  it('단어 검색이 첨부 글자까지 본다', () => {
    const c2 = { ...ctx, attachmentText: (h: string) => (h === 'a'.repeat(32) ? '스타벅스 영수증 4,500원' : undefined) };
    expect(matchNote(parseQuery('영수증'), { ...base, resources: res }, c2)).toBe(true);
    expect(matchNote(parseQuery('영수증'), { ...base, resources: res }, ctx)).toBe(false);
    expect(matchNote(parseQuery('-영수증'), { ...base, resources: res }, c2)).toBe(false);
  });
});

describe('검색 결과에서 찾아갈 글', () => {
  const p = (...content: object[]) => ({ type: 'paragraph', content });
  const t = (text: string) => ({ type: 'text', text });
  const body = { type: 'doc', content: [p(t('제주 '), t('여행 준비')), p(t('숙소는 Hotel Jeju, 우산 챙기기')), { type: 'noteTask', attrs: { title: '항공권 예매' } }] };
  it('이어진 구절이 있으면 구절, 없으면 본문에 든 첫 낱말', () => {
    expect(findTarget('제주 여행', body)).toBe('제주 여행');
    expect(findTarget('여행 우산', body)).toBe('여행');
    expect(findTarget('부산 우산', body)).toBe('우산');
    expect(findTarget('"여행 준비"', body)).toBe('여행 준비');
    expect(findTarget('hotel', body)).toBe('hotel');
    expect(findTarget('hot*', body)).toBe('hot');
  });
  it('조건·제외 낱말은 빼고, 갈 곳이 없으면 null', () => {
    expect(findTarget('tag:여행 우산 -제주', body)).toBe('우산');
    expect(findTarget('NOT (제주 OR 여행) 숙소', body)).toBe('숙소');
    expect(findTarget('tag:여행', body)).toBeNull();
    expect(findTarget('회의', body)).toBeNull();
    expect(findTarget('항공권', body)).toBeNull();
    expect(findTarget('준비 숙소는', body)).toBe('준비');
    expect(findTarget('', body)).toBeNull();
  });
});
