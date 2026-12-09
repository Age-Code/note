# note 서버 + 화면을 이미지 하나로.
# main에 머지되면 GitHub Actions가 linux/arm64로 빌드해 ghcr.io/age-code/evernote 에 올린다
# (.github/workflows/server-image.yml). 라즈베리파이는 받아서 교체만 한다(docs/raspberry-pi.md).
# 직접 빌드도 된다: docker build -t ghcr.io/age-code/evernote:latest .

# 1) 화면 빌드. 결과물(HTML·JS)은 CPU 종류와 상관없으므로 빌드하는 기계의 플랫폼에서 돌린다(에뮬레이션 없이 빠르게).
FROM --platform=$BUILDPLATFORM node:22-bookworm-slim AS web
WORKDIR /web
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY index.html vite.config.ts tsconfig.json ./
COPY public public
COPY src src
RUN npm run build

# 2) 서버
FROM python:3.13-slim
LABEL org.opencontainers.image.source=https://github.com/Age-Code/evernote
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 \
    NOTE_DB=/data/note.db NOTE_STATIC_DIR=/app/web
WORKDIR /app
COPY server/requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY server/app app
COPY --from=web /web/dist web
RUN useradd --system --uid 10001 note && mkdir /data && chown note /data
USER note
VOLUME /data
EXPOSE 8000
HEALTHCHECK --interval=30s --timeout=5s CMD python -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8000/api/health')"
# 워커는 하나만 (SQLite 한 파일 + 메모리 속 요청 제한). 라즈베리파이엔 이것으로 충분하다.
CMD ["uvicorn", "--factory", "app.main:get_app", "--host", "0.0.0.0", "--port", "8000", "--proxy-headers"]
