FROM python:3.12-slim
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg nodejs && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY mp4/requirements.txt ./requirements.txt
RUN pip install --no-cache-dir -r requirements.txt
COPY mp4/app.py ./app.py
CMD ["sh", "-c", "gunicorn --bind 0.0.0.0:${PORT:-10000} app:app"]
