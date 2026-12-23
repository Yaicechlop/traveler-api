# syntax=docker/dockerfile:1

# ==============================================================================
# Stage 1: Builder - install Python dependencies into an isolated virtualenv
# ==============================================================================
FROM python:3.13-slim AS builder

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1

WORKDIR /build

RUN python -m venv /opt/venv
ENV PATH="/opt/venv/bin:$PATH"

COPY requirements.txt ./
RUN pip install --upgrade pip \
    && pip install -r requirements.txt

# ==============================================================================
# Stage 2: Runtime - minimal non-root production image
# ==============================================================================
FROM python:3.13-slim AS runtime

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PATH="/opt/venv/bin:$PATH"

# Create non-root user and group with explicit UID/GID 1000:1000
RUN groupadd --gid 1000 appuser \
    && useradd --uid 1000 --gid 1000 --no-create-home --shell /usr/sbin/nologin appuser

WORKDIR /app

# Copy virtual environment and runtime application code with 1000:1000 ownership
COPY --from=builder --chown=1000:1000 /opt/venv /opt/venv
COPY --chown=1000:1000 app ./app

# Ensure /opt/venv and /app are readable and traversable by 1000:1000
RUN chown 1000:1000 /app \
    && chmod -R a+rX /opt/venv /app

USER 1000:1000

EXPOSE 4567

CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "4567"]
