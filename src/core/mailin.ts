/** 메일로 노트 넣기 (server/app/mailin.py): 내 받는 주소 보기·새로 만들기 */
import type { Http } from './api';

export interface MailIn {
  enabled: boolean;
  address: string | null;
}

export class MailInApi {
  constructor(private http: Http) {}
  async get(): Promise<MailIn> {
    return (await this.http('GET', '/api/mailin')) as MailIn;
  }
  async reset(): Promise<MailIn> {
    return (await this.http('POST', '/api/mailin/reset')) as MailIn;
  }
}
