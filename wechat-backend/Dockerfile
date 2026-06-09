FROM docker.m.daocloud.io/library/python:3.11-slim

RUN sed -i 's|http://deb.debian.org|http://mirrors.aliyun.com|g' /etc/apt/sources.list.d/debian.sources \
    && apt-get update && apt-get install -y --no-install-recommends \
    ffmpeg \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt -i https://pypi.tuna.tsinghua.edu.cn/simple

COPY main.py .

RUN mkdir -p /app/data /app/.whisper-cache

ENV DB_PATH=/app/data/wechat.db
ENV WHISPER_MODEL=tiny
ENV WHISPER_CACHE=/app/.whisper-cache

EXPOSE 8002

CMD ["uvicorn", "main:app", "--host", "0.0.0.0", "--port", "8002"]