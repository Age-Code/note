/** 다른 앱이 공유한 것 (expo-sharing). 파일은 받은 즉시 이 앱 캐시에 복사돼 있다(resolved의 contentUri) */
import { useIncomingShare } from 'expo-sharing';
import type { SharedItem } from '@core/shareIn';

export function useSharedItems(): { items: SharedItem[] | null; clear(): void } {
  const s = useIncomingShare();
  if (s.isResolving) return { items: null, clear: s.clearSharedPayloads };
  // 주소를 풀다(네트워크) 실패해도 원래 받은 값으로 저장할 수 있다
  const items = (s.resolvedSharedPayloads.length ? s.resolvedSharedPayloads : s.sharedPayloads) as SharedItem[];
  return { items, clear: s.clearSharedPayloads };
}
