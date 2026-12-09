/**
 * 작업 담당자 (server/app/assign.py).
 * 맡긴 작업은 맡긴 사람 계정에 있고, 담당자는 서버에서 '나에게 맡겨진 작업'으로 보고 끝냄 표시만 한다.
 */
import { seg, type Http } from './api';
import type { Guid, Repeat, Priority, Timestamp } from './types';

export interface Assignee {
  email: string;
  name?: string;
}

export interface AssignedTask {
  owner: string;
  ownerEmail: string;
  guid: Guid;
  title: string;
  description: string;
  due: Timestamp | null;
  dueAllDay: boolean;
  repeat: Repeat | null;
  flagged: boolean;
  priority: Priority | null;
  completed: Timestamp | null;
  note: { guid: Guid; title: string } | null;
  updated: Timestamp;
}

const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

/** 입력 글 → 담당자 (빈 글이면 null, 이메일이 아니면 오류) */
export function parseAssignee(raw: string, name?: string): Assignee | null {
  const email = raw.trim().toLowerCase();
  if (!email) return null;
  if (!EMAIL.test(email) || email.length > 320) throw new Error('담당자는 이메일 주소로 넣어 주세요.');
  return name?.trim() ? { email, name: name.trim().slice(0, 100) } : { email };
}

export const assigneeLabel = (a: Assignee | null | undefined) => (a ? a.name || a.email.split('@')[0] : '');

export class AssignApi {
  constructor(private http: Http) {}
  async assignedToMe(): Promise<AssignedTask[]> {
    return (await this.http('GET', '/api/tasks/assigned-to-me')) as AssignedTask[];
  }
  async complete(owner: string, guid: Guid, done: boolean, nextDue?: Timestamp | null): Promise<{ completed: Timestamp | null; due: Timestamp | null }> {
    return (await this.http('POST', `/api/tasks/${seg(owner)}/${seg(guid)}/complete`, { done, nextDue: nextDue ?? null })) as { completed: Timestamp | null; due: Timestamp | null };
  }
  async notify(guid: Guid): Promise<{ notified: boolean; account: boolean }> {
    return (await this.http('POST', `/api/tasks/${seg(guid)}/notify-assignee`)) as { notified: boolean; account: boolean };
  }
}
