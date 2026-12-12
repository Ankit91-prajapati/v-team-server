# Veloryn Server

Express + TypeScript + MongoDB backend for the Veloryn dashboard, written as a **simple MVC** project.

## How a request flows

```
Request  ->  routes/index.ts  ->  middleware  ->  controller  ->  model (MongoDB)  ->  view  ->  JSON reply
             "which URL?"        "logged in?     "the logic"      "the data"          "the shape
                                  right role?"                                         the UI wants"
```

| Part | Folder | What it does |
|---|---|---|
| **M**odel | `src/models/` | Describes the data saved in MongoDB (fields, defaults, validation). One file per collection. |
| **V**iew | `src/views/index.ts` | Turns a database record into the JSON the frontend shows (dates become "Aug 12", ids become `id`...). |
| **C**ontroller | `src/controllers/` | The logic for each URL: read the request, use the model, send the reply. One file per feature. |
| Routes | `src/routes/index.ts` | **The whole API on one page**: `api.get("/tasks", tasks.list)`. Start reading here. |

Supporting code: `middleware/` (login check, roles, errors, rate limit), `services/` (audit trail, notifications, WebSocket, Gemini AI copilot, first-run setup), `utils/` (small helpers, date formatting), `config/` (env + database).

```
src/
  server.ts            starts everything
  app.ts               Express setup (security, JSON, CORS, routes, errors)
  config/              env.ts, db.ts
  routes/index.ts      every URL -> controller function
  controllers/         auth, user, project, task, meeting, chat, doc, approval,
                       notification, integration, dashboard, search, copilot, admin
  models/              User, Project, Task, Meeting, Message, Channel, Doc,
                       Approval, Notification, AuditLog, Integration
  views/index.ts       JSON shapes for the frontend
  middleware/          auth.ts, error.ts, rateLimit.ts
  services/            audit, notify, socket, gemini, copilot, bootstrap
  utils/               helpers.ts, dates.ts
  seed.ts              demo data
```

### How project completion % works

`progress` on a project is **calculated, never typed in**: `tickets marked done / all tickets x 100`
(`src/services/progress.ts`). It is recalculated whenever a ticket is created, edited, moved to another
project, moved between columns or deleted, and once on every server start (so old hand-typed values are healed).
When the last open ticket is closed the project becomes **Completed** automatically; a new or re-opened ticket
brings it back to **On track**. `At risk` / `Blocked` stay manual (managers set them). `PATCH /projects/:id`
ignores `progress`, and refuses `status: "Completed"` while tickets are still open.

### A typical controller (read `controllers/projectController.ts`)

```ts
export const update = asyncHandler(async (req, res) => {
  const project = found(await Project.findById(req.params.id), "Project"); // 404 if missing
  checkOwner(req.user, project.owner);                                     // 403 if not allowed
  Object.assign(project, pick(req.body, FIELDS));                          // copy only allowed fields
  await project.save();                                                    // schema validates here
  audit(req, "Updated project", project.name);                             // audit trail
  res.json(project);
});
```

Validation lives in the **model** (`required`, `maxlength`, `enum`...). A bad value throws, and `middleware/error.ts` turns it into a `400 { "message": "..." }`.

### Adding a new feature (e.g. "Notes")
1. `models/Note.ts` – define the fields.
2. `controllers/noteController.ts` – write `list`, `create`, ...
3. `routes/index.ts` – add `api.get("/notes", notes.list)` etc.
4. (optional) add a `noteView` in `views/index.ts` if the UI needs a special shape.

## Quick start

```bash
cp .env.example .env        # set JWT_SECRET and ADMIN_PASSWORD
npm install
npm run seed                # optional demo data
npm run dev                 # http://localhost:5000/api
```

No local MongoDB? `docker compose up -d mongo` (or run everything with `docker compose up --build`).

On first start an admin is created from `ADMIN_EMAIL` / `ADMIN_PASSWORD`.
Demo users after seeding: `sarah.johnson@demo.veloryn` (manager), `alice.chen@demo.veloryn`, ... — password `Password123!`.

Scripts: `dev` · `build` · `start` · `typecheck` · `seed` · `seed:reset`

Frontend `.env.local`:
```
NEXT_PUBLIC_API_URL=http://localhost:5000/api
NEXT_PUBLIC_WS_URL=ws://localhost:5000/ws
```
If the frontend runs on another origin, add it to `CLIENT_URL` in `.env`.

## AI Copilot with Gemini

1. Get a free key at <https://aistudio.google.com/apikey>.
2. Put it in `.env`:
   ```
   GEMINI_API_KEY=your-key
   GEMINI_MODEL=gemini-3.8-flash
   ```
3. Restart, then call `POST /api/copilot/chat` with `{ "prompt": "Which projects need attention?" }`.

The chat is multi-turn (send the earlier turns as `history`), is given your live projects / tickets / workload / integrations as context, streams over `/copilot/chat/stream`, and falls back to `GEMINI_FALLBACK_MODEL` if the main model is busy or retired.
The reply is `{ reply, source, model }`. `source` is `"gemini"` when Gemini answered, or `"rules"` when there is no key or Gemini failed (the real reason is printed in the server log, e.g. a wrong key or a retired model name).
The code is only `services/gemini.ts` (one HTTP call) and `services/copilot.ts` (builds a short summary of your projects and sends it with the question).
Google retires models from time to time: if the log says the model was not found, pick a current one from <https://ai.google.dev/gemini-api/docs/models> and change `GEMINI_MODEL`.

## Integrations (many accounts per platform)

A **connection** is one account on one platform owned by one team. A workspace can hold many of the same provider
(e.g. three different GitHub organisations), each with its own token, team and linked projects.

- The catalogue is `src/services/providers.ts`. Add a platform = add one entry (its form fields + a `verify` function).
  The UI form is generated from it. Available: GitHub, GitLab, Bitbucket, Jira, Linear, Notion, Figma, Slack, Microsoft Teams, custom webhook.
  Google / Outlook Calendar are listed as "soon" (they need OAuth).
- Credentials are **verified before saving**, encrypted with AES-256-GCM (`ENCRYPTION_KEY`, or `JWT_SECRET`), and never returned by the API (only `••••1234`).
- Outbound URLs are checked against SSRF: https only, no private / loopback addresses (`ALLOW_PRIVATE_INTEGRATION_HOSTS=true` to allow a LAN GitHub Enterprise).
- **GitHub sync** imports open issues as tickets in the first linked project; when an imported issue closes on GitHub its ticket becomes done, so the project % follows the repository.
- **Slack / Teams / webhook** connections receive a message when a ticket is completed or a project reaches 100% (only for their linked projects, or all if none are linked).

## Roles

| Role | Can do |
|---|---|
| `admin` | Everything: users & roles, audit log, integrations, delete channels, admin overview |
| `manager` | Edit/delete any project, task, meeting, doc; decide approvals; create channels |
| `member` | Create and edit their own items, chat, search, view everything else |

Public sign-up (`POST /auth/register` with `name, email, password, groupName`) creates a new group and makes the signer its `head`. The head then adds their own members. Set `ALLOW_REGISTRATION=false` to close it.

## API (all under `/api`, JSON, header `Authorization: Bearer <token>` unless public)

| Area | Endpoints |
|---|---|
| Health | `GET /health` (public) |
| Auth | `POST /auth/register` · `POST /auth/login` (public) · `GET/PATCH /auth/me` · `POST /auth/change-password` |
| Users | `GET /users` · admin: `POST /users` · `PATCH /users/:id` · `DELETE /users/:id` |
| Dashboard | `GET /dashboard` |
| Projects | `GET/POST /projects` · `GET/PATCH/DELETE /projects/:id` |
| Tasks | `GET /tasks/board` · `GET/POST /tasks` · `GET/PATCH/DELETE /tasks/:id` · `PATCH /tasks/:id/status` |
| Meetings | `GET /meetings?scope=upcoming\|past\|all` · `POST` · `GET/PATCH/DELETE /meetings/:id` |
| Chat | `GET /messages?channel=general` · `POST /messages` · `DELETE /messages/:id` · `GET/POST /channels` · `DELETE /channels/:id` |
| Knowledge | `GET/POST /docs` · `GET/PATCH/DELETE /docs/:id` · `GET /search?q=` |
| Approvals | `GET /approvals?status=pending\|approved\|rejected\|all` · `POST /approvals` · manager/admin: `PATCH /approvals/:id/decision` `{decision}` |
| Integrations | `GET /integrations/providers` (catalogue + form fields) · `GET /integrations` · admin/manager: `POST /integrations` · `PATCH/DELETE /integrations/:id` · `POST /integrations/:id/test` · `POST /integrations/:id/sync` (GitHub issues -> tickets) |
| Notifications | `GET /notifications` · `GET /notifications/unread-count` · `PATCH /notifications/read-all` · `PATCH /notifications/:id/read` · `DELETE /notifications/:id` |
| Audit log | admin: `GET /audit-logs?page&limit&actor&action&status` (total in `X-Total-Count`) |
| AI Copilot | `GET /copilot/insights` · `GET /copilot/status` · `POST /copilot/chat` `{prompt, history?}` -> `{reply, source, model}` · `POST /copilot/chat/stream` (Server-Sent Events) |
| Admin | admin: `GET /admin/overview` |

**WebSocket** `ws://host:5000/ws?token=<JWT>`
- send `{ "type": "chat", "message": { "text": "hi", "channel": "general" } }`
- receive `{ "type": "chat", "message": {...} }` and `{ "type": "notification", "notification": {...} }`

Errors are always `{ "message": "..." }`. Statuses: 400 invalid, 401 not signed in, 403 no permission, 404 not found, 409 already exists.

## Notes
- **Audit trail:** create/update/delete, login, role changes and approvals are recorded automatically (`services/audit.ts`).
- **Notifications** are created for task assignment, meeting invites and approval decisions, and pushed live over the socket.
- **AI Copilot (Google Gemini):** works with no key (rule-based insights). Set `GEMINI_API_KEY` for real answers, see below.
- **TypeScript is kept light:** `strict` is off and most functions have no type annotations, so you can read it like plain JavaScript.
- **Search** is a simple keyword search (`controllers/searchController.ts`).
