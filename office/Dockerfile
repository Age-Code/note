# AI 단톡방 서버. main에 머지되면 GitHub Actions가 linux/arm64로 빌드해 ghcr.io/age-code/office 에 올린다.
FROM python:3.13-slim
LABEL org.opencontainers.image.source=https://github.com/Age-Code/note
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 OFFICE_DB=/data/office.db
WORKDIR /srv
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY app app
RUN useradd --system --uid 10001 office && mkdir /data && chown office /data && chmod 700 /data
USER office
VOLUME /data
EXPOSE 8000
HEALTHCHECK --interval=30s --timeout=5s CMD python -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8000/api/health')"
CMD ["uvicorn", "--factory", "app.main:get_app", "--host", "0.0.0.0", "--port", "8000"]
