# claude-sps-skill

A [Claude Code](https://claude.com/claude-code) skill (and standalone Node CLI) that drives
**SPS Commerce Testing & Certification** straight from the terminal — list your active testing
trading partners, read the full 9-phase workflow status, and read/act on the **5 testing steps**
without touching the web portal.

The Testing & Certification web app is a cross-origin micro-frontend whose data comes from an
internal REST API at `https://api.spscommerce.com/tnc-bridge` ("tnc" = Testing aNd Certification).
This skill talks to that API directly using your own session's bearer token.

> **Unofficial.** Not affiliated with or endorsed by SPS Commerce. It uses **undocumented**
> endpoints with **your own** account's token — endpoints may change without notice. Use at your
> own risk and within your agreement with SPS Commerce.

## The 5 steps

1. **EDI Specifications**
2. **Test Setup Details**
3. **Test Document Details**
4. **Testing Scenarios**
5. **Production Setup Details**

## Install

```bash
git clone https://github.com/ouhoy/claude-sps-skill.git ~/.claude/skills/sps
cd ~/.claude/skills/sps
cp .env.example .env      # then paste your token into .env (see below)
```

Requires **Node 18+** (uses the global `fetch`). No dependencies.

In Claude Code the skill auto-registers from `SKILL.md`, so you can just ask
*"check SPS"* / *"what's our SPS testing status?"*. You can also run the CLI directly (below).

## Auth

Every request sends `Authorization: Bearer <token>`. The token is a short-lived (~1 hour)
OAuth access token minted by the portal. To grab one:

1. Log into <https://commerce.spscommerce.com/testing-and-certification>
2. Open DevTools → **Network**
3. Click any request to `api.spscommerce.com` or `id.spsc.io`
4. Copy the `authorization` request header value into `.env` as `SPS_TOKEN=` (the `Bearer ` prefix is optional)

When calls start returning `HTTP 401`, repeat to refresh.

Your supplier `company_id` is **auto-resolved** from the token; override with `SPS_ACCOUNT_ID`
in `.env` or `--company=<id>`.

## Usage

```bash
S=~/.claude/skills/sps/sps.mjs

# Reads (safe)
node $S whoami                  # identity / org
node $S partners                # active testing trading partners
node $S status                  # all setups + 9-phase workflow progress + counts
node $S steps  [setupId]        # ALL of Steps 1–5 for a setup, in one object
node $S specs  [setupId]        # Step 1: EDI Specifications
node $S setup-details [setupId] # Step 2: Test Setup Details
node $S documents [setupId]     # Step 3: Test Document Details
node $S scenarios [setupId]     # Step 4: Testing Scenarios
node $S errors [setupId]        # Step 4: scenario errors / results
node $S prod-setup [setupId]    # Step 5: Production Setup Details
node $S activity                # recent activity feed

# Writes / actions (outward-facing → require --confirm)
node $S acknowledge-specs [setupId] --confirm   # complete Step 1
node $S send-test [setupId] --all --confirm     # Step 4: Send (All) Test Documents
node $S put <path> --body '{...}' --confirm     # generic authorized write

# Probe anything
node $S raw GET /v3/setups
node $S raw <METHOD> <path|url> [k=v...] [--body '{}']
```

`setupId` is optional — it auto-resolves when the account has exactly one active setup.
Flags: `--confirm --all --sandbox --env=test --company=<id>`.

### Safety

Write/action commands (which send EDI to the partner or change workflow state) **refuse to run
without `--confirm`**. Reads are always safe.

## Endpoint map

Relative to `{bridge}` = `https://api.spscommerce.com/tnc-bridge`.
`c` = supplier `company_id`, `s` = `tc_setup_uid`.

| Area | Method & path |
|---|---|
| Identity | `GET https://id.spsc.io/identity/users/me/` |
| company_id | `GET /internal/company_id/{orgId}` |
| Partner list | `GET /v3/setups` |
| Workflow status | `GET /setup/v2` |
| Step 1 EDI Specs | `GET /v2/companies/{c}/setups/{s}/edi-setup/test` · `…/edi-info/test` |
| Step 2 Setup | `GET /v2/companies/{c}/setups/{s}/setup-direction` · `GET /setup/{s}/details/sf_contacts?account_id={c}` |
| Step 3 Documents | `GET /setup/v2/{s}/document_details` |
| Step 4 Scenarios | `GET /setup/v5/{s}/scenarios` · `GET /v3/setups/{s}/scenarios/errors/` |
| Step 5 Production | `GET /v2/companies/{c}/setups/{s}/edi-setup/prod` |
| Write — ack specs | `PUT /v2/companies/{c}/setups/{s}/specs/acknowledge` |
| Write — send test | `POST /setup/v4/{s}/scenarios/submit` · `…/submit/all` |
| Write — EDI ids | `PUT /v2/companies/{c}/setups/{s}/edi-setup/test` · `…/edi-setup/prod` |

> Note: `/partnership/v1\|v2/*` endpoints require the `tnc:app_admin` role (SPS staff) and return
> `403` for a normal `tnc:user`. Use the endpoints above.

## License

[MIT](LICENSE)
