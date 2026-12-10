/** 브라우저 미리보기: 남의 페이지를 읽을 수 없으므로(CORS·iframe 막힘) 바로 북마크로 저장한다 */
import { useEffect } from 'react';
import type { PageResult } from '@core/shareIn';

export type { PageResult };

export const allowPage = (r: { url: string }) => /^https?:\/\//i.test(r.url);

export function PageClipper({ onDone }: { url: string; onDone(page: PageResult | null, pageTitle: string): void }) {
  useEffect(() => onDone(null, ''), []); // eslint-disable-line react-hooks/exhaustive-deps
  return null;
}
