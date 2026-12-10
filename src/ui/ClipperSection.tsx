/**
 * 설정 › 연결된 앱 › 웹 클리퍼: 받기 단추와 설치 순서.
 * 스토어에 올린 확장이 아니라서, GitHub Releases의 zip(.github/workflows/clipper.yml이 main마다 덮어 올림)을 받아
 * '압축해제된 확장 프로그램을 로드'로 설치한다. 받는 주소는 늘 같다.
 */
import { useState } from 'react';
import { Copy, Download } from 'lucide-react';
import { apiUrl } from '../db/server';
import { isDesktop } from '../desktop/platform';

export const CLIPPER_ZIP_URL = 'https://github.com/Age-Code/note/releases/download/clipper-latest/note-clipper.zip';
export const CLIPPER_RELEASE_URL = 'https://github.com/Age-Code/note/releases/tag/clipper-latest';

/** 클리퍼에 넣을 서버 주소 (웹은 지금 주소, 데스크톱은 연결한 서버) */
function serverAddress(): string {
  const a = apiUrl();
  if (a) return a.replace(/\/$/, '');
  return !isDesktop && /^https?:/.test(window.location.origin) ? window.location.origin : '';
}

export function ClipperSection() {
  const [copied, setCopied] = useState('');
  const server = serverAddress();
  const copy = (v: string) => void navigator.clipboard?.writeText(v).then(() => setCopied(v), () => {});
  const Code = ({ v }: { v: string }) => (
    <span className="inline-flex items-center gap-1 rounded bg-app px-1.5 py-0.5 align-middle font-mono text-[12px] text-ink">
      {v}
      <button onClick={() => copy(v)} aria-label={`${v} 복사`} title={copied === v ? '복사했습니다' : '복사'} className="text-ink-3 hover:text-ink"><Copy size={12} /></button>
    </span>
  );

  return (
    <section aria-labelledby="clipper-h" className="mb-6">
      <h3 id="clipper-h" className="mb-1 font-semibold text-ink-2">웹 클리퍼 (크롬·엣지)</h3>
      <p className="mb-3 leading-5 text-ink-3">
        보고 있는 웹 페이지를 본문만·전체·선택 영역·북마크·화면 캡처로 이 note에 저장하는 브라우저 확장입니다.
        스토어에 올린 확장이 아니라서 아래 순서대로 한 번만 직접 설치합니다(2~3분).
      </p>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <a href={CLIPPER_ZIP_URL} target="_blank" rel="noreferrer" download
          className="inline-flex h-8 items-center gap-1.5 rounded-full bg-primary px-3.5 text-[13px] font-semibold text-on-primary hover:opacity-90">
          <Download size={15} />웹 클리퍼 받기 (.zip)
        </a>
        <a href={CLIPPER_RELEASE_URL} target="_blank" rel="noreferrer" className="text-[12px] text-accent hover:underline">버전·바뀐 점</a>
      </div>
      <ol className="mb-3 list-decimal space-y-1.5 pl-5 leading-5 text-ink-2">
        <li>받은 <b>note-clipper.zip</b>의 압축을 풉니다(윈도우: 오른쪽 클릭 › 모두 압축 풀기). 풀린 폴더는 지우지 말고 문서 폴더 같은 곳에 두세요. 지우면 확장도 사라집니다.</li>
        <li>주소창에 <Code v="chrome://extensions" /> (엣지는 <Code v="edge://extensions" />)를 붙여 넣고 엽니다.</li>
        <li>오른쪽 위(엣지는 왼쪽 아래) <b>개발자 모드</b>를 켭니다.</li>
        <li><b>압축해제된 확장 프로그램을 로드</b>를 누르고, 풀린 폴더(안에 manifest.json이 보이는 폴더)를 고릅니다.</li>
        <li>도구 모음의 퍼즐 아이콘에서 <b>note 클리퍼</b>를 고정합니다. 이 note 화면을 연 채로 아이콘을 누르면 서버 주소가 자동으로 채워지니, Google이나 이메일로 로그인하면 끝입니다.</li>
      </ol>
      {server && (
        <div className="mb-3 flex items-center gap-2 rounded-lg bg-panel px-3 py-2">
          <span className="shrink-0 text-ink-3">서버 주소</span>
          <code className="min-w-0 flex-1 truncate font-mono text-[12px]">{server}</code>
          <button onClick={() => copy(server)} aria-label="클리퍼 서버 주소 복사" className="text-ink-2 hover:text-ink"><Copy size={14} /></button>
        </div>
      )}
      <p className="leading-5 text-ink-3">
        새 버전은 같은 단추로 받아 같은 폴더에 덮어 풀고, 확장 프로그램 화면에서 note 클리퍼의 ↻(새로고침)를 누르면 됩니다. 로그인은 그대로 남습니다.
        브라우저가 시작할 때 '개발자 모드 확장 프로그램' 알림을 띄우면 <b>그대로 두기</b>(닫기)를 고르세요.
      </p>
    </section>
  );
}
