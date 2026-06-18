#!/usr/bin/env node
// SPS Commerce — Testing & Certification ("tnc-bridge") API client.
// Talks directly to the internal API behind commerce.spscommerce.com/testing-and-certification
// so you never need the web portal. Auth: OAuth2 bearer token (see .env).
//
// Read commands (safe):
//   node sps.mjs whoami                       who am I / org context
//   node sps.mjs partners                     active testing trading partners (= /v3/setups)
//   node sps.mjs status                       all setups + 9-phase workflow progress (= /setup/v2)
//   node sps.mjs steps [setupId]              ALL of Steps 1-5 for a setup, in one shot
//   node sps.mjs specs        [setupId]       Step 1: EDI Specifications (test edi-setup)
//   node sps.mjs setup-details [setupId]      Step 2: Test Setup Details (direction + contacts)
//   node sps.mjs documents    [setupId]       Step 3: Test Document Details
//   node sps.mjs scenarios    [setupId]       Step 4: Testing Scenarios
//   node sps.mjs errors       [setupId]       Step 4: scenario errors / testing results
//   node sps.mjs prod-setup   [setupId]       Step 5: Production Setup Details (prod edi-setup)
//   node sps.mjs activity                     recent activity feed
//   node sps.mjs company-id [orgId]           resolve org -> internal company_id
//
// Write/action commands (outward-facing -> require --confirm):
//   node sps.mjs acknowledge-specs [setupId] --confirm        complete Step 1
//   node sps.mjs send-test [setupId] --all --confirm          Step 4: Send (All) Test Documents
//   node sps.mjs put <path> --body '{...}' --confirm          generic authorized write
//
// Probing:
//   node sps.mjs raw <METHOD> <path|url> [k=v...] [--body '{json}']
//
// Flags (anywhere): --confirm  --all  --sandbox  --env=test  --company=<id>
//
// setupId auto-resolves when the account has exactly one active setup.
// company_id auto-resolves from your token (whoami -> /internal/company_id); override with
// SPS_ACCOUNT_ID in .env or --company=<id>.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dir = path.dirname(fileURLToPath(import.meta.url));
const ENV = loadEnv(path.join(__dir, '.env'));

const rawArgs = process.argv.slice(2);
const FLAG = f => rawArgs.includes('--' + f);
const SANDBOX = FLAG('sandbox') || truthy(get('SPS_SANDBOX'));
const CONFIRM = FLAG('confirm');
const ALL = FLAG('all');
const ENVNAME = (argVal('--env') || get('SPS_ENV') || 'prod').toLowerCase();
const COMPANY_OVERRIDE = argVal('--company') || get('SPS_ACCOUNT_ID') || '';
const positional = rawArgs.filter(a => !a.startsWith('--'));
const [cmd, ...rest] = positional;

const TOKEN = clean(get('SPS_TOKEN'));

const ENVS = {
  prod: { bridge: 'https://api.spscommerce.com/tnc-bridge', sandboxBridge: 'https://api.spscommerce.com/tnc-bridge-sandbox', whoami: 'https://id.spsc.io/identity/users/me/' },
  test: { bridge: 'https://integration.api.spscommerce.com/tnc-bridge', sandboxBridge: 'https://integration.api.spscommerce.com/tnc-bridge-sandbox', whoami: 'https://test.id.spsc.io/identity/users/me/' },
};
const CFG = ENVS[ENVNAME] || ENVS.prod;
const BRIDGE = SANDBOX ? CFG.sandboxBridge : CFG.bridge;

// ---------- helpers ----------
function get(k) { return process.env[k] || ENV[k] || ''; }
function truthy(v) { return /^(1|true|yes)$/i.test(String(v || '')); }
function clean(t) { return String(t || '').trim().replace(/^Bearer\s+/i, '').replace(/^["']|["']$/g, '').trim(); }
function argVal(flag) { const a = rawArgs.find(x => x.startsWith(flag + '=')); return a ? a.slice(flag.length + 1) : ''; }
function loadEnv(p) { const o = {}; try { for (const line of fs.readFileSync(p, 'utf8').split(/\r?\n/)) { const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)$/); if (m) o[m[1]] = m[2].replace(/\s+#.*$/, '').replace(/^["']|["']$/g, '').trim(); } } catch {} return o; }
function kv(arr) { const o = {}; for (const a of arr) { const i = a.indexOf('='); if (i > 0) o[a.slice(0, i)] = a.slice(i + 1); } return Object.keys(o).length ? o : undefined; }
function fail(m) { console.error('✗ ' + m); process.exit(1); }
function out(d) { console.log(typeof d === 'string' ? d : JSON.stringify(d, null, 2)); }

async function api(urlOrPath, { method = 'GET', query, body, base = BRIDGE } = {}) {
  if (!TOKEN) throw new Error('No SPS_TOKEN set. Paste your bearer token into ' + path.join(__dir, '.env'));
  let url = /^https?:/.test(urlOrPath) ? urlOrPath : base.replace(/\/$/, '') + '/' + urlOrPath.replace(/^\//, '');
  if (query) { const u = new URL(url); for (const [k, v] of Object.entries(query)) if (v != null) u.searchParams.set(k, v); url = u.toString(); }
  const res = await fetch(url, {
    method,
    headers: { Authorization: `Bearer ${TOKEN}`, Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let data; try { data = JSON.parse(text); } catch { data = text; }
  if (res.status === 401) throw new Error(`HTTP 401 — token expired/invalid. Grab a fresh SPS_TOKEN (see ${path.join(__dir, '.env')}).`);
  if (!res.ok) throw new Error(`HTTP ${res.status} ${method} ${url}\n` + (typeof data === 'string' ? data.slice(0, 600) : JSON.stringify(data, null, 2).slice(0, 900)));
  return data;
}

// resolve a setup id: explicit arg wins; else if exactly one active setup, use it.
async function resolveSetup(arg) {
  if (arg) return arg;
  const list = await api('/v3/setups');
  const setups = Array.isArray(list) ? list : [];
  if (setups.length === 1) return String(setups[0].tc_setup_uid);
  if (setups.length === 0) fail('No setups found for this token.');
  fail('Multiple setups — pass a setupId. Available:\n' + setups.map(s => `  ${s.tc_setup_uid}  ${s.retailer_name}  (${s.overall_status})`).join('\n'));
}

// resolve the supplier company_id: explicit override wins; else token identity -> internal lookup.
let _companyCache;
async function resolveCompany() {
  if (COMPANY_OVERRIDE) return COMPANY_OVERRIDE;
  if (_companyCache) return _companyCache;
  const me = await api(CFG.whoami);
  const orgId = me?.organization?.id || me?.organizations?.[0]?.id;
  if (!orgId) throw new Error('Could not resolve org id from whoami. Set SPS_ACCOUNT_ID in .env or pass --company=<id>.');
  const r = await api(`/internal/company_id/${orgId}`);
  _companyCache = String(typeof r === 'object' && r ? (r.company_id ?? '') : r);
  if (!_companyCache) throw new Error('Could not resolve company_id. Set SPS_ACCOUNT_ID in .env or pass --company=<id>.');
  return _companyCache;
}

function needConfirm(label) { if (!CONFIRM) fail(`Refusing to ${label} without --confirm (this is an outward-facing action). Re-run with --confirm once approved.`); }

// ---------- commands ----------
const COMMANDS = {
  whoami: () => api(CFG.whoami),
  'company-id': async () => api(`/internal/company_id/${rest[0] || (await (async () => { const me = await api(CFG.whoami); return me?.organization?.id || me?.organizations?.[0]?.id || ''; })())}`),
  partners: () => api('/v3/setups'),
  setups: () => api('/v3/setups'),
  status: () => api('/setup/v2'),
  activity: () => api('/activity/v2'),

  // ---- Step reads ----
  specs: async () => api(`/v2/companies/${await resolveCompany()}/setups/${await resolveSetup(rest[0])}/edi-setup/test`),
  'edi-info': async () => api(`/v2/companies/${await resolveCompany()}/setups/${await resolveSetup(rest[0])}/edi-info/test`),
  'setup-details': async () => {
    const s = await resolveSetup(rest[0]); const c = await resolveCompany();
    return {
      setup_direction: await api(`/v2/companies/${c}/setups/${s}/setup-direction`),
      contacts: await api(`/setup/${s}/details/sf_contacts`, { query: { account_id: c } }),
    };
  },
  documents: async () => api(`/setup/v2/${await resolveSetup(rest[0])}/document_details`),
  scenarios: async () => api(`/setup/v5/${await resolveSetup(rest[0])}/scenarios`),
  'scenarios-v6': async () => api(`/setup/v6/${await resolveSetup(rest[0])}/scenarios`),
  errors: async () => api(`/v3/setups/${await resolveSetup(rest[0])}/scenarios/errors/`),
  'prod-setup': async () => api(`/v2/companies/${await resolveCompany()}/setups/${await resolveSetup(rest[0])}/edi-setup/prod`),

  // ---- all 5 steps at once ----
  steps: async () => {
    const s = await resolveSetup(rest[0]); const c = await resolveCompany();
    const safe = async (p, opts) => { try { return await api(p, opts); } catch (e) { return { error: e.message }; } };
    const v2 = await safe('/setup/v2');
    const setup = (Array.isArray(v2?.setups) ? v2.setups : []).find(x => String(x.tc_setup_uid) === String(s));
    return {
      setup_id: s, company_id: c,
      progress: setup?.progresses ?? v2,
      step1_edi_specifications: await safe(`/v2/companies/${c}/setups/${s}/edi-setup/test`),
      step2_test_setup_details: { direction: await safe(`/v2/companies/${c}/setups/${s}/setup-direction`), contacts: await safe(`/setup/${s}/details/sf_contacts`, { query: { account_id: c } }) },
      step3_test_document_details: await safe(`/setup/v2/${s}/document_details`),
      step4_testing_scenarios: await safe(`/setup/v5/${s}/scenarios`),
      step5_production_setup_details: await safe(`/v2/companies/${c}/setups/${s}/edi-setup/prod`),
    };
  },

  // ---- writes / outward actions (gated) ----
  'acknowledge-specs': async () => { const s = await resolveSetup(rest[0]); const c = await resolveCompany(); needConfirm('acknowledge EDI specifications (complete Step 1)'); return api(`/v2/companies/${c}/setups/${s}/specs/acknowledge`, { method: 'PUT', body: {} }); },
  'send-test': async () => { const s = await resolveSetup(rest[0]); needConfirm(`send ${ALL ? 'ALL ' : ''}test document(s) to the partner`); return api(`/setup/v4/${s}/scenarios/submit${ALL ? '/all' : ''}`, { method: 'POST', body: {} }); },
  put: () => { const p = rest[0]; needConfirm(`PUT ${p}`); const bi = rawArgs.indexOf('--body'); const body = bi >= 0 ? JSON.parse(rawArgs[bi + 1]) : {}; return api(p, { method: 'PUT', body }); },

  // ---- generic probe ----
  raw: () => {
    const method = (rest[0] || 'GET').toUpperCase();
    const p = rest[1];
    const tail = rest.slice(2);
    let body; const bi = rawArgs.indexOf('--body'); if (bi >= 0) body = JSON.parse(rawArgs[bi + 1]);
    if (!['GET', 'HEAD'].includes(method)) needConfirm(`${method} ${p}`);
    return api(p, { method, query: kv(tail), body });
  },
};

const USAGE = `Usage: node sps.mjs <command> [setupId] [flags]
Reads:  whoami | partners | status | steps | specs | setup-details | documents | scenarios | errors | prod-setup | activity | company-id
Writes: acknowledge-specs | send-test [--all] | put <path> --body '{}'   (all need --confirm)
Probe:  raw <METHOD> <path|url> [k=v...] [--body '{}']
Flags:  --confirm --all --sandbox --env=test --company=<id>`;

(async () => {
  if (!cmd || !COMMANDS[cmd]) { console.log(USAGE); process.exit(cmd ? 1 : 0); }
  try { out(await COMMANDS[cmd]()); } catch (e) { fail(e.message || String(e)); }
})();
