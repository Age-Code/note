/**
 * 함께 보기·편집 이름표: 같은 공유 노트를 연 사람들의 커서와 고른 범위를 이름표와 함께 보여 준다.
 * 서버 server/app/presence.py에 2.5초마다(커서가 움직이면 곧바로) 내 위치를 보내고, 다른 사람 위치를 받는다.
 * 편집기에는 ProseMirror 플러그인을 나중에 붙인다(editor.registerPlugin) — 편집기 확장 목록은 그대로.
 */
import { useEffect, useRef, useState } from 'react';
import type { Editor } from '@tiptap/react';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import { http } from '../db/server';

export interface Peer {
  id: string;
  name: string;
  email: string;
  color: string;
  anchor: number | null;
  head: number | null;
  editing: boolean;
}

const KEY = new PluginKey<DecorationSet>('presence');
const BEAT_MS = 2500;

function caret(p: Peer): HTMLElement {
  const wrap = document.createElement('span');
  wrap.className = 'sn-peer-caret';
  wrap.style.borderColor = p.color;
  wrap.setAttribute('aria-hidden', 'true');
  const tag = document.createElement('span');
  tag.className = 'sn-peer-tag';
  tag.style.background = p.color;
  tag.textContent = p.name;
  wrap.append(tag);
  return wrap;
}

export function peerDecorations(doc: Editor['state']['doc'], peers: Peer[]): DecorationSet {
  const size = doc.content.size;
  const clamp = (n: number) => Math.max(0, Math.min(n, size));
  const decos: Decoration[] = [];
  for (const p of peers) {
    if (p.head == null) continue;
    const head = clamp(p.head);
    const anchor = clamp(p.anchor ?? p.head);
    decos.push(Decoration.widget(head, () => caret(p), { key: `peer-${p.id}-${p.name}-${p.color}`, side: -1 }));
    if (anchor !== head) {
      const [from, to] = anchor < head ? [anchor, head] : [head, anchor];
      decos.push(Decoration.inline(from, to, { class: 'sn-peer-sel', style: `background-color:${p.color}33` }));
    }
  }
  return DecorationSet.create(doc, decos);
}

const plugin = () =>
  new Plugin<DecorationSet>({
    key: KEY,
    state: {
      init: () => DecorationSet.empty,
      apply(tr, old) {
        const peers = tr.getMeta(KEY) as Peer[] | undefined;
        if (peers) return peerDecorations(tr.doc, peers);
        return old.map(tr.mapping, tr.doc);
      },
    },
    props: { decorations: (state) => KEY.getState(state) },
  });

/** 이 노트를 같이 연 사람들 (owner·guid가 없으면 아무것도 안 함) */
export function usePresence(editor: Editor | null, target: { owner: string; guid: string } | null): Peer[] {
  const [peers, setPeers] = useState<Peer[]>([]);
  const last = useRef(0);
  const owner = target?.owner;
  const guid = target?.guid;

  useEffect(() => {
    if (!editor || !owner || !guid) return;
    editor.registerPlugin(plugin());
    const url = `/api/notes/${encodeURIComponent(owner)}/${encodeURIComponent(guid)}/presence`;
    let alive = true;
    let failures = 0;
    const send = async () => {
      if (!alive || document.hidden || editor.isDestroyed) return;
      last.current = Date.now();
      const { anchor, head } = editor.state.selection;
      try {
        const r = (await http('POST', url, { anchor: editor.isFocused ? anchor : null, head: editor.isFocused ? head : null, editing: editor.isFocused && editor.isEditable })) as { peers: Peer[] };
        failures = 0;
        if (!alive || editor.isDestroyed) return;
        setPeers(r.peers);
        editor.view.dispatch(editor.state.tr.setMeta(KEY, r.peers).setMeta('addToHistory', false));
      } catch {
        failures++;
      }
    };
    const t = window.setInterval(() => { if (failures < 5 || Date.now() - last.current > 60_000) void send(); }, BEAT_MS);
    let pending: number | undefined;
    const onSel = () => {
      if (pending) return;
      pending = window.setTimeout(() => { pending = undefined; void send(); }, Math.max(0, 400 - (Date.now() - last.current)));
    };
    editor.on('selectionUpdate', onSel);
    editor.on('focus', onSel);
    editor.on('blur', onSel);
    void send();
    return () => {
      alive = false;
      window.clearInterval(t);
      window.clearTimeout(pending);
      editor.off('selectionUpdate', onSel);
      editor.off('focus', onSel);
      editor.off('blur', onSel);
      if (!editor.isDestroyed) editor.unregisterPlugin(KEY);
      void http('DELETE', url).catch(() => undefined);
      setPeers([]);
    };
  }, [editor, owner, guid]);

  return peers;
}

/** 머리글에 놓는 '같이 보는 사람' 동그라미 */
export function PeerAvatars({ peers }: { peers: Peer[] }) {
  if (!peers.length) return null;
  const seen = new Set<string>();
  const list = peers.filter((p) => (seen.has(p.name) ? false : (seen.add(p.name), true)));
  return (
    <div className="flex items-center -space-x-1.5" aria-label={`같이 보는 사람 ${list.length}명`} role="group">
      {list.slice(0, 5).map((p) => (
        <span key={p.id} title={`${p.name}${p.editing ? ' · 편집 중' : ' · 보는 중'}`} aria-label={`${p.name} ${p.editing ? '편집 중' : '보는 중'}`}
          className="flex h-6 w-6 items-center justify-center rounded-full text-[11px] font-semibold text-white ring-2 ring-app" style={{ background: p.color }}>
          {p.name.slice(0, 1).toUpperCase()}
        </span>
      ))}
      {list.length > 5 && <span className="pl-2 text-[12px] text-ink-3">+{list.length - 5}</span>}
    </div>
  );
}
