# Stage 1: Build frontend
FROM node:22-alpine AS build
WORKDIR /app
COPY package*.json ./
RUN npm install --ignore-scripts
COPY . .

# Default language of the interface (en or de, empty = en); Vite builds it into the app
ARG BOARD_LANGUAGE=
ENV VITE_BOARD_LANGUAGE=$BOARD_LANGUAGE
RUN npx vite build

# Stage 2: Sync server
FROM node:22-alpine AS sync
WORKDIR /app
COPY package*.json ./
RUN npm install --ignore-scripts --omit=dev && npm install tsx --ignore-scripts
COPY server ./server
RUN mkdir -p /app/server/data
EXPOSE 3002
CMD ["npx", "tsx", "server/sync.ts"]

# Stage 3: Nginx with built frontend
FROM nginx:alpine AS web
COPY --from=build /app/dist /usr/share/nginx/html
COPY nginx.conf /etc/nginx/conf.d/default.conf
EXPOSE 80
