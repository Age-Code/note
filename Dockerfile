# note 서버 + 화면을 이미지 하나로. 라즈베리파이(ARM64)에서 그대로 빌드된다.
#   docker compose up -d --build

# 1) 화면 빌드
FROM node:22-bookworm-slim AS web
WORKDIR /web
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY index.html vite.config.ts tsconfig.json ./
COPY public public
COPY src src
RUN npm run build

# 2) 서버
FROM python:3.13-slim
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
