# 서버(Supabase) 설정

로그인과 동기화를 켜려면 Supabase 프로젝트 하나가 필요합니다. 무료 플랜으로 충분합니다. 설정하지 않으면 앱은 로그인 없이 이 브라우저에만 저장합니다.

## 1. 프로젝트 만들기

1. https://supabase.com 에 가입하고 **New project**를 누릅니다.
2. 이름은 자유(예: `note`), 지역은 가까운 곳(예: Northeast Asia (Seoul)), DB 비밀번호는 아무 값이나 정해 둡니다.

## 2. 테이블과 함수 만들기

1. 왼쪽 메뉴 **SQL Editor** → **New query**.
2. 저장소의 `supabase/migrations/0001_sync.sql` 내용을 전부 붙여 넣고 **Run**.
3. 같은 방법으로 `supabase/migrations/0002_sharing.sql`(노트 공유)도 **Run**. 순서는 0001 → 0002.
   둘 다 여러 번 실행해도 안전합니다.

## 3. 로그인 설정

**Authentication → Sign In / Providers**에서 Email이 켜져 있는지 확인합니다(기본값).

- **Confirm email**: 켜 두면 가입할 때 확인 메일의 링크를 눌러야 로그인됩니다(권장). 혼자 시험할 때는 꺼도 됩니다.
- 기본 메일 발송은 시간당 몇 통으로 제한됩니다. 여러 사람이 쓸 거라면 **Authentication → Emails → SMTP Settings**에 자체 메일 서버를 넣으세요.

**Authentication → URL Configuration**

- **Site URL**: 앱 주소. 개발 중이면 `http://localhost:5173`, 배포하면 그 주소.
- **Redirect URLs**: 위 주소들을 모두 추가합니다(확인 메일·비밀번호 재설정 링크가 이 주소로 돌아옵니다).

## 4. 앱에 키 넣기

**Project Settings → API Keys**(또는 프로젝트 홈의 **Connect**)에서 Project URL과 anon(공개) 키 또는 publishable 키를 복사해, 저장소 맨 위에 `.env.local` 파일을 만듭니다.

```
VITE_SUPABASE_URL=https://프로젝트ID.supabase.co
VITE_SUPABASE_ANON_KEY=복사한 공개 키
```

- 공개 키는 브라우저에 그대로 실리는 키라 앱에 넣어도 됩니다. 데이터는 행 수준 보안으로 본인 것만 읽히고, 쓰기는 SQL 함수로만 됩니다.
- **service_role / secret 키는 절대 넣지 마세요.**
- `.env.local`은 git에 올라가지 않습니다(`.gitignore`의 `*.local`).

`npm run dev`를 다시 시작하면 로그인 화면이 나옵니다.

## 로컬에서 시험하기 (선택)

Docker가 있으면 Supabase CLI로 같은 서버를 컴퓨터에 띄울 수 있습니다.

```bash
npx supabase init
cp supabase/migrations/0001_sync.sql supabase/migrations/20261206000000_sync.sql   # CLI는 타임스탬프 이름을 씁니다
cp supabase/migrations/0002_sharing.sql supabase/migrations/20261207000000_sharing.sql
npx supabase start          # 끝나면 API URL과 anon 키가 출력됨 → .env.local에 넣기
npm run test:db             # 서버 SQL 테스트 (127.0.0.1:54322 Postgres)
```

## 노트 공유

- 노트 위쪽 **공유** 버튼 → 이메일로 사람 초대(보기 / 편집 / 편집·초대)와 일반 액세스(초대한 사람만 / 링크 있는 누구나 보기 / 편집).
- 초대받은 사람은 **그 이메일로 가입하고 메일 확인을 마친 뒤** 사이드바 **나와 공유됨**에서 봅니다. 초대 메일은 아직 보내지 않으니 직접 알려 주세요.
- 링크는 `앱주소/?share=…` 모양이고 로그인 없이 열립니다. 권한만 바꾸면 링크는 그대로, '초대한 사람만'으로 끄면 그 링크는 막히고 다시 켜면 새 링크가 생깁니다.
- 배포할 때 **Site URL**을 실제 주소로 맞춰야 복사한 링크가 그 주소로 만들어집니다(링크는 지금 연 주소 기준).

## 지금 동기화되지 않는 것

- 바로가기 목록, 정렬·보기 방식, 테마는 기기마다 따로 저장됩니다.
- 첨부 파일은 아직 기능이 없습니다(나중에 Supabase Storage로 붙일 예정).
- 실시간 반영 대신 30초 주기 + 창으로 돌아올 때 동기화합니다. 공유 노트는 15초마다 다시 읽습니다.
- 노트북·스페이스 공유, 초대 메일 발송, 공유된 노트의 오프라인 보기는 아직 없습니다.
