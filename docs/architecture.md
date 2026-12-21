# DevOpsHub Architecture

DevOpsHub follows a **modular-monolith** architecture:

- `client/`: Independent React (Vite, JavaScript, Tailwind CSS, React Router) SPA.
- `server/src/`: Express.js (CommonJS) API organized by domain modules (`src/modules/`), shared middleware (`src/middleware/`), configuration (`src/config/`), and routing (`src/routes/`).
- `server/prisma/`: Prisma schema and database migrations (models to be added in subsequent phases).
- `server/worker/`: Reserved for future background job processing.
