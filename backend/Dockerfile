FROM python:3.12-slim

ARG REQUIREMENTS_FILE=requirements-cloud.txt

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PORT=8000

RUN apt-get update && \
    apt-get install -y --no-install-recommends ffmpeg fonts-dejavu-core && \
    rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY ${REQUIREMENTS_FILE} requirements.txt
RUN pip install --no-cache-dir -r requirements.txt

COPY . .

RUN useradd -m -u 10001 bayaan && \
    mkdir -p /app/uploads /app/backups && \
    chown -R bayaan:bayaan /app

USER bayaan

EXPOSE 8000

CMD ["sh", "-c", "python scripts/migrate_db.py && uvicorn main:app --host 0.0.0.0 --port ${PORT:-8000} --workers 1"]
