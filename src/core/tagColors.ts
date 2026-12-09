/** 태그 색. 이름(id)만 저장하고, 화면마다 이 표로 색을 정한다(밝은·어두운 화면 모두 읽히는 중간 밝기). */
export const TAG_COLORS = [
  { id: 'red', label: '빨강', hex: '#e5484d' },
  { id: 'orange', label: '주황', hex: '#f2673f' },
  { id: 'yellow', label: '노랑', hex: '#e0a100' },
  { id: 'green', label: '초록', hex: '#30a46c' },
  { id: 'teal', label: '청록', hex: '#2fa4b8' },
  { id: 'blue', label: '파랑', hex: '#3e63dd' },
  { id: 'purple', label: '보라', hex: '#8e4ec6' },
  { id: 'pink', label: '분홍', hex: '#d6409f' },
  { id: 'gray', label: '회색', hex: '#8b8d98' },
] as const;

export type TagColor = (typeof TAG_COLORS)[number]['id'];

export const isTagColor = (v: unknown): v is TagColor => TAG_COLORS.some((c) => c.id === v);

export function tagColorHex(color: string | null | undefined): string | null {
  return TAG_COLORS.find((c) => c.id === color)?.hex ?? null;
}
