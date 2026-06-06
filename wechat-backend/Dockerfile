FROM python:3.11-slim

# 安装系统依赖
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# 安装 Python 依赖
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

# 复制后端代码
COPY *.py .
COPY *.json . 2>/dev/null; exit 0

# 环境变量
ENV DEEPSEEK_API_KEY=sk-f3f470a619714e5bb4e1b8c39b5ed767

EXPOSE 8002

CMD ["python", "main.py"]
