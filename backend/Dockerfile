# syntax=docker/dockerfile:1
# GradeFlow API. Build from backend/:  docker build -t gradeflow-api .

ARG PYTHON_IMAGE=python:3.13.18-slim-trixie@sha256:168d3a5d10f2152f8e8d77b6843ac82c22a846cfefeef7afdf9aa630404e82a7

# build stage: install the pinned, hash-checked deps into a venv
FROM ${PYTHON_IMAGE} AS build
ENV PIP_NO_CACHE_DIR=1 PIP_DISABLE_PIP_VERSION_CHECK=1
RUN python -m venv /venv
COPY requirements.txt /tmp/requirements.txt
# --require-hashes: every package must match its pinned hash, binary wheels only (no compilers)
RUN /venv/bin/pip install --require-hashes --only-binary=:all: -r /tmp/requirements.txt

# final stage: just the venv and the app, running as an unprivileged user
FROM ${PYTHON_IMAGE}
ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PATH=/venv/bin:$PATH
RUN groupadd --system --gid 10001 app \
 && useradd --system --uid 10001 --gid app --home-dir /app --no-create-home --shell /usr/sbin/nologin app \
 && rm -rf /var/lib/apt/lists/*
COPY --from=build /venv /venv
WORKDIR /app
COPY --chown=root:root alembic.ini ./
COPY --chown=root:root alembic ./alembic
COPY --chown=root:root app ./app
# pip isn't needed at runtime
RUN /venv/bin/python -m pip uninstall -y -q pip \
 && /usr/local/bin/python -m pip uninstall -y -q pip \
 && python -m compileall -q /app/app /app/alembic
USER 10001:10001
EXPOSE 8000
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
  CMD ["python", "-c", "import urllib.request,sys; sys.exit(0 if urllib.request.urlopen('http://127.0.0.1:8000/', timeout=3).status == 200 else 1)"]
# migrations run separately (the compose "migrate" service, as the owner role): alembic upgrade head
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000", \
     "--workers", "1", "--no-server-header", "--no-proxy-headers", \
     "--limit-concurrency", "200", "--timeout-keep-alive", "5"]
