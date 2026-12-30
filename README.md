# Monolve

Official website of Monolve, a software and IT services company. One solution for your many problems.

A static frontend and a Node.js API, served together by one web service, with a PostgreSQL database.

```
frontend/            Website (HTML, CSS, JavaScript, no build step)
  index.html, style.css, script.js, assets/
  syntriq/                       demo page for Syntriq
  admin/             Enquiry inbox, at /admin
backend/             Express API, also serves frontend/
  src/               server, app (routes), auth, db, validation, config, logger
  migrations/        SQL files, applied in name order at startup
  test/              API tests
render.yaml          Render Blueprint
vercel.json          Keeps a Vercel deployment of frontend/ working
```

## Run locally

Needs Node.js 22 and PostgreSQL. Create an empty database, then:

```bash
cd backend
npm install
cp .env.example .env    # then fill in DATABASE_URL, ADMIN_EMAIL and ADMIN_PASSWORD
npm run dev
```

The site is at http://localhost:3000 and the inbox at http://localhost:3000/admin.

## Test

Use a disposable database. Its tables are dropped on every run.

```bash
TEST_DATABASE_URL=postgres://user:password@localhost:5432/monolve_test npm test
```

## API

| Method | Path | Access | Purpose |
| --- | --- | --- | --- |
| GET | `/healthz` | public | The process is running (Render health check) |
| GET | `/api/health` | public | The database is reachable and migrated |
| POST | `/api/enquiries` | public, rate limited | Submit the contact form |
| POST | `/api/auth/login` | public, growing waits | Sign in |
| POST | `/api/auth/logout` | public | Sign out |
| GET | `/api/auth/me` | admin | Current account |
| GET | `/api/admin/enquiries?status=&page=` | admin | List enquiries |
| PATCH | `/api/admin/enquiries/:id` | admin | Set status: `new`, `replied` or `closed` |
| DELETE | `/api/admin/enquiries/:id` | admin | Delete an enquiry |

Tables: `enquiries`, `admins`, `sessions`, `login_attempts`, and `schema_migrations`.

## Deploy on Render

In the Render Dashboard choose **New > Blueprint** and select this repository. Render reads `render.yaml`,
asks for `ADMIN_EMAIL`, and generates `ADMIN_PASSWORD`. Find the password under the `monolve` service's
**Environment** page. Later pushes to the connected branch deploy automatically.

Automatic deploys need GitHub connected under **Account Settings > Git Deployment Credentials**, with access to
this repository. If a push does not start a deploy, use **Manual Deploy > Deploy latest commit** on the service.

Free plan limits: the service sleeps after 15 minutes without traffic, so the next visit is slow, and
**a free database expires 30 days after creation**. Upgrade the database before then to keep your enquiries.

## Maintain

- **Site text, email address, demo links:** the arrays and `CONFIG` at the top of `frontend/script.js`.
- **Syntriq demo page:** `frontend/syntriq/`. Its pictures are real Syntriq screens with made-up data. Never use screens from a real gym.
  The live demo it links to is the Render service `syntriq-demo`, kept in the Syntriq repository under `demo/`.
- **Admin email or password:** change it on Render's Environment page. The account updates on restart and all sessions end.
- **Sign-in limits:** the waits are 15 seconds after 5 wrong passwords in total, 30 seconds after 10, 1 minute after 14,
  5 minutes after 17 and 15 minutes after 19. The 20th locks sign-in from that internet connection until `ADMIN_PASSWORD`
  is changed. Other connections are not affected.
- **Database changes:** add a new numbered file to `backend/migrations/`. Never edit one that has been deployed.
- **Dependencies:** run `npm outdated` and `npm audit` in `backend/`, then the tests.
