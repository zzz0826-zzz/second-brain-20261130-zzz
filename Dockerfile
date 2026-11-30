FROM node:20-alpine
WORKDIR /app
ENV NODE_ENV=production
COPY package*.json ./
RUN npm ci
COPY . .
RUN npm run build && mkdir -p /app/data
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3000/healthz').then(async r=>{const j=await r.json();process.exit(r.ok&&j.status==='ok'&&j.db==='ok'?0:1)}).catch(()=>process.exit(1))"
CMD ["npm", "start"]
