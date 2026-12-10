/**
 * 여러 계정 (Evernote 계정 메뉴 '계정 추가…'·계정 전환).
 * 계정마다 이 기기 사본(IndexedDB)을 따로 둔다: 첫 계정은 원래 이름 'note', 더한 계정은 'note-<무작위>'.
 * 전환은 세션·서버 주소·사본 이름을 바꾸고 화면을 다시 불러온다(사본 db는 앱 시작 때 한 번 열기 때문).
 * 다른 계정의 사본은 지우지 않으므로 오가도 바로 열리고 오프라인에서도 보인다.
 */
import type { Session } from './server';

export interface SavedAccount {
  userId: string;
  email: string;
  /** 데스크톱: 이 계정이 쓰는 서버 주소 (웹은 null = 화면과 같은 주소) */
  server: string | null;
  session: Session;
  /** 이 계정 사본(IndexedDB) 이름 */
  dbName: string;
}

export const ACCOUNTS_KEY = 'note.accounts';
export const DB_KEY = 'note.db';
/** 계정을 더하는 중이면 돌아갈 계정의 userId (로그인 화면에 '돌아가기'를 보인다) */
export const ADDING_KEY = 'note.adding';
const SESSION_KEY = 'note.session';
const SERVER_KEY = 'note.server';
export const DEFAULT_DB = 'note';

type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
const ls = (): Store | null => (typeof localStorage === 'undefined' ? null : localStorage);

export function activeDbName(s: Store | null = ls()): string {
  const v = s?.getItem(DB_KEY);
  return v && /^note(-[a-z0-9]{6,32})?$/.test(v) ? v : DEFAULT_DB;
}

export function listAccounts(s: Store | null = ls()): SavedAccount[] {
  try {
    const v = JSON.parse(s?.getItem(ACCOUNTS_KEY) ?? '[]') as SavedAccount[];
    return Array.isArray(v) ? v.filter((a) => a?.userId && a.session?.token && a.dbName) : [];
  } catch {
    return [];
  }
}
function saveAccounts(list: SavedAccount[], s: Store | null = ls()) {
  if (list.length) s?.setItem(ACCOUNTS_KEY, JSON.stringify(list));
  else s?.removeItem(ACCOUNTS_KEY);
}

/** 지금 로그인한 계정을 목록에 넣거나 새로 고친다 (토큰이 바뀌었을 수 있다) */
export function rememberAccount(session: Session, s: Store | null = ls()): SavedAccount[] {
  const list = listAccounts(s);
  const entry: SavedAccount = { userId: session.user.id, email: session.user.email, server: s?.getItem(SERVER_KEY) ?? null, session, dbName: activeDbName(s) };
  const i = list.findIndex((a) => a.userId === entry.userId && a.server === entry.server);
  if (i >= 0) list[i] = entry;
  else list.push(entry);
  saveAccounts(list, s);
  return list;
}

/** 다른(저장된) 계정들: 지금 계정 빼고 */
export function otherAccounts(currentUserId: string | null, s: Store | null = ls()): SavedAccount[] {
  const db = activeDbName(s);
  return listAccounts(s).filter((a) => a.userId !== currentUserId || a.dbName !== db);
}

const newDbName = () => `note-${Array.from(crypto.getRandomValues(new Uint8Array(6)), (b) => b.toString(16).padStart(2, '0')).join('')}`;

/** 이 계정으로 바꾼다 (부른 쪽이 화면을 다시 불러온다) */
export function activateAccount(a: SavedAccount, s: Store | null = ls()) {
  s?.setItem(SESSION_KEY, JSON.stringify(a.session));
  if (a.server) s?.setItem(SERVER_KEY, a.server);
  s?.setItem(DB_KEY, a.dbName);
  s?.removeItem(ADDING_KEY);
}

/** '계정 추가…': 지금 계정은 기억해 두고, 빈 사본으로 로그인 화면을 연다 */
export function beginAddAccount(current: Session, s: Store | null = ls()) {
  rememberAccount(current, s);
  s?.setItem(ADDING_KEY, current.user.id);
  s?.removeItem(SESSION_KEY);
  s?.setItem(DB_KEY, newDbName());
}

/** 계정 더하기를 그만두고 원래 계정으로 */
export function cancelAddAccount(s: Store | null = ls()): boolean {
  const prev = s?.getItem(ADDING_KEY);
  const a = listAccounts(s).find((x) => x.userId === prev);
  if (!a) return false;
  activateAccount(a, s);
  return true;
}

export const addingAccount = (s: Store | null = ls()) => !!s?.getItem(ADDING_KEY);

/**
 * 막 로그인한 세션이 이미 목록에 있는 계정이면(같은 계정을 다시 더함) 그 계정 사본으로 옮긴다.
 * 옮겼으면(다시 불러와야 하면) 버릴 빈 사본 이름을 돌려준다.
 */
export function settleLogin(session: Session, s: Store | null = ls()): { reload: boolean; dropDb: string | null } {
  const db = activeDbName(s);
  const server = s?.getItem(SERVER_KEY) ?? null;
  const existing = listAccounts(s).find((a) => a.userId === session.user.id && a.server === server);
  s?.removeItem(ADDING_KEY);
  if (existing && existing.dbName !== db) {
    activateAccount({ ...existing, session }, s);
    rememberAccount(session, s);
    return { reload: true, dropDb: db };
  }
  if (listAccounts(s).length) rememberAccount(session, s);
  return { reload: false, dropDb: null };
}

/** 지금 계정을 로그아웃해 목록에서 뺀다. 남은 계정이 있으면 그 계정을 돌려준다(부른 쪽이 바꾸고 다시 불러옴) */
export function forgetAccount(userId: string, s: Store | null = ls()): SavedAccount | null {
  const db = activeDbName(s);
  const rest = listAccounts(s).filter((a) => !(a.userId === userId && a.dbName === db));
  saveAccounts(rest, s);
  if (!rest.length) {
    s?.removeItem(DB_KEY);
    return null;
  }
  return rest[0];
}
