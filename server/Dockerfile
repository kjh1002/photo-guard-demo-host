FROM python:3.12-slim
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
WORKDIR /srv
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY app ./app
RUN useradd --system --uid 10001 app && mkdir -p /srv/data && chown app /srv/data
USER app
# X-Forwarded-* 는 Caddy 네트워크(172.30.250.0/24)에서 온 것만 신뢰한다 ('*' 금지). 운영에서 환경변수로 덮어쓸 수 있다
ENV FORWARDED_ALLOW_IPS=172.30.250.0/24
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000", "--no-access-log", "--proxy-headers"]
