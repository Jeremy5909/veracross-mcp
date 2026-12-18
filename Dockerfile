FROM node:22-slim
WORKDIR /app
ENV NODE_ENV=production PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY src ./src
ENV PORT=8787 VERACROSS_SESSION_FILE=/data/session.json
EXPOSE 8787
CMD ["node", "src/index.js", "--http"]
