# 第一阶段：构建前端
FROM node:20-alpine AS builder

ARG VITE_API_URL=http://123.57.214.85:18002/api
ARG VITE_WS_URL=ws://123.57.214.85:18002/ws

ENV VITE_API_URL=$VITE_API_URL
ENV VITE_WS_URL=$VITE_WS_URL

WORKDIR /app

COPY package.json package-lock.json* ./
RUN npm install

COPY . .
RUN npm run build

# 第二阶段：Nginx 服务
FROM nginx:alpine

COPY --from=builder /app/dist /usr/share/nginx/html
COPY nginx.conf /etc/nginx/conf.d/default.conf

EXPOSE 80

CMD ["nginx", "-g", "daemon off;"]
