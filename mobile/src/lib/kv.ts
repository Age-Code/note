/**
 * 로컬 저장(기기): SQLite 파일 하나에 (표, 키) → JSON. 노트 수가 개인 규모라 시작할 때 전부 메모리로 읽고,
 * 바꿀 때마다 바로 써 둔다(앱이 갑자기 꺼져도 남음).
 */
import { openDatabaseSync } from 'expo-sqlite';

const db = openDatabaseSync('note.db');
db.execSync('PRAGMA journal_mode = WAL; CREATE TABLE IF NOT EXISTS rows (t TEXT NOT NULL, k TEXT NOT NULL, v TEXT NOT NULL, PRIMARY KEY (t, k));');

export const kv = {
  loadAll(): { t: string; k: string; v: unknown }[] {
    return db.getAllSync<{ t: string; k: string; v: string }>('SELECT t, k, v FROM rows').map((r) => ({ t: r.t, k: r.k, v: JSON.parse(r.v) }));
  },
  put(t: string, k: string, v: unknown) {
    db.runSync('INSERT OR REPLACE INTO rows (t, k, v) VALUES (?, ?, ?)', t, k, JSON.stringify(v));
  },
  del(t: string, k: string) {
    db.runSync('DELETE FROM rows WHERE t = ? AND k = ?', t, k);
  },
  clear(keep: string[] = []) {
    if (!keep.length) db.runSync('DELETE FROM rows');
    else db.runSync(`DELETE FROM rows WHERE t NOT IN (${keep.map(() => '?').join(',')})`, ...keep);
  },
  batch(fn: () => void) {
    db.withTransactionSync(fn);
  },
};
