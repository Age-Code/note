/**
 * 노트 댓글 — server/app/comments.py를 감싼다.
 * 댓글은 노트 본문과 따로 서버에 있다(온라인 전용). 노트를 볼 수 있는 사람은 모두 읽고 쓸 수 있고,
 * 해결은 편집 권한이 있거나 그 대화를 시작한 사람이 한다.
 * quote는 댓글을 단 글이다. 본문에 표시를 넣지 않고, 화면이 본문에서 그 글을 찾아 보여 준다(findQuote).
 */
import { seg, type Http } from './api';
import type { Guid } from './types';

export interface NoteComment {
  id: string;
  parentId: string | null;
  authorEmail: string;
  mine: boolean;
  quote: string | null;
  body: string;
  created: number;
  updated: number;
  resolved: boolean;
  resolvedBy: string | null;
}

/** 이모지 반응 — 본문 글(quote)이나 댓글(commentId)에 단다 (Evernote 떠 있는 툴바 'Reaction') */
export interface NoteReaction {
  id: string;
  commentId: string | null;
  quote: string | null;
  emoji: string;
  authorEmail: string;
  mine: boolean;
  created: number;
}

export interface CommentList {
  role: 'owner' | 'full' | 'modify' | 'read';
  canResolve: boolean;
  comments: NoteComment[];
  /** 예전 서버는 없을 수 있다 */
  reactions?: NoteReaction[];
}

/** 같은 곳에 단 같은 이모지를 묶은 것 (칩 하나) */
export interface ReactionChip {
  emoji: string;
  count: number;
  mine: boolean;
  people: string[];
}

/** 한 곳(글 또는 댓글)의 반응을 이모지별로 묶는다. 먼저 달린 이모지가 앞 */
export function reactionChips(list: NoteReaction[]): ReactionChip[] {
  const by = new Map<string, ReactionChip>();
  for (const r of [...list].sort((a, b) => a.created - b.created)) {
    const c = by.get(r.emoji) ?? { emoji: r.emoji, count: 0, mine: false, people: [] };
    c.count++;
    c.mine ||= r.mine;
    c.people.push(r.authorEmail);
    by.set(r.emoji, c);
  }
  return [...by.values()];
}

/** 본문 글에 단 반응을 글(quote)별로 묶는다. 처음 반응이 달린 순서 */
export function quoteReactions(list: NoteReaction[] = []): { quote: string; chips: ReactionChip[] }[] {
  const by = new Map<string, NoteReaction[]>();
  for (const r of list) if (!r.commentId && r.quote) by.set(r.quote, [...(by.get(r.quote) ?? []), r]);
  return [...by.entries()].map(([quote, rs]) => ({ quote, chips: reactionChips(rs) }));
}

export const commentReactions = (list: NoteReaction[] = [], id: string) => reactionChips(list.filter((r) => r.commentId === id));

export interface CommentThread {
  top: NoteComment;
  replies: NoteComment[];
}

export const MAX_COMMENT = 5000;
export const MAX_QUOTE = 500;

export class CommentApi {
  constructor(private http: Http) {}
  private base(owner: string, guid: Guid) {
    return `/api/notes/${seg(owner)}/${seg(guid)}/comments`;
  }
  async list(owner: string, guid: Guid): Promise<CommentList> {
    return (await this.http('GET', this.base(owner, guid))) as CommentList;
  }
  async add(owner: string, guid: Guid, body: string, opts: { quote?: string | null; parentId?: string | null } = {}): Promise<NoteComment> {
    return (await this.http('POST', this.base(owner, guid), { body, quote: opts.quote ?? null, parentId: opts.parentId ?? null })) as NoteComment;
  }
  async edit(owner: string, guid: Guid, id: string, body: string): Promise<NoteComment> {
    return (await this.http('PUT', `${this.base(owner, guid)}/${seg(id)}`, { body })) as NoteComment;
  }
  async resolve(owner: string, guid: Guid, id: string, resolved: boolean): Promise<NoteComment> {
    return (await this.http('PUT', `${this.base(owner, guid)}/${seg(id)}/resolved`, { resolved })) as NoteComment;
  }
  async remove(owner: string, guid: Guid, id: string): Promise<void> {
    await this.http('DELETE', `${this.base(owner, guid)}/${seg(id)}`);
  }
  /** 반응 켜고 끄기 (같은 이모지를 다시 누르면 지운다) */
  async react(owner: string, guid: Guid, emoji: string, at: { quote: string } | { commentId: string }): Promise<{ on: boolean }> {
    return (await this.http('POST', `/api/notes/${seg(owner)}/${seg(guid)}/reactions`, { emoji, ...at })) as { on: boolean };
  }
}

/** 첫 댓글과 답글로 묶는다. 열린 대화가 먼저, 그 안에서는 오래된 순 */
export function threads(list: NoteComment[]): CommentThread[] {
  const tops = list.filter((c) => !c.parentId);
  const byTop = new Map(tops.map((t) => [t.id, [] as NoteComment[]]));
  for (const c of list) if (c.parentId) byTop.get(c.parentId)?.push(c);
  const out = tops.map((top) => ({ top, replies: (byTop.get(top.id) ?? []).sort((a, b) => a.created - b.created) }));
  return out.sort((a, b) => Number(a.top.resolved) - Number(b.top.resolved) || a.top.created - b.top.created);
}

export const openCount = (list: NoteComment[]) => list.filter((c) => !c.parentId && !c.resolved).length;

/** 선택한 글을 quote로 (공백을 줄이고 길이 제한) */
export function quoteOf(text: string): string | null {
  const q = text.replace(/\s+/g, ' ').trim();
  return q ? q.slice(0, MAX_QUOTE) : null;
}

export interface TextBlock {
  /** 공백을 하나로 줄인 글 */
  text: string;
  /** 글자마다 문서 안 위치 */
  at: number[];
}

/** 글 덩어리 하나(문단 등)를 만든다. pieces는 그 안의 글 조각과 시작 위치(서식이 바뀌면 조각이 나뉜다) */
export function textBlock(pieces: { text: string; pos: number }[]): TextBlock {
  let text = '';
  const at: number[] = [];
  for (const p of pieces) {
    for (let i = 0; i < p.text.length; i++) {
      const ch = /\s/.test(p.text[i]) ? ' ' : p.text[i];
      if (ch === ' ' && (text.endsWith(' ') || !text)) continue;
      text += ch;
      at.push(p.pos + i);
    }
  }
  return { text, at };
}

/**
 * 본문에서 quote를 찾는다. 여러 덩어리에 걸친 quote는 첫 덩어리에 든 앞부분으로 찾는다. 글이 지워졌으면 null.
 */
export function findQuote(blocks: TextBlock[], quote: string): { from: number; to: number } | null {
  const q = quote.replace(/\s+/g, ' ').trim();
  if (!q) return null;
  const tries = [q];
  const words = q.split(' ');
  for (let n = words.length - 1; n >= 1; n--) {
    const t = words.slice(0, n).join(' ');
    if (t.length >= 4 || n === 1) tries.push(t);
  }
  for (const t of tries) {
    for (const b of blocks) {
      const i = b.text.indexOf(t);
      if (i >= 0) return { from: b.at[i], to: b.at[i + t.length - 1] + 1 };
    }
  }
  return null;
}

/** 노트를 볼 수 있는 사람 (@멘션 목록) */
export interface NotePerson {
  email: string;
  role: 'owner' | 'full' | 'modify' | 'read';
}

/** @멘션 — server/app/mentions.py */
export class MentionApi {
  constructor(private http: Http) {}
  async people(owner: string, guid: Guid): Promise<NotePerson[]> {
    return (await this.http('GET', `/api/notes/${seg(owner)}/${seg(guid)}/people`)) as NotePerson[];
  }
  /** 그 사람에게 언급 알림 메일 (메일 서버가 없으면 notified=false) */
  async mention(owner: string, guid: Guid, email: string): Promise<{ notified: boolean }> {
    return (await this.http('POST', `/api/notes/${seg(owner)}/${seg(guid)}/mentions`, { email })) as { notified: boolean };
  }
}

/** 이메일 → 멘션에 보일 이름 (앞부분) */
export const personLabel = (email: string) => email.split('@')[0] || email;
