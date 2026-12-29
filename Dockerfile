FROM node:22
WORKDIR /app
COPY package.json package-lock.json ./
RUN GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=url.https://github.com/.insteadOf GIT_CONFIG_VALUE_0=ssh://git@github.com/ npm ci --omit=dev
COPY . .
ENV PORT=3005 NODE_ENV=production
EXPOSE 3005
CMD ["node","server.mjs"]
