# note 모바일 (iOS · Android)

Expo(React Native)로 만든 note 휴대폰 앱입니다. 웹·데스크톱과 같은 자체 서버(`../server`, 라즈베리파이)에 로그인해 노트를 맞춥니다.

## 휴대폰에서 바로 써 보기 (Expo Go)

1. 휴대폰에 **Expo Go** 앱을 설치합니다 (App Store / Google Play).
2. 컴퓨터에서:
   ```bash
   cd mobile
   npm install
   npx expo start          # 휴대폰과 컴퓨터가 같은 Wi-Fi일 때
   npx expo start --tunnel # 다른 네트워크일 때
   ```
3. 화면에 뜬 QR 코드를 찍습니다 (iPhone은 기본 카메라, Android는 Expo Go 안의 QR 스캔).
4. 앱이 열리면 **서버 주소**를 넣습니다. 예: `192.168.0.10:8000` (라즈베리파이의 내부 IP) 또는 `https://note.example.com`.
   서버 없이 쓰려면 **서버 없이 이 기기에서만 쓰기**를 누릅니다. 나중에 더보기 → 서버에서 연결할 수 있습니다.

휴대폰이 집 밖에 있을 때 집의 라즈베리파이에 닿으려면 서버를 HTTPS로 외부에 열어야 합니다(`../docs/raspberry-pi.md`의 HTTPS 부분).

## 설치 파일 만들기 (EAS Build)

Expo Go 없이 홈 화면에 까는 앱이 필요하면 EAS(Expo 클라우드 빌드)를 씁니다. Expo 계정이 필요합니다.

```bash
npx eas-cli@latest login
npx eas-cli@latest build -p android --profile preview   # 바로 설치하는 APK
npx eas-cli@latest build -p ios --profile preview       # iPhone: Apple 개발자 계정 필요(기기 등록)
```

## 되는 것

- 아래 내비바: 노트 · 노트북 · 검색 · 더보기, 오른쪽 아래 코랄 + 버튼으로 새 노트
- 노트 목록: 제목, 미리보기, 날짜, 노트북, 체크리스트 진행(2/5), 사진·첨부 개수, 태그 칩, 정렬(수정일·만든 날·제목)
- 노트 화면: ‹ 뒤로 · 실행 취소 · 다시 실행 · ··· 메뉴, 노트북·태그 줄, 큰 제목, 본문
- 편집기: 웹과 **같은 Tiptap 편집기**를 WebView 안에서 돌려서, 표·첨부·체크리스트가 든 노트를 휴대폰에서 고쳐도 내용이 빠지지 않습니다.
  키보드 위 툴바(체크리스트, 목록, 굵게·기울임·밑줄·취소선, 제목, 링크, 사진·카메라·파일 넣기, 인용, 코드, 표, 구분선, 들여쓰기), 마크다운 자동 서식(`#`, `-`, `1.`, `[]`, `>`)
- 첨부: 사진 보관함·카메라·파일. 이 기기에 먼저 저장하고 동기화 때 서버에 올립니다. 다른 기기에서 넣은 사진은 노트를 열 때 받아 옵니다. 파일 카드를 누르면 공유 시트로 다른 앱에서 엽니다.
- 노트북(스택 묶음, 이름 바꾸기, 스택 지정, 기본 노트북, 삭제), 태그(중첩, 이름 바꾸기, 삭제), 휴지통(복원·영구 삭제·비우기), 바로가기
- 검색: 웹과 같은 문법(`tag:`, `notebook:`, `todo:`, `created:week`, `"구절"`, `(A OR B) -C` …), 검색 저장
- 노트 메뉴: 노트북 옮기기, 태그, 바로가기, 복제, Markdown으로 보내기(공유 시트), 휴지통
- 로그인·가입·비밀번호 재설정 메일, 로그아웃(이 기기 사본 지움, 서버에는 남음). 로그인 전에 쓴 노트는 처음 로그인한 계정으로 올라갑니다.
- 동기화: 웹과 같은 USN 방식(`../src/core/sync.ts`를 그대로 씀). 로그인 직후, 고친 뒤 2초, 30초마다, 앱으로 돌아왔을 때. 실패하면 30초~5분 간격으로 다시 시도. 충돌하면 `(충돌 사본)`을 남깁니다.
- 밝게/어둡게 테마(기기 설정 따르기 기본)

## 구조

```
src/app      화면 (Expo Router: 파일 하나가 화면 하나)
src/lib      기기 저장소(store.ts: SQLite에 쓰는 메모리 사본), 서버·로그인·동기화(server.ts), 첨부 파일(blobs.ts)
src/editor   편집기 WebView와 메시지 형식, editorHtml.ts(자동 생성)
src/ui       공용 조각(목록, 머리줄, 툴바, 메뉴, 대화상자)
editor/      WebView 안 편집기 페이지 원본 (웹의 src/ui/fileNodes.tsx·src/index.css를 같이 씀)
```

- 데이터 모델·검색·동기화·서버 API는 웹의 `../src/core`를 그대로 가져다 씁니다(`@core/...`, metro.config.js).
- `*.web.ts(x)` 파일은 브라우저 미리보기(`npx expo start --web`)용입니다. 기기 앱에서는 쓰지 않습니다.

## 편집기 페이지를 고쳤다면

`editor/` 나 웹의 `src/ui/fileNodes.tsx`, `src/index.css`를 고친 뒤 저장소 루트에서 `npm install`을 한 번 하고:

```bash
cd mobile && npm run editor   # src/editor/editorHtml.ts 다시 만들기
```

## 아직 안 된 것

- 공유(사람 초대·링크)와 '나와 공유됨', 노트 기록(이전 버전) — 웹에서 합니다.
- 실시간 반영(SSE) 대신 30초 주기·앱 복귀 때 동기화합니다.
- 문서 스캔, 홈 화면 위젯, 앱 잠금(암호·Face ID), 오프라인 노트북 지정 — 개발 빌드가 필요한 기능이라 다음 단계입니다.
