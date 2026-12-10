# Standard library only: nothing to install.
FROM python:3.12-slim
ENV PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1
RUN useradd -u 1000 -m app && mkdir /data && chown app:app /data
WORKDIR /app
COPY --chown=app:app blueprint /app/blueprint
USER app
EXPOSE 8000
ENV HOST=0.0.0.0 PORT=8000 STATE_DIR=/data
VOLUME /data
HEALTHCHECK --interval=30s --timeout=5s --start-period=5s --retries=3 \
    CMD python -c "import os,ssl,sys,urllib.request; s='https' if os.environ.get('LAN')=='tls' else 'http'; sys.exit(0 if urllib.request.urlopen(s+'://localhost:8000/healthz', context=ssl._create_unverified_context()).status==200 else 1)"
CMD ["python", "-m", "blueprint"]
