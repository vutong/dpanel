FROM alpine:3.21

# Runs cron jobs of sites (docs/runtimes/manifest.md §3 cron) with `docker exec`.
RUN apk add --no-cache python3 docker-cli

WORKDIR /opt/stack

# Script is bind-mounted from the stack volume at runtime.
CMD ["python3", "-u", "/opt/stack/infra/scripts/scheduler.py"]
