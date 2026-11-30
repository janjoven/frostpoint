FROM node:22-alpine AS build
WORKDIR /app
COPY package*.json ./
RUN npm install --no-audit --no-fund
COPY . .
# 2 GB RAM + 2 GB swap (deploy/install.sh): 700 MB is too small for the PWA step.
RUN NODE_OPTIONS=--max-old-space-size=1536 npm run build

FROM nginx:1.27-alpine
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/dist /usr/share/nginx/html
