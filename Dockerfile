# 使用官方的 Node.js 镜像
FROM node:24.17.0 AS build

# 设置工作目录
WORKDIR /app

# 复制项目文件
RUN npm config set registry https://registry.npmmirror.com/
RUN npm install -g pnpm@10.15.1
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc ./
COPY apps/web/package.json ./apps/web/package.json
COPY packages/ai-ui/package.json ./packages/ai-ui/package.json
COPY packages/ai-composer/package.json ./packages/ai-composer/package.json
COPY packages/base-ui/package.json ./packages/base-ui/package.json
COPY packages/cli/package.json ./packages/cli/package.json
COPY packages/contracts/package.json ./packages/contracts/package.json
COPY packages/editor/package.json ./packages/editor/package.json
COPY packages/icons/package.json ./packages/icons/package.json
COPY packages/ui/package.json ./packages/ui/package.json
RUN pnpm install --frozen-lockfile
COPY . .
ARG VITE_BASE_URL=
ARG SUN_WORLD_SSG_API_BASE_URL=
ARG VITE_TELEMETRY_ENDPOINT=
ENV VITE_BASE_URL=$VITE_BASE_URL
ENV VITE_TELEMETRY_ENDPOINT=$VITE_TELEMETRY_ENDPOINT
ENV SUN_WORLD_SSG_API_BASE_URL=$SUN_WORLD_SSG_API_BASE_URL
RUN pnpm build
# RUN pnpm build:blog


# 使用 Nginx 运行应用
FROM nginx:alpine
COPY --from=0 /app/apps/web/dist /usr/share/nginx/html
COPY deploy/frontend/nginx.conf /etc/nginx/templates/default.conf.template
COPY deploy/frontend/15-blog-api.envsh /docker-entrypoint.d/15-blog-api.envsh
COPY deploy/frontend/blog-api-base.pattern /docker-entrypoint.d/blog-api-base.pattern
ARG VITE_BASE_URL
ENV BLOG_BROWSER_API_BASE=$VITE_BASE_URL
EXPOSE 80
CMD ["nginx", "-g", "daemon off;"]
