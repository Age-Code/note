# 데스크톱 앱 (Mac · Windows · Linux)

웹 화면을 그대로 [Tauri 2](https://v2.tauri.app/)로 감싼 앱입니다. 노트는 이 컴퓨터(앱 안 저장소)에 먼저 저장되고, 서버에 연결하면 웹·다른 기기와 동기화됩니다. 설치 파일 크기는 수 MB입니다(Electron보다 가벼움).

## 받기

- **태그로 만든 정식 빌드**: GitHub 저장소의 Releases에서 `note 데스크톱 desktop-v…`의 설치 파일을 받습니다.
  - Mac: `note_…_universal.dmg` (Apple 실리콘·인텔 공용, macOS 11 이상)
  - Windows: `note_…_x64-setup.exe` 또는 `.msi` (Windows 10 이상)
  - Linux: `.AppImage` 또는 `.deb`
- **PR·main 빌드**: Actions 탭 → `desktop` 실행 → 맨 아래 Artifacts(`note-desktop-mac` 등, 14일 보관).
- 새 정식 빌드 만들기: `git tag desktop-v0.1.0 && git push origin desktop-v0.1.0` → Releases에 초안이 생기면 확인하고 '공개'.

### 처음 열 때 경고

코드 서명(유료 인증서)을 하지 않은 빌드라서 처음 한 번 경고가 뜹니다.

- **Mac**: "확인되지 않은 개발자" → Finder에서 앱을 **우클릭 → 열기 → 열기**. 그래도 안 되면 시스템 설정 → 개인정보 보호 및 보안 → 아래쪽 **'그래도 열기'**. ("손상되었습니다"라고 나오면 터미널에서 `xattr -cr /Applications/note.app`)
- **Windows**: "Windows의 PC 보호" → **추가 정보 → 실행**.

## 처음 실행

1. **서버에 연결** 화면에 서버 주소를 적습니다. 예: `http://raspberrypi.local:8000`, `http://192.168.0.10:8000`, Tailscale을 쓰면 `https://note.tail1234.ts.net`. 주소만 적으면 `http://`는 알아서 붙습니다.
2. 로그인하거나 계정을 만듭니다. 웹에서 쓰던 계정 그대로입니다.
3. 서버 없이 쓰려면 **서버 없이 이 컴퓨터에만 저장**. 나중에 설정(사이드바 위 톱니)에서 연결할 수 있습니다.

서버 주소는 로그아웃한 상태에서 설정 → 서버 → 바꾸기로 바꿉니다. 서버 요청은 웹뷰가 아니라 앱(Rust)이 보내므로 서버 쪽 CORS 설정은 필요 없습니다.

## 데스크톱에만 있는 것 (명세 ⑤ §2)

| 기능 | 방법 |
|---|---|
| 탭 | 창 맨 위 탭 바. 탭마다 보던 화면과 노트를 따로 기억하고, 앱을 다시 열면 열린 탭·순서·고정이 복원됩니다. 끌어서 순서 바꾸기, 가운데 클릭으로 닫기, 우클릭 → 탭 복제·탭 고정·새 창에서 열기·다른 탭 모두 닫기 |
| 노트를 새 탭에서 | 목록에서 가운데 클릭, 오른쪽 클릭 → 새 탭에서 열기, 노트 ··· → 새 탭에서 열기 |
| 노트 여러 개 고르기 | ⌘/Ctrl+클릭(하나씩), Shift+클릭(범위), 목록에서 ⌘/Ctrl+A(전체) → 합치기·이동·태그·바로가기·내보내기·휴지통 |
| 별도 노트 창 | 노트 ··· → 새 창에서 열기, 탭 우클릭 → 새 창에서 열기, 전역 단축키 '새 노트 창' |
| 빠른 메모 | 전역 단축키나 트레이 메뉴. 작은 창(항상 위)에 적고 ⌘/Ctrl+Enter로 기본 노트북에 저장, Esc로 닫기. 비운 제목은 첫 줄로 |
| 트레이(메뉴 막대) 아이콘 | note 열기 · 빠른 메모 · 새 노트 · 노트 검색 · note 끝내기 |
| 창을 닫으면 | 앱은 트레이에 남아 동기화·전역 단축키를 계속합니다. 끝내기는 Mac ⌘Q, 또는 트레이 → note 끝내기 |
| 컴퓨터를 켜면 실행 | 설정에서 켜면 로그인할 때 창 없이 트레이로 시작 |
| Mac 메뉴 막대 | 한국어 메뉴(note · 파일 · 편집 · 보기 · 윈도우), 설정 ⌘, |
| 첨부 | 내려받기는 저장 위치를 묻고, 열기는 기본 앱(미리보기·PDF 보기 등)으로 |
| 바깥 링크 | 앱 안이 아니라 기본 브라우저로 |
| 창 크기·위치 | 다시 열면 그대로 |
| 여러 계정 | 계정 메뉴 → 계정 추가…로 다른 계정(다른 서버도 가능)에 로그인. 계정 메뉴 맨 위에서 눌러 전환. 계정마다 이 컴퓨터 사본을 따로 두어 오가도 바로 열리고, 로그아웃하면 그 계정 사본만 지웁니다 |
| 폴더 동기화 | 설정 → 폴더 동기화 → 폴더 연결. 폴더마다 노트북을 고르고(기본은 폴더 이름으로 새 노트북) 변경 사항 적용. 앱을 켤 때와 5분마다 새 파일·고친 파일을 노트로 가져옵니다(글 파일은 글로, 그림은 그림으로, 나머지는 첨부로). 폴더의 파일은 건드리지 않습니다 |
| 내부 링크 복사 | 노트 메뉴 → 내부 링크 복사(Ctrl+Alt+Shift+C). `note-app://note/…` 주소라 다른 앱(메신저·메모장)에 붙여 넣고 누르면 이 앱에서 그 노트가 열립니다. 노트에 붙이면 노트 링크가 됩니다 |

### 단축키

| 동작 | Mac | Windows · Linux |
|---|---|---|
| 빠른 메모 (어디서든) | ⌃⌘N | Ctrl+Alt+H |
| 새 노트 창 (어디서든) | ⌃⌥⌘N | Ctrl+Alt+N |
| note에서 검색 (어디서든) | ⌃⌘E | Ctrl+Shift+K |
| 새 탭 | ⇧⌘T | Alt+Shift+T |
| 탭 닫기 | ⌘W | Ctrl+W |
| 다음 · 이전 탭 | ⌃Tab · ⌃⇧Tab | Ctrl+Tab · Ctrl+Shift+Tab |
| 1~9번째 탭 (9 = 마지막) | ⌘⌃1–9 | Ctrl+Shift+1–9 |
| 확대 · 축소 · 원래대로 | ⌘= · ⌘- · ⌘0 | Ctrl+= · Ctrl+- · Ctrl+0 |
| 전체 화면 | ⌃⌘F | F11 |

'어디서든' 단축키(전역 단축키)는 설정에서 끌 수 있습니다. 다른 앱이 이미 쓰는 조합이면 등록하지 못했다고 알려 줍니다.

## 직접 빌드

필요한 것: Node 22, Rust(stable), 그리고 OS별 도구([Tauri 준비 안내](https://v2.tauri.app/start/prerequisites/)) — Mac은 Xcode 명령줄 도구, Windows는 MSVC 빌드 도구와 WebView2(Windows 10/11엔 기본), Linux는 `libwebkit2gtk-4.1-dev libayatana-appindicator3-dev librsvg2-dev libxdo-dev`.

```bash
npm install
npm run desktop          # 개발 실행 (화면은 Vite 개발 서버, 고치면 바로 반영)
npm run desktop:build    # 설치 파일: src-tauri/target/release/bundle/
```

## 구조

```
src-tauri/src/lib.rs      트레이, 전역 단축키, 빠른 메모·노트 창, 창 닫기=숨기기, 한 번만 실행, Mac 메뉴
src-tauri/tauri.conf.json 앱 이름·식별자(io.github.agecode.note)·창·CSP·설치 파일 설정
src-tauri/capabilities    화면이 부를 수 있는 기능(권한) 목록
src-tauri/icons           앱 아이콘 (src-tauri/icon-src/app-icon.svg에서 `npx tauri icon`으로 생성), 트레이 아이콘
src/desktop/              화면 쪽: 탭(tabs.ts·TabBar), 보조 창(Windows.tsx), 서버 고르기·설정(Settings.tsx), Tauri 호출(bridge.ts)
.github/workflows/desktop.yml  Mac·Windows·Linux 빌드, 태그면 Releases 초안
```

- 웹에서는 `src/desktop/platform.ts`의 `isDesktop`이 false라 탭 바·설정 버튼이 보이지 않고 동작도 예전과 같습니다.
- 보조 창(빠른 메모·노트 창)은 동기화를 직접 돌리지 않고 로컬 저장소에 쓴 뒤 메인 창에 알리고(BroadcastChannel), 메인 창이 서버에 올립니다.

## 아직 없는 것

- **자동 업데이트**: 서명 키를 만들어 GitHub 비밀값에 넣어야 해서 다음 단계로 미룸. 지금은 새 버전을 받아 덮어 설치합니다.
- **코드 서명·공증**: Apple 개발자 계정(연 99달러)과 Windows 인증서가 필요. 없으면 위 '처음 열 때 경고' 절차로 엽니다.
- 클립보드를 노트로 붙여넣기·화면 캡처 전역 단축키, 단축키 직접 바꾸기, 사이드바 항목 숨기기 (명세 ⑤의 나머지)
