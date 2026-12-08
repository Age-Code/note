/** 머리줄 오른쪽 동기화 상태 아이콘. 누르면 지금 동기화 */
import { ActivityIndicator } from 'react-native';
import { CloudOff, RefreshCw, AlertCircle } from 'lucide-react-native';
import { getSession, sync, useSyncStatus } from '../lib/server';
import { useTheme } from '../lib/theme';
import { IconBtn } from './kit';
import { toast } from './dialogs';

export function SyncBadge() {
  const t = useTheme();
  const st = useSyncStatus();
  if (!getSession()) return null;
  if (st.phase === 'syncing') return <IconBtn label="동기화 중" onPress={() => {}}><ActivityIndicator size="small" color={t.accent} /></IconBtn>;
  if (st.phase === 'error')
    return (
      <IconBtn label="동기화 실패" onPress={() => { toast(`동기화 실패: ${st.error ?? ''}`); void sync.syncNow(); }}>
        {/fetch|연결|network/i.test(st.error ?? '') ? <CloudOff size={20} color={t.ink3} /> : <AlertCircle size={20} color={t.danger} />}
      </IconBtn>
    );
  return <IconBtn label="지금 동기화" onPress={() => void sync.syncNow()}><RefreshCw size={19} color={t.ink2} /></IconBtn>;
}
