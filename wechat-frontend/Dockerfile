FROM docker.m.daocloud.io/library/node:20-alpine AS builder

WORKDIR /app

COPY package.json ./

RUN npm config set registry https://registry.npmmirror.com && npm install

COPY index.html vite.config.js ./
COPY src/ ./src/

ARG VITE_API_URL=http://39.97.242.10:8002
ARG VITE_WS_URL=ws://39.97.242.10:8002/ws
ENV VITE_API_URL=$VITE_API_URL
ENV VITE_WS_URL=$VITE_WS_URL

RUN npm run build

FROM docker.m.daocloud.io/library/nginx:alpine

COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=builder /app/dist /usr/share/nginx/html

EXPOSE 80

CMD ["nginx", "-g", "daemon off;"]