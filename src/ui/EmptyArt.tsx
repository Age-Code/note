/** 빈 노트 목록 그림: 우리 로고(코랄 판 + 접힌 모서리 메모지)에 청록 연필을 더한 자체 그림 */
export function EmptyNotesArt({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 156 124" className={className} aria-hidden="true" fill="none">
      {/* 뒤에 깔린 옅은 메모지 */}
      <rect x="22" y="22" width="78" height="92" rx="12" transform="rotate(-8 61 68)" fill="var(--surface)" />
      {/* 코랄 판 */}
      <rect x="40" y="10" width="80" height="96" rx="14" fill="#F2673F" />
      {/* 접힌 모서리 메모지 */}
      <path d="M54 26h38l14 14v50a4 4 0 0 1-4 4H54a4 4 0 0 1-4-4V30a4 4 0 0 1 4-4Z" fill="#fff" />
      <path d="M92 26v10a4 4 0 0 0 4 4h10" fill="#FBD3C6" />
      <rect x="58" y="48" width="34" height="5" rx="2.5" fill="#F2673F" opacity=".85" />
      <rect x="58" y="60" width="40" height="5" rx="2.5" fill="#F2673F" opacity=".45" />
      <rect x="58" y="72" width="26" height="5" rx="2.5" fill="#F2673F" opacity=".45" />
      {/* 청록 연필 */}
      <g transform="rotate(35 128 76)">
        <rect x="122" y="40" width="12" height="50" rx="3" fill="#2FA4B8" />
        <rect x="122" y="40" width="12" height="8" rx="3" fill="#1F7F90" />
        <path d="M122 90h12l-6 12Z" fill="#F6E3C8" />
        <path d="M126 98h4l-2 4Z" fill="#262626" />
      </g>
      {/* 반짝이 */}
      <path d="M24 14l2 5 5 2-5 2-2 5-2-5-5-2 5-2Z" fill="#2FA4B8" />
      <circle cx="140" cy="18" r="3" fill="#F2673F" opacity=".6" />
      <circle cx="16" cy="96" r="2.5" fill="#2FA4B8" opacity=".6" />
    </svg>
  );
}

/** '나와 공유됨' 빈 화면 그림: 둥근 바탕 위 구름과 위 화살표, 코랄 노트·청록 노트북 (자체 그림) */
export function EmptySharedArt({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 200 160" className={className} aria-hidden="true" fill="none">
      <circle cx="100" cy="80" r="72" fill="var(--surface)" />
      {/* 구름 */}
      <path d="M62 108a24 24 0 0 1 4-47.6A32 32 0 0 1 126 56a22 22 0 0 1 12 42.6V108Z" fill="var(--editor)" stroke="var(--ink)" strokeWidth="4" strokeLinejoin="round" />
      <path d="M100 104V72m-13 13 13-13 13 13" stroke="var(--ink)" strokeWidth="5" strokeLinecap="round" strokeLinejoin="round" />
      {/* 코랄 노트 */}
      <g transform="rotate(-10 56 52)">
        <rect x="38" y="34" width="38" height="34" rx="6" fill="#F2673F" />
        <rect x="45" y="43" width="22" height="3.5" rx="1.75" fill="#fff" opacity=".9" />
        <rect x="45" y="51" width="16" height="3.5" rx="1.75" fill="#fff" opacity=".7" />
      </g>
      {/* 청록 노트북 */}
      <g transform="rotate(8 146 112)">
        <rect x="126" y="94" width="42" height="34" rx="5" fill="#2FA4B8" />
        <rect x="126" y="94" width="8" height="34" rx="3" fill="#1F7F90" />
        <rect x="140" y="104" width="20" height="3.5" rx="1.75" fill="#fff" opacity=".85" />
      </g>
    </svg>
  );
}
