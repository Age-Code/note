/**
 * 첨부 파일 API — server/app/files.py를 감싼다.
 * 내 파일(/api/files), 공유받은 노트의 파일(/api/notes/{owner}/{guid}/files), 링크로 연 노트의 파일(/api/public/{token}/files).
 */
import { seg, type BinHttp, type Http } from './api';

export type FileScope = { kind: 'mine' } | { kind: 'shared'; owner: string; guid: string } | { kind: 'public'; token: string };

export class FileApi {
  constructor(private http: Http, private bin: BinHttp) {}

  private base(s: FileScope) {
    if (s.kind === 'mine') return '/api/files';
    if (s.kind === 'shared') return `/api/notes/${seg(s.owner)}/${seg(s.guid)}/files`;
    return `/api/public/${seg(s.token)}/files`;
  }

  /** 서버에 없는 해시 (1,000개씩 나눠 묻는다) */
  async missing(hashes: string[]): Promise<string[]> {
    const out: string[] = [];
    for (let i = 0; i < hashes.length; i += 1000) {
      const r = (await this.http('POST', '/api/files/missing', { hashes: hashes.slice(i, i + 1000) })) as { missing: string[] };
      out.push(...r.missing);
    }
    return out;
  }

  put(hash: string, data: ArrayBuffer | Uint8Array, mime: string, scope: FileScope = { kind: 'mine' }) {
    return this.bin.put(`${this.base(scope)}/${seg(hash)}`, data, mime);
  }

  get(hash: string, scope: FileScope = { kind: 'mine' }) {
    return this.bin.get(`${this.base(scope)}/${seg(hash)}`);
  }
}
