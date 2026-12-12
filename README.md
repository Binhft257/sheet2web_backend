# Sheet2Web

Sheet2Web is a NestJS backend API for turning public or OAuth-connected Google Sheets into publishable web views. It provides user authentication, Google Sheets data-source syncing, view publishing, viewer dashboards, viewer/editor permissions, queued cell editing, share tokens, and public embed access.

## Table of Contents

- [About The Project](#about-the-project)
- [Tech Stack](#tech-stack)
- [Current Features](#current-features)
- [System Flow](#system-flow)
- [Google Sheets Request Budgets](#google-sheets-request-budgets)
- [Getting Started](#getting-started)
- [Environment Variables](#environment-variables)
- [Running The Project](#running-the-project)
- [Usage](#usage)
- [API Endpoints](#api-endpoints)
- [Project Structure](#project-structure)
- [Scripts](#scripts)
- [Notes](#notes)

## About The Project

This project is a backend API built with NestJS and TypeScript. It lets authenticated users connect Google Sheets as data sources, preserve cell data and layout in published snapshots, create views from full sheets or ranges, and share them by slug with owner, permission, or share-token access. Google OAuth supports private source sheets and writes through the source owner's connected account; a source sheet's visibility is independent of a published view's access mode.

## Tech Stack

- NestJS 11
- TypeScript
- TypeORM
- PostgreSQL (`pg`)
- Passport Local and Passport JWT
- JWT (`@nestjs/jwt`)
- Class Validator and Class Transformer
- Swagger/OpenAPI (`@nestjs/swagger`, `swagger-ui-express`)
- Google Sheets API (`googleapis`)
- Nest Config Module
- Nest Mailer Module with Handlebars templates
- Bcrypt
- Day.js
- UUID
- Jest
- ESLint and Prettier

## Current Features

- User registration, login, activation-code verification, activation-code retry, forgot-password, and reset-password flows.
- Password hashing with `bcrypt`.
- JWT access token generation and validation.
- Global JWT protection with `APP_GUARD`, with selected public routes using `@Public()`.
- Global role checking with `RolesGuard`; admin-only routes currently exist in the users module.
- Swagger UI served at `/api/docs`.
- PostgreSQL persistence through TypeORM entities, repositories, transactions, and query builders.
- Google Sheets data-source creation from a Google Sheet URL.
- Google OAuth connections for private sources, with encrypted refresh-token storage and connection management.
- Google Sheet metadata sync, including spreadsheet title and sheet/tab metadata.
- Data-source listing with pagination, search, and status filtering.
- Data-source updating, soft deletion, sheet listing, and data preview.
- View creation, owner listing, updating, publishing, automatic republishing, and published snapshot storage.
- Public view access by slug through `/api/v/:slug`.
- Optional authenticated access detection on public views.
- Private published view access by owner, explicit permission, or valid share token.
- Viewer dashboard and viewer listing for views explicitly shared through permissions.
- View permissions by user email, with `viewer` and `editor` roles.
- Manual cell-save batches, revision checks, durable change logs, and a background write worker.
- Viewer presence for owners and viewers, with background synchronization paused when nobody is watching.
- Conditional snapshot responses with ETag/304 and public-only embed access.
- Share-token creation, listing, and revocation.
- Mail sending for account activation and password reset.

## System Flow

### Authentication Flow

1. A user registers with email, password, and full name.
2. The server hashes the password and creates an inactive user.
3. The server sends an activation code by email.
4. The user verifies the activation code.
5. The user logs in with email and password.
6. `LocalAuthGuard` validates the credentials.
7. `AuthService` creates a JWT payload containing `sub`, `email`, and `role`.
8. The client sends the token in the `Authorization` header.
9. `JwtStrategy` validates the token.
10. The validated user payload is attached to `req.user`.
11. `RolesGuard` checks `@Roles(...)` metadata when a route requires a role.

### Sheet-to-Web Flow

1. An authenticated user creates a data source with a Google Sheet URL.
2. The server extracts the Google spreadsheet ID from the URL.
3. `GoogleSheetsService` reads spreadsheet metadata using `GOOGLE_SHEETS_API_KEY` for public sources, or the owner's selected Google OAuth connection.
4. The server stores the data source and its sheet tabs.
5. The user creates a view from a data source and source sheet.
6. The user publishes the view.
7. The server reads the selected full sheet or range, including cell values, formatting, dimensions, and merged cells, and builds a `GridLayout`.
8. The server stores the published data and layout as a current `ViewSnapshot`. Background refreshes reuse the current snapshot when content is unchanged. When a new snapshot is saved, retention keeps the five latest versions for that view.
9. A published view can be opened through `/api/v/:slug`.
10. Private views require ownership, explicit permission, or a valid `shareToken` query parameter.
11. `ViewSyncScheduler` refreshes published views with active viewer sessions, normally every 60 seconds. Preview, explicit publishing and refreshing snapshots after writes do not require an active viewer.
12. `/api/v/:slug/embed` serves public published views in read-only mode. A private source sheet can back a public embed, but a private view cannot be embedded, even with an owner token or share token.

### Google Connection and Editing Flow

1. A signed-in owner starts a connection through `POST /api/google-connections/authorize`; the frontend opens the returned Google consent URL.
2. OAuth requests `openid`, `email`, and `https://www.googleapis.com/auth/spreadsheets`.
3. The frontend callback forwards `code` and `state` to `POST /api/google-connections/callback`. The backend checks the owner-bound, expiring state and PKCE verifier, exchanges the code, and verifies the Google identity and granted scope.
4. The backend stores the refresh token encrypted with AES-256-GCM in `google_connections`; connection responses expose connection details without refresh tokens or the Client Secret.
5. The owner creates or updates a data source with `googleConnectionId`. Google still controls whether that account can read or edit the actual spreadsheet.
6. The owner grants a registered Sheet2Web user `viewer` or `editor` access. The recipient signs in with that email; recipients do not need to connect their own Google accounts to edit through the source owner's connection.
7. With writing enabled and an active source connection, an owner/editor loads `edit-context`, edits allowed cells locally, then explicitly saves a batch. Editing alone does not submit a write.
8. The backend persists the batch, checks permissions and the base revision, and writes the changed cells through the worker. Batch status is `pending`, `applied`, or `error`; successful writes trigger snapshot refresh. Google can still reject a write if the connected account lacks edit access.

## Google Sheets Request Budgets

Read and write requests have separate per-minute limits. Each value below applies independently to reads and writes ([Google Sheets API limits](https://developers.google.com/workspace/sheets/api/limits)):

| Scope | Google limit/minute | Sheet2Web default/minute |
| --- | ---: | ---: |
| Project | 300 | 250 |
| Google account per project | 60 | 50 |

Application budgets are configured through the variables in [Environment Variables](#environment-variables).

The backend synchronizes views with active viewers every **60 seconds by default**, or at a longer configured view interval. Scheduled Google reads pause when nobody is watching. Frontend snapshot polling reads stored snapshots independently of this sync interval.

When request capacity is exceeded, direct operations display: **“Đang có nhiều yêu cầu. Vui lòng thử lại.”**

## Getting Started

### Prerequisites

- Node.js compatible with NestJS 11 and TypeScript target `ES2023`
- npm
- PostgreSQL database
- Google Sheets API key for public sources; a Google OAuth web client for private sources and editing
- SMTP credentials for activation and password reset emails

### Installation

```bash
npm install
```

## Environment Variables

The project reads configuration through `ConfigService`. Create a `.env` file in the project root using `.env.example`. With `NODE_ENV=production`, the app reads `.env.production` instead. The values below are placeholders; keep real secrets out of Git and the frontend bundle.

```env
PORT=3000
DATABASE_URL=postgresql://username:password@localhost:5432/sheet2web

JWT_SECRET=your_jwt_secret
JWT_ACCESS_TOKEN_EXPIRED=3600

GOOGLE_SHEETS_API_KEY=your_google_sheets_api_key

GOOGLE_OAUTH_CLIENT_ID=your_google_oauth_client_id
GOOGLE_OAUTH_CLIENT_SECRET=your_google_oauth_client_secret
GOOGLE_OAUTH_REDIRECT_URI=http://localhost:3001/api/google-connections/callback
GOOGLE_TOKEN_ENCRYPTION_KEY=your_base64_encoded_32_byte_key

SHEET2WEB_WRITE_ENABLED=false
SHEET2WEB_SYNC_ENABLED=true
SHEET2WEB_GOOGLE_PROJECT_READ_RPM=250
SHEET2WEB_GOOGLE_PROJECT_WRITE_RPM=250
SHEET2WEB_GOOGLE_ACCOUNT_READ_RPM=50
SHEET2WEB_GOOGLE_ACCOUNT_WRITE_RPM=50

MAIL_HOST=smtp.example.com
MAIL_PORT=465
MAIL_USER=your_mail_user
MAIL_PASS=your_mail_password
MAIL_FROM="Sheet2Web <no-reply@example.com>"
```

Notes:

- `PORT` is required by `main.ts`.
- `DATABASE_URL` is used by TypeORM with `type: 'postgres'`.
- `JWT_ACCESS_TOKEN_EXPIRED` is converted to a number before being passed to JWT sign options.
- `MAIL_PORT` is converted to a number in the mailer config.
- API-key sources must be publicly readable. OAuth sources use the selected connected account's permissions instead.
- `GOOGLE_OAUTH_REDIRECT_URI` is the **frontend callback**, not a backend URL. This example uses frontend port `3001` and backend port `3000`; use the frontend's actual origin and deployment base path. Register that exact callback URI in the Google OAuth web client, and enable the Google Sheets API in the credentials' project.
- `GOOGLE_TOKEN_ENCRYPTION_KEY` must decode to 32 bytes. Generate it once with `node -e "console.log(require('node:crypto').randomBytes(32).toString('base64'))"`, save it privately, and keep it stable so existing refresh tokens remain readable.
- `SHEET2WEB_WRITE_ENABLED` defaults to disabled; only the exact value `true` enables editing and the write worker. Configure OAuth and ensure the database schema matches the entities, including `google_connections` and the cell-change queue indexes, before enabling it.
- `SHEET2WEB_SYNC_ENABLED=false` disables the scheduled sync loop and viewer-triggered wake-ups. Explicit publishing and write-triggered refreshes are separate operations.
- Optional scheduler settings: `SHEET2WEB_MIN_SYNC_SECONDS` (default `60`, range `30`–`3600`), `SHEET2WEB_DEFAULT_SYNC_SECONDS` (default `60`, used for views without a valid interval), and `SHEET2WEB_SYNC_CONCURRENCY` (default `2`, range `1`–`4`). A longer per-view interval still takes precedence over the minimum.
- The app does not create or migrate the database schema on startup (`synchronize: false`). Apply schema changes separately before using new persistence features.

## Running The Project

```bash
# Development
npm run start:dev

# Standard start
npm run start

# Build
npm run build

# Production
npm run start:prod
```

## Usage

Most API routes use the global prefix:

```txt
http://localhost:3000/api
```

Swagger UI is available at:

```txt
http://localhost:3000/api/docs
```

Swagger discovers routes from controllers. Request fields are described in the endpoint tables, examples below, and DTOs in source.

### Login Example

```http
POST /api/auth/login
Content-Type: application/json
```

```json
{
  "email": "user@example.com",
  "passwordHash": "plain_password"
}
```

Successful login returns an access token:

```json
{
  "access_token": "<jwt_access_token>"
}
```

Send the token to protected routes:

```http
Authorization: Bearer <access_token>
```

### Create Data Source Example

```http
POST /api/data-sources
Authorization: Bearer <access_token>
Content-Type: application/json
```

```json
{
  "sourceUrl": "https://docs.google.com/spreadsheets/d/<spreadsheet_id>/edit",
  "title": "Sales Sheet"
}
```

For a private source or write-back, first complete Google OAuth, then include the owner's connection ID:

```json
{
  "sourceUrl": "https://docs.google.com/spreadsheets/d/<spreadsheet_id>/edit",
  "title": "Sales Sheet",
  "googleConnectionId": "00000000-0000-0000-0000-000000000000"
}
```

`googleConnectionId` can also be set with `PATCH /api/data-sources/:id` to connect an existing source. Omitting it on create uses public API-key access; setting it to `null` on update switches back to public access and requires the sheet to be publicly readable.

### Create View Example

```http
POST /api/views
Authorization: Bearer <access_token>
Content-Type: application/json
```

```json
{
  "dataSourceId": "00000000-0000-0000-0000-000000000000",
  "sourceSheetId": "00000000-0000-0000-0000-000000000000",
  "name": "Public Sales View",
  "selectionType": "range",
  "rangeA1Notation": "A1:D20",
  "accessMode": "public",
  "useFirstRowAsHeader": true
}
```

### Save Cell Changes Example

1. Read `GET /api/views/:viewId/edit-context` with an owner/editor token. Use its `revision` as `baseRevision` and choose a cell listed in `cells`.
2. Submit `POST /api/views/:viewId/cell-changes` with a fresh UUID `batchId`:

```json
{
  "batchId": "00000000-0000-0000-0000-000000000000",
  "baseRevision": "<64-character revision from edit-context>",
  "changes": [{ "row": 1, "column": 0, "value": "Updated value" }]
}
```

`row` and `column` are zero-based positions in the displayed grid, not spreadsheet row numbers. A batch accepts 1–100 distinct cells and at most 128 KB total; values are strings of up to 10,000 characters. Use the current edit context to determine editable cells and valid value types.

3. Poll `GET /api/views/:viewId/cell-changes/:batchId`, respecting `retryAfterSeconds` while pending. A response accepting the batch does not mean Google has finished writing. Reuse the same batch ID and identical payload when retrying an uncertain submission; do not create a duplicate batch. On a revision conflict, reload the edit context and review changes before resubmitting.

## API Endpoints

All endpoints below include the `/api` global prefix.

### Auth

| Method | Endpoint                    | Description                                  | Auth Required |
| ------ | --------------------------- | -------------------------------------------- | ------------- |
| POST   | `/api/auth/register`        | Register a user and send an activation email | No            |
| POST   | `/api/auth/check-code`      | Verify an activation code                    | No            |
| POST   | `/api/auth/retry-active`    | Send a new activation code                   | No            |
| POST   | `/api/auth/forgot-password` | Send a password reset code                   | No            |
| POST   | `/api/auth/reset-password`  | Reset password with a valid code             | No            |
| POST   | `/api/auth/login`           | Login and receive a JWT access token         | No            |

### Users

| Method | Endpoint            | Description                         | Auth Required |
| ------ | ------------------- | ----------------------------------- | ------------- |
| POST   | `/api/users`        | Create a user                       | Yes, admin    |
| GET    | `/api/users`        | List users                          | Yes, admin    |
| GET    | `/api/users/me`     | Get current user's profile          | Yes           |
| GET    | `/api/users/:id`    | Get a user by ID                    | Yes, admin    |
| PATCH  | `/api/users/:id`    | Update a user                       | Yes, admin    |
| DELETE | `/api/users/:id`    | Soft-delete a user                  | Yes, admin    |

### Data Sources

| Method | Endpoint                        | Description                              | Auth Required |
| ------ | ------------------------------- | ---------------------------------------- | ------------- |
| GET    | `/api/data-sources`             | List current user's data sources         | Yes           |
| POST   | `/api/data-sources`             | Create a Google Sheets data source       | Yes           |
| PATCH  | `/api/data-sources/:id`         | Update a data source                     | Yes           |
| DELETE | `/api/data-sources/:id`         | Soft-delete a data source and archive related active views | Yes |
| GET    | `/api/data-sources/:id/sheets`  | List sheets for a data source            | Yes           |
| POST   | `/api/data-sources/:id/preview` | Preview values from a source sheet/range | Yes           |

`GET /api/data-sources` supports `page`, `limit`, `search`, and `status`.

### Google Connections

| Method | Endpoint | Description | Auth Required |
| ------ | -------- | ----------- | ------------- |
| GET | `/api/google-connections` | List the owner's active Google connections and setup status | Yes |
| POST | `/api/google-connections/authorize` | Create a Google OAuth consent URL | Yes |
| POST | `/api/google-connections/callback` | Complete the connection with `code` and `state` | Yes |
| DELETE | `/api/google-connections/:id` | Disconnect an owned connection | Yes |

Disconnecting marks the connection revoked in Sheet2Web. It prevents further use through the app but does not delete previously published snapshots or revoke Google's consent remotely. If a connection becomes invalid, reconnect Google and select an active connection for affected sources.

### Views

| Method | Endpoint                   | Description                          | Auth Required |
| ------ | -------------------------- | ------------------------------------ | ------------- |
| POST   | `/api/views`               | Create a draft view                  | Yes           |
| GET    | `/api/views/my`            | List current user's views            | Yes           |
| GET    | `/api/views/:id`           | Get an owned view by ID              | Yes           |
| PATCH  | `/api/views/:id`           | Update an owned draft view           | Yes           |
| PATCH  | `/api/views/:id/published` | Update an owned published view       | Yes           |
| POST   | `/api/views/:id/publish`   | Publish a view and create a snapshot | Yes           |
| DELETE | `/api/views/:id`           | Soft-delete a view                   | Yes           |
| GET    | `/api/v/:slug`             | Read a published view by slug        | No            |
| GET    | `/api/v/:slug/embed`       | Read a public published view in embed mode | No; public views only |
| POST   | `/api/v/:slug/presence`    | Renew or remove a viewer session | Optional; view access is checked |

`GET /api/views/my` supports `page`, `limit`, `search`, `status`, and `accessMode`.

`GET /api/v/:slug` supports optional `Authorization: Bearer <access_token>` and optional `?shareToken=<token>` for private published views.

Both snapshot GET routes return an `ETag`; send `If-None-Match` to receive `304` without a response body when the representation is unchanged. Access is checked before returning a snapshot or `304`.

Presence accepts `{ "sessionId": "<UUID>", "active": true }`; use `active: false` when leaving. It returns `viewerCount` and `syncPending`. Query parameters `shareToken` and `embed` are optional; `embed=1` enforces public embed access.

Frontend URLs may use `refresh=10|30|60|120`, `bar=none`, and an allowed `theme` to control presentation. Backend sync frequency and edit permissions are controlled separately. The frontend's `/v/:slug/embed` page consumes the corresponding read-only API.

### View Permissions

| Method | Endpoint                                       | Description                | Auth Required |
| ------ | ---------------------------------------------- | -------------------------- | ------------- |
| POST   | `/api/views/:viewId/permissions`               | Grant view access by email | Yes           |
| GET    | `/api/views/:viewId/permissions`               | List view permissions      | Yes           |
| PATCH  | `/api/views/:viewId/permissions/:permissionId` | Change a role to `viewer` or `editor` | Yes |
| DELETE | `/api/views/:viewId/permissions/:permissionId` | Remove a permission        | Yes           |

Only the view owner manages permissions. Creation accepts `{ "email": "viewer@example.com", "role": "editor" }`; omitting `role` defaults to `viewer` for a new grant. Role updates accept `{ "role": "viewer" }` or `{ "role": "editor" }`. The recipient must already have a Sheet2Web account. Editor access is separate from Google file permissions: writes use the source owner's Google connection and require writing to be enabled.

### Cell Changes

| Method | Endpoint | Description | Auth Required |
| ------ | -------- | ----------- | ------------- |
| GET | `/api/views/:viewId/edit-context` | Read the current grid, revision, and editable-cell list | Yes, owner/editor |
| POST | `/api/views/:viewId/cell-changes` | Persist a batch for writing to Google Sheets | Yes, owner/editor |
| GET | `/api/views/:viewId/cell-changes/:batchId` | Read the submitting user's batch status | Yes |

Editing requires a published view, an active OAuth-backed source, and `SHEET2WEB_WRITE_ENABLED=true`. Share-token access and public/embed access alone never grant edit rights. The backend validates the role, source, revision, and editable cells; hiding controls on the frontend is not the access check.

### Share Tokens

| Method | Endpoint                                          | Description          | Auth Required |
| ------ | ------------------------------------------------- | -------------------- | ------------- |
| POST   | `/api/views/:viewId/share-tokens`                 | Create a share token | Yes           |
| GET    | `/api/views/:viewId/share-tokens`                 | List share tokens    | Yes           |
| PATCH  | `/api/views/:viewId/share-tokens/:tokenId/revoke` | Revoke a share token | Yes           |

Share-token creation accepts optional `name` and `expiresAt`. The raw token appears only in the create response URL; list responses show a masked preview.

### Viewer

| Method | Endpoint                | Description                                               | Auth Required |
| ------ | ----------------------- | --------------------------------------------------------- | ------------- |
| GET    | `/api/viewer/dashboard` | Get viewer dashboard data                                 | Yes           |
| GET    | `/api/viewer/views`     | List published views explicitly shared with current viewer | Yes           |

`GET /api/viewer/views` supports `page`, `limit`, `search`, `accessMode`, and `sort`.

### Supporting Domain Modules

The following modules provide entities, DTOs, and services for internal/domain use:

- `audit-logs`
- `source-sheets`
- `source-tables`
- `sync-histories`
- `themes`
- `view-snapshots`

## Project Structure

```txt
src/
|-- auth/                 # Authentication, local strategy, JWT strategy, guards
|-- common/               # Shared enums
|-- decorator/            # Custom decorators such as @Public() and @Roles()
|-- google-sheets/        # Google Sheets API integration
|-- helpers/              # Shared helpers such as password hashing
|-- mail/                 # Mail templates
|-- modules/              # Feature modules and database entities
|-- app.module.ts         # Root module and infrastructure configuration
|-- app.controller.ts     # Root status-style endpoint
`-- main.ts               # Application bootstrap, validation pipe, Swagger setup
```

Key feature modules under `src/modules/`:

- `users`: user persistence, activation code handling, password reset, profile, and admin user management.
- `data-sources`: Google Sheet data-source management, sheet listing, pagination, filtering, and preview.
- `google-connections`: OAuth authorization, encrypted refresh tokens, account connections, and disconnecting.
- `views`: view configuration, layout snapshots, publishing, viewer presence, scheduled synchronization, and public/embed lookup.
- `viewer`: viewer dashboard and explicitly shared published view listing.
- `view-permissions`: owner-managed viewer/editor access and backend edit capabilities.
- `cell-change-logs`: edit-context and batch-status endpoints, durable cell-change records, and the write worker.
- `share-tokens`: token-based view sharing.
- `themes`, `source-sheets`, `source-tables`, `sync-histories`, `audit-logs`, `view-snapshots`: internal entities, DTOs, and domain services.

## Scripts

| Script                | Description                                |
| --------------------- | ------------------------------------------ |
| `npm run build`       | Build the NestJS project                   |
| `npm run format`      | Format source and test files with Prettier |
| `npm run start`       | Start the NestJS app                       |
| `npm run start:dev`   | Start the app in watch mode                |
| `npm run start:debug` | Start the app in debug watch mode          |
| `npm run start:prod`  | Run the built app from `dist/main`         |
| `npm run lint`        | Run ESLint with auto-fix                   |
| `npm run test`        | Run unit tests                             |
| `npm run test:watch`  | Run tests in watch mode                    |
| `npm run test:cov`    | Run tests with coverage                    |
| `npm run test:debug`  | Run tests in debug mode                    |
| `npm run test:e2e`    | Run e2e tests                              |

## Notes

- Protected routes require `Authorization: Bearer <access_token>`.
- Public routes are marked with the custom `@Public()` decorator.
- Role-protected routes use the custom `@Roles()` decorator and global `RolesGuard`.
- `JWT_SECRET` must match between token signing and validation.
- `GOOGLE_SHEETS_API_KEY` is used for sources without a Google connection; those sheets must be publicly readable.
- OAuth-connected sources support private sheets. Keep Client Secrets, refresh tokens, encryption keys, database credentials, and JWT secrets on the backend only.
- TypeORM is configured with `synchronize: false`; database schema creation/migration must be handled outside the current runtime configuration.
- `ValidationPipe` is enabled globally with `whitelist` and `forbidNonWhitelisted`.
- Swagger UI is currently available at `/api/docs`.
- The root status endpoint is excluded from the `/api` prefix and is protected unless explicitly made public in code.
