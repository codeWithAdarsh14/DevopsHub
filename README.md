# DevOpsHub

A GitHub-integrated developer collaboration and DevOps monitoring platform.

## Project Structure

```text
DevOpsHub/
├── client/          # React + Vite + Tailwind CSS + React Router frontend
├── server/          # Node.js + Express (CommonJS) modular-monolith backend
├── docs/            # Architecture and project documentation
├── .env.example     # Environment variable placeholders
├── .gitignore
└── README.md
```

## Prerequisites

- Node.js (v20+ recommended)
- npm

## Getting Started

### 1. Environment Configuration

Copy `.env.example` to `.env` inside `server/` (and `client/` if customizing `VITE_API_BASE_URL`):

```bash
cp .env.example server/.env
```

Update the placeholder values (such as `DATABASE_URL`) as needed. Never commit `.env` files.

### 2. Backend Setup (`server/`)

```bash
cd server
npm install
npm run dev
```

The backend server runs on `http://localhost:5000` by default (or `npm start` for production).

### 3. Frontend Setup (`client/`)

```bash
cd client
npm install
npm run dev
```

The frontend development server runs on `http://localhost:5173` by default.

## Verifying the Health Endpoint

With the backend running, test the health-check endpoint:

```bash
curl http://localhost:5000/api/health
```

Expected JSON response:

```json
{
  "success": true,
  "message": "DevOpsHub API is healthy",
  "data": {
    "status": "ok",
    "environment": "development",
    "timestamp": "2026-12-20T00:00:00.000Z"
  }
}
```
