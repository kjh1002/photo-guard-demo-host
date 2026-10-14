FROM python:3.12-slim
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
WORKDIR /srv
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY app ./app
RUN useradd --system --uid 10001 app && mkdir -p /srv/data && chown app /srv/data
USER app
# X-Forwarded-* 는 앞단 Caddy 가 있는 망에서 온 것만 신뢰한다 ('*' 금지). 실제 대역은 compose.yaml 이 FORWARDED_ALLOW_IPS 로 넣는다 (아래는 기본값)
ENV FORWARDED_ALLOW_IPS=172.30.250.0/24
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000", "--no-access-log", "--proxy-headers"]
