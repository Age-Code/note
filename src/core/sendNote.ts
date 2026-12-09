/**
 * 노트를 메일로 보내기 — server/app/sendnote.py.
 * 서버에 올라간 노트를 HTML 메일로 보낸다(그림은 본문, 다른 첨부는 메일 첨부). 노트 주인·'편집·초대' 권한만.
 */
import { seg, type Http } from './api';
import type { Guid } from './types';

export const MAX_MAIL_TO = 5;

export interface SendResult {
  sent: number;
  attachments: number;
  /** 크기 제한이나 없는 파일 때문에 뺀 첨부 이름 */
  leftOut: string[];
}

/** "a@x.com, b@y.com; c@z.com" → 주소 목록 (겹침 없이) */
export function parseRecipients(raw: string): string[] {
  return [...new Set(raw.split(/[\s,;]+/).map((s) => s.trim().toLowerCase()).filter(Boolean))];
}

export const isEmail = (s: string) => /^[^@\s<>,;"]+@[^@\s<>,;"]+\.[^@\s<>,;"]+$/.test(s);

export class SendNoteApi {
  constructor(private http: Http) {}
  async send(owner: string, guid: Guid, to: string[], message: string): Promise<SendResult> {
    return (await this.http('POST', `/api/notes/${seg(owner)}/${seg(guid)}/send`, { to, message })) as SendResult;
  }
}
