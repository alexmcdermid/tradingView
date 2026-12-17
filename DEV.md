# Development Guide - TradingView Frontend

## Setup

Install dependencies:
```bash
npm install
```

## Local Development

Run the dev server:
```bash
npm run dev
```

This starts the Vite dev server at `http://localhost:5173` with hot module replacement.

## Testing

Run tests:
```bash
npm test
```

Run tests in watch mode:
```bash
npm test -- --watch
```

Type-check:
```bash
npm run typecheck
```

## Building

Build for production:
```bash
npm run build
```

Preview production build:
```bash
npm run preview
```

## Environment Variables

Create a `.env.local` file for local development:

```env
VITE_API_BASE_URL=http://localhost:8080/api/v1
VITE_GOOGLE_CLIENT_ID=your-google-client-id
VITE_USE_HEADER_AUTH=true
VITE_USER_ID=local-user
VITE_APP_ENV=local
VITE_PUBLIC_ORIGIN=http://localhost:5173
VITE_PUBLIC_HOST_ALLOWLIST=localhost:5173,127.0.0.1:5173
```

### Variable Descriptions

**Required:**
- `VITE_API_BASE_URL` — Backend API base URL (e.g. `https://dev-api.tradelog.ca/api/v1`)
- `VITE_GOOGLE_CLIENT_ID` — Google OAuth client ID for authentication
- `VITE_PUBLIC_ORIGIN` — Canonical frontend origin used for SSR metadata and public share image URLs

**Optional:**
- `VITE_PUBLIC_HOST_ALLOWLIST` — Comma-separated hosts accepted by SSR requests, in addition to `VITE_PUBLIC_ORIGIN`
- `VITE_USE_HEADER_AUTH` — Enable header-based auth for development (set to `false` in production)
- `VITE_USER_ID` — Default user ID for header-based auth (dev only)
- `VITE_APP_ENV` — Environment label shown in share links (e.g. "dev", "prod")

## Authentication

The frontend sends the Google credential once to `POST /api/v1/auth/login`. The backend validates it, creates a first-party `HttpOnly` session cookie, and subsequent API calls use `credentials: "include"` instead of a bearer token in browser storage.

If dev login is rejected because the Google account is outside the backend dev allowlist, the frontend remains in guest mode and shows a contact-the-repo-owner message instead of silently failing. Prod leaves the backend allowlist empty, so any valid Google account can sign in to isolated per-user data.

Unsafe API methods first fetch `GET /api/v1/auth/csrf` and send the returned CSRF header. The API client caches the returned token and shares one in-flight CSRF request across concurrent unsafe calls. Logout clears the cached token.

Local header auth is still available only when `VITE_USE_HEADER_AUTH=true`; production builds should leave it disabled.

Keep browser session auth same-site. The intended topology is `https://dev.tradelog.ca` or `https://www.tradelog.ca` calling an API on another `*.tradelog.ca` hostname. If the API moves to a different registrable domain, the backend must use `APP_SESSION_COOKIE_SAME_SITE=none` with `APP_SESSION_COOKIE_SECURE=true`.

## Tax reports

`/reports` (`app/routes/reports.tsx`) shows summaries and accountant exports of your own closed trades. Pick a tax year, any accounts (including **Unassigned**), any symbols, or leave a filter empty for everything; every filter applies to the summary and to each export. The summary includes a **Positions** round-up per symbol, stock or option type, and side (average buy and sell prices, totals bought and sold, premium collected on short options, average P/L per trade and per share or contract). Exports are raw CSVs (transactions, with expiries and inferred assignments as their own rows, and the trade ledger) and computed reports: an Excel workbook and a PDF, both with a CRA view in CAD next to the tracker's lot view (pooled cost, gains by tax year, superficial losses, option premiums, margin interest). Entry points are the **Tax reports** header button and account menu item on the home page, and a button on the Admin page.

A tax year pass is a one-time Stripe purchase per calendar tax year, with no subscription. A locked year shows an unlock panel that starts checkout through the backend's Stripe Payment Link; the page confirms the purchase on return (`/reports?checkout=success`) and lists past purchases. Admins (`profile.admin`, from the backend's admin email list) read every year without a pass and also get **All years**. When the backend has no Payment Link configured, every year stays locked for non-admins and the page shows "Checkout is not available yet".

Downloads take their filename from the server's `Content-Disposition` header, which names the year and filters (for example `tradelog-2025-trade-ledger-ibkr-AAPL.csv`). The API exposes that header through CORS; a response without it falls back to `tradelog-<year or all-years>-<report>.<csv|pdf>`. The API contract is in the backend repo at `transaction-api/docs/tax-reports.md`; the Stripe setup, the local webhook flow with `stripe listen`, test cards, and a SQL snippet that unlocks a year without Stripe are in `transaction-api/docs/tax-year-pass.md`.

## SSR Security

SSR requests are rejected unless the request host matches `VITE_PUBLIC_ORIGIN` or `VITE_PUBLIC_HOST_ALLOWLIST`. OpenGraph and Twitter image URLs are built from `VITE_PUBLIC_ORIGIN`, not from `Host` or `X-Forwarded-*` headers.

The root route emits a CSP plus `Referrer-Policy` and `X-Content-Type-Options`. Keep the CSP in `app/config/security.ts` aligned with any new external script, frame, font, image, or API origins.

## Theme

Theme mode is stored locally as a non-sensitive preference under `tv-theme-mode`; authenticated users also sync theme preferences through the backend profile. The global page shell and footer live in `app/root.tsx`. Keep footer surfaces theme-aware so dark mode does not render a light footer.

## Project Structure

```
app/
├── api/              # API client functions and types
│   ├── client.ts     # Fetch client, session credentials, CSRF handling
│   ├── auth.ts       # Session login/logout API calls
│   ├── billing.ts    # Tax year pass purchases and checkout
│   ├── reports.ts    # Tax report overview, summary and exports
│   ├── trades.ts     # Trade API calls
│   ├── users.ts      # User API calls
│   └── types.ts      # TypeScript interfaces
├── auth/             # Authentication logic
│   ├── AuthProvider.tsx
├── components/       # Reusable components
│   ├── LoginCard.tsx
│   ├── MonthlyCalendar.tsx
│   ├── TradeDialog.tsx
│   └── TradesTable.tsx
├── config/           # SSR origin validation and security headers
│   └── security.ts
├── routes/           # Page components
│   ├── home.tsx      # Main trading journal page
│   ├── admin.tsx     # Admin panel
│   ├── reports.tsx   # Tax reports and tax year pass checkout
│   └── share.tsx     # Shared trade view
├── utils/            # Utility functions
│   └── shareLink.ts
├── __tests__/        # Test files
├── app.css           # Global styles
├── root.tsx          # Root component
└── routes.ts         # Route configuration
```

## Key Features Implementation

### Aggregate Statistics
- Loaded once on mount and auth change
- Not reloaded when changing calendar months
- Formatted with commas and "USD" suffix
- Uses `/api/v1/trades/stats` endpoint

### Monthly Calendar
- Click on days to filter trades table
- Shows daily P&L summaries
- Color-coded for wins/losses
- Uses `/api/v1/trades/summary?month=YYYY-MM` endpoint

### Trade Management
- Create/edit/delete trades
- Supports stocks and options (calls/puts)
- Multi-currency (USD/CAD)
- Long and short positions
- Automatic P&L calculation

### Guest Mode
- Trades stored in browser localStorage
- No authentication required
- Prompt to sign in for cloud sync

## Deployment (AWS App Runner)

This CI workflow runs on PRs only. Direct pushes or merges to `main` do not run CI here and do not resume, deploy, or pause shared dev. The PR lifecycle deploys PR images into dev for testing after the required IAM/secrets are configured. Production deploys are manual via `workflow_dispatch`.

Dev App Runner lifecycle is coordinated across the frontend and backend repos. A same-repository PR resumes both dev services before deploying this repo's frontend image, and cleanup pauses both dev services when neither repo has an active same-repo non-draft PR that still needs shared dev.

### Dev PR Deployment Lifecycle

Shared dev is intentionally treated as a PR preview environment, not as always-on infrastructure:

1. A same-repository PR is opened, reopened, marked ready for review, or updated.
2. GitHub Actions assumes the frontend AWS OIDC role through the `dev` GitHub environment.
3. The workflow resumes both dev App Runner services:
   - `DEV_BACKEND_SERVICE_ARN`
   - `DEV_FRONTEND_SERVICE_ARN`
4. The workflow builds and pushes a PR-tagged frontend image:
   - `pr-<pull-request-number>-<pull-request-head-sha>`
5. The workflow updates the dev frontend App Runner service to that image.
6. The frontend dev service points at the shared dev backend through `DEV_API_BASE_URL`.
7. When a PR is closed or merged, the cleanup workflow counts active same-repo non-draft PRs in both `tradingView` and `transaction-api`.
8. If the active PR count is zero, cleanup pauses both dev App Runner services.

The backend repo runs the same lifecycle for backend PRs, but deploys the backend image into the shared dev backend service.

Important behavior:
- Direct pushes or merges to `main` do not run this CI workflow and do not touch dev App Runner.
- A frontend PR resumes both services because dev testing needs both frontend and backend online.
- A backend PR also resumes both services for the same reason.
- Cleanup pauses both services only when both repos have no active same-repo non-draft PRs. This avoids pausing shared dev while a PR in the other repo still needs it.
- `pull_request` deploys are restricted to same-repository PRs so AWS secrets are not exposed to forks.
- `pull_request_target` is used only for closed-PR cleanup, and checks out the base branch instead of the PR head.
- Neon is not scaled by this lifecycle. Only dev App Runner services are paused/resumed.
- Pausing App Runner reduces idle service cost, but it does not delete the services, ECR repos, custom domains, logs, or Neon databases.

### Dev App Runner IAM

The GitHub Actions role for this repo must be allowed to resume and pause both shared dev App Runner services. Use name-scoped App Runner ARNs so a recreated dev service does not require updating the policy service ID:

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Sid": "ManageSharedDevAppRunnerLifecycle",
      "Effect": "Allow",
      "Action": [
        "apprunner:DescribeService",
        "apprunner:ResumeService",
        "apprunner:PauseService"
      ],
      "Resource": [
        "arn:aws:apprunner:<region>:<account-id>:service/<dev-frontend-service-name>/*",
        "arn:aws:apprunner:<region>:<account-id>:service/<dev-backend-service-name>/*"
      ]
    }
  ]
}
```

Keep the existing deploy permissions as well:
- `apprunner:UpdateService` for this repo's frontend App Runner service.
- ECR push/read permissions for this repo's dev frontend repository.
- `ecr:GetAuthorizationToken` on `*`.

If `deploy-pr-dev` fails with `AccessDeniedException` for `apprunner:ResumeService`, the role was assumed successfully and the issue is the identity policy attached to the GitHub Actions role, not the OIDC trust policy.

### Build Args (Docker)

The Dockerfile accepts build arguments for runtime config:
```dockerfile
ARG VITE_API_BASE_URL
ARG VITE_GOOGLE_CLIENT_ID
ARG VITE_USE_HEADER_AUTH=false
ARG VITE_APP_ENV
ARG VITE_PUBLIC_ORIGIN
ARG VITE_PUBLIC_HOST_ALLOWLIST
```

### GitHub Secrets (Dev)

- `AWS_REGION`
- `AWS_ROLE_ARN`
- `DEV_ECR_TRADINGVIEW_REPO`
- `DEV_FRONTEND_SERVICE_ARN`
- `DEV_BACKEND_SERVICE_ARN` (needed for PR lifecycle resume/pause)
- `DEV_API_BASE_URL`
- `DEV_GOOGLE_CLIENT_ID`
- `DEV_PUBLIC_ORIGIN`
- `DEV_PUBLIC_HOST_ALLOWLIST` (optional)
- `CROSS_REPO_PR_READ_TOKEN` (optional fallback for cross-repo shared-dev cleanup)

For the current dev frontend domain:
```text
DEV_PUBLIC_ORIGIN=https://dev.tradelog.ca
DEV_PUBLIC_HOST_ALLOWLIST=dev.tradelog.ca
```

### GitHub Secrets (Prod)

- `AWS_REGION`
- `AWS_ROLE_ARN` — IAM role ARN assumed by GitHub Actions OIDC, e.g. `arn:aws:iam::<account-id>:role/<frontend-github-actions-role-name>`
- `PROD_ECR_TRADINGVIEW_REPO` — ECR repository name only, e.g. `<prod-frontend-ecr-repo-name>`
- `PROD_FRONTEND_SERVICE_ARN` — App Runner service ARN, e.g. `arn:aws:apprunner:<region>:<account-id>:service/<service-name>/<service-id>`
- `PROD_API_BASE_URL` — production backend API base URL, e.g. `<prod-api-origin>/api/v1`
- `PROD_GOOGLE_CLIENT_ID`
- `PROD_PUBLIC_ORIGIN`
- `PROD_PUBLIC_HOST_ALLOWLIST` (optional)

For the current production frontend domain:
```text
PROD_PUBLIC_ORIGIN=https://www.tradelog.ca
PROD_PUBLIC_HOST_ALLOWLIST=www.tradelog.ca
```

If `https://tradelog.ca` also reaches the React SSR app instead of only redirecting before the app, include it in `PROD_PUBLIC_HOST_ALLOWLIST`.

The frontend App Runner service stays public and does not need a VPC connector. Private Neon and DynamoDB access are backend-only concerns.

The detailed AWS/Neon private networking runbook lives in the backend repo at `transaction-api/docs/private-app-runner-neon.md`. It includes the prod VPC, App Runner, DynamoDB gateway endpoint, Neon PrivateLink endpoint, security group, and rollback debugging checklist.

Neon is not part of the dev App Runner PR lifecycle. PR automation should resume both dev App Runner services, deploy the frontend PR image into dev, then pause dev after merge/prod handoff.

### OIDC Permissions

Role permissions for App Runner deploys must include:
- `apprunner:UpdateService`
- `apprunner:DescribeService`
- `apprunner:ResumeService` for PR deploys when dev is paused
- `apprunner:PauseService` for post-merge shared-dev cleanup

Production public DNS currently treats `<prod-frontend-origin>` as canonical. The DNS provider can forward `<prod-root-origin>` to `<prod-frontend-origin>` with a permanent 301. Keep both origins in Google OAuth/CORS where relevant, but point `PROD_API_BASE_URL` at `<prod-api-origin>/api/v1`.

## CI/CD Pipeline

1. **Test** — Run vitest on all PRs and pushes
2. **Build** — Create Docker image with Vite build
3. **Push** — Upload to AWS ECR
4. **Deploy** — Update App Runner service

Manual prod deploys triggered via GitHub Actions `workflow_dispatch`.

### AI PR Review

Comment on a PR to get an AI code review: a summary plus inline comments, like Copilot's reviewer. It only comments, never approves or blocks.

```text
/ai-review [light|standard|deep|security] [anthropic|openai|both]
```

- The workflow calls the shared [alexmcdermid/ai-review](https://github.com/alexmcdermid/ai-review) action at `@main`. Tiers, models, and prices live there, in `REVIEW_TIERS`; its [architecture doc](https://github.com/alexmcdermid/ai-review/blob/main/docs/architecture.md) describes each tier.
- Defaults to `standard` with both providers. Override with the action's `default-tier` and `default-providers` inputs in `.github/workflows/ai-review.yml`.
- Only the repo owner can trigger it. Comments from anyone else, collaborators and bots included, are ignored. Each review's footer shows the model, tokens, and estimated cost.
- Secrets: `ANTHROPIC_REVIEWER_API_KEY` and `OPENAI_API_REVIEWER_KEY`. They are dedicated keys, so review spend shows separately in each provider's usage console.
- Comment-triggered workflows run from `main`, so workflow changes take effect after merge.

## Tech Stack Details

- **React 19** — UI framework
- **TypeScript** — Type safety
- **Vite** — Fast builds and dev server
- **React Router Framework Mode** — SSR routing and builds
- **Material-UI (MUI)** — Component library
- **Fetch API** — HTTP client with cookie credentials and CSRF handling
- **Vitest** — Testing framework
- **Testing Library** — Component testing utilities

## Backend Repository

The companion backend API lives at: https://github.com/alexmcdermid/transaction-api
