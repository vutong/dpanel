# Node preset (docs/runtimes, giai đoạn 6): Nuxt / Nitro sites. Built with the repository as
# context (docker build -f infra/docker/presets/node/Dockerfile apps/<domain>).
# Env values are not available while building (isolation.md §4); they are set when the
# container starts (env group "app"). Runs as the unprivileged "node" user.
FROM node:22-alpine

RUN mkdir -p /app && chown node:node /app
WORKDIR /app
USER node

COPY --chown=node:node . .

# Clean install: node_modules / .output left in the folder by an older setup are not reused.
# devDependencies are needed by `nuxt build`; npm install when there is no lockfile.
RUN rm -rf node_modules .output \
  && if [ -f package-lock.json ]; then npm ci --include=dev; else npm install --include=dev; fi

RUN npm run build
RUN test -f .output/server/index.mjs \
  || (echo "[dpanel] missing .output/server/index.mjs — the Node runtime needs a Nuxt / Nitro app"; exit 1)

ENV NODE_ENV=production HOST=0.0.0.0 PORT=3000 NITRO_HOST=0.0.0.0 NITRO_PORT=3000
EXPOSE 3000
CMD ["node", ".output/server/index.mjs"]
