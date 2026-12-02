FROM node:20-alpine
WORKDIR /app
COPY package.json ./
COPY tsconfig.json ./tsconfig.json
COPY src ./src
COPY langgraph.json ./langgraph.json
# CopilotKit's SDK declares optional peers that npm's strict peer resolution rejects.
RUN npm install --legacy-peer-deps
RUN npm run build --if-present
RUN touch .env
CMD ["sh","-c","npx @langchain/langgraph-cli dev --host 0.0.0.0 --port ${PORT:-10000} --no-browser"]
