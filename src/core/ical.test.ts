import { describe, expect, it } from 'vitest';
import { feedUrls, guidForUid, parseDuration, parseIcs, parseRrule, zonedToUtc } from './ical';

const ICS = [
  'BEGIN:VCALENDAR',
  'VERSION:2.0',
  'X-WR-CALNAME:회사 캘린더',
  'BEGIN:VTIMEZONE',
  'TZID:Asia/Seoul',
  'END:VTIMEZONE',
  'BEGIN:VEVENT',
  'UID:a1@example.com',
  'DTSTART;TZID=Asia/Seoul:20261209T100000',
  'DTEND;TZID=Asia/Seoul:20261209T113000',
  'SUMMARY:주간 회의\\, 2층',
  'DESCRIPTION:안건:\\n1. 예산\; 2. 일정',
  'LOCATION:대회의실',
  'RRULE:FREQ=WEEKLY;INTERVAL=2',
  'BEGIN:VALARM',
  'TRIGGER:-PT10M',
  'DESCRIPTION:알람 설명은 무시',
  'END:VALARM',
  'END:VEVENT',
  'BEGIN:VEVENT',
  'UID:a2@example.com',
  'DTSTART;VALUE=DATE:20261220',
  'DTEND;VALUE=DATE:20261223',
  'SUMMARY:제주 ',
  ' 여행',
  'END:VEVENT',
  'BEGIN:VEVENT',
  'UID:a3',
  'DTSTART:20261210T000000Z',
  'DURATION:PT45M',
  'SUMMARY:UTC 일정',
  'RRULE:FREQ=MONTHLY;BYDAY=2TU',
  'END:VEVENT',
  'BEGIN:VEVENT',
  'UID:a1@example.com',
  'RECURRENCE-ID;TZID=Asia/Seoul:20261223T100000',
  'DTSTART;TZID=Asia/Seoul:20261223T150000',
  'SUMMARY:바뀐 회차',
  'END:VEVENT',
  'BEGIN:VEVENT',
  'UID:a4',
  'SUMMARY:시작 없음',
  'END:VEVENT',
  'BEGIN:VEVENT',
  'UID:a5',
  'DTSTART:20261211T090000Z',
  'STATUS:CANCELLED',
  'SUMMARY:취소됨',
  'END:VEVENT',
  'END:VCALENDAR',
].join('\r\n');

describe('ical', () => {
  it('parses events', () => {
    const r = parseIcs(ICS);
    expect(r.name).toBe('회사 캘린더');
    expect(r.skipped).toBe(2);
    expect(r.events.map((e) => e.uid)).toEqual(['a1@example.com', 'a2@example.com', 'a3']);
    const [meet, trip, utc] = r.events;
    expect(meet.title).toBe('주간 회의, 2층');
    expect(meet.description).toBe('안건:\n1. 예산; 2. 일정');
    expect(meet.location).toBe('대회의실');
    expect(meet.start).toBe(Date.UTC(2026, 11, 9, 1, 0));
    expect(meet.end).toBe(Date.UTC(2026, 11, 9, 2, 30));
    expect(meet.repeat).toEqual({ freq: 'weekly', interval: 2 });
    expect(trip.allDay).toBe(true);
    expect(trip.title).toBe('제주 여행');
    expect(trip.start).toBe(new Date(2026, 11, 20).getTime());
    expect(trip.end).toBe(new Date(2026, 11, 23).getTime());
    expect(utc.end - utc.start).toBe(45 * 60_000);
    expect(utc.repeat).toBeNull();
    expect(utc.repeatDropped).toBe(true);
  });

  it('handles time zones, durations and rules', () => {
    expect(zonedToUtc(2026, 7, 1, 9, 0, 0, 'America/New_York')).toBe(Date.UTC(2026, 6, 1, 13)); // 여름시간 -4
    expect(zonedToUtc(2026, 1, 1, 9, 0, 0, 'America/New_York')).toBe(Date.UTC(2026, 0, 1, 14));
    expect(parseDuration('P1DT2H30M')).toBe((26 * 60 + 30) * 60_000);
    expect(parseDuration('P1W')).toBe(7 * 86_400_000);
    expect(parseDuration('nope')).toBeNull();
    expect(parseRrule('FREQ=DAILY')).toEqual({ repeat: { freq: 'daily', interval: 1 }, dropped: false });
    expect(parseRrule('FREQ=YEARLY;COUNT=3').dropped).toBe(true);
  });

  it('makes stable guids and feed urls', async () => {
    const g = await guidForUid('a1@example.com');
    expect(g).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(await guidForUid('a1@example.com')).toBe(g);
    expect(await guidForUid('a2@example.com')).not.toBe(g);
    const u = feedUrls('https://note.example.com/', 'abc');
    expect(u.https).toBe('https://note.example.com/api/calendar/abc.ics');
    expect(u.webcal).toBe('webcal://note.example.com/api/calendar/abc.ics');
    expect(u.google).toBe('https://calendar.google.com/calendar/r?cid=webcal%3A%2F%2Fnote.example.com%2Fapi%2Fcalendar%2Fabc.ics');
  });
});
