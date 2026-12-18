#!/usr/bin/env node
// Uploads a zip to the Chrome Web Store and submits it for review.
// Used by .github/workflows/publish.yml; plain Node (>= 20), no dependencies.
//
//   node tools/publish-cws.mjs <zip> [publish|staged|upload-only]
//
//   publish      submit for review; goes live automatically once approved
//   staged       submit for review; once approved, waits for you to click
//                "Publish" in the Developer Dashboard
//   upload-only  only upload a new draft; submit it yourself from the dashboard
//
// Env: CWS_CLIENT_ID, CWS_CLIENT_SECRET, CWS_REFRESH_TOKEN (OAuth client of the
// Google account that owns the item), CWS_PUBLISHER_ID, CWS_EXTENSION_ID.
// API reference: https://developer.chrome.com/docs/webstore/using-api

import { readFile } from 'node:fs/promises';

const [zipPath, mode = 'publish'] = process.argv.slice(2);
const MODES = ['publish', 'staged', 'upload-only'];
if (!zipPath || !MODES.includes(mode)) {
  fail(`usage: publish-cws.mjs <zip> [${MODES.join('|')}]`);
}

const env = Object.fromEntries(
  ['CWS_CLIENT_ID', 'CWS_CLIENT_SECRET', 'CWS_REFRESH_TOKEN', 'CWS_PUBLISHER_ID', 'CWS_EXTENSION_ID']
    .map((name) => [name, process.env[name]?.trim()]),
);
const missing = Object.keys(env).filter((name) => !env[name]);
if (missing.length) fail(`missing secrets: ${missing.join(', ')}`);

const item = `publishers/${env.CWS_PUBLISHER_ID}/items/${env.CWS_EXTENSION_ID}`;
const API = `https://chromewebstore.googleapis.com/v2/${item}`;
const UPLOAD = `https://chromewebstore.googleapis.com/upload/v2/${item}:upload`;

const token = await accessToken();

console.log(`Uploading ${zipPath}…`);
let upload = await call(UPLOAD, {
  method: 'POST',
  headers: { 'Content-Type': 'application/zip' },
  body: await readFile(zipPath),
});
let state = upload.uploadState;
for (let i = 0; state === 'IN_PROGRESS' && i < 30; i++) {
  await new Promise((r) => setTimeout(r, 5000));
  state = (await call(`${API}:fetchStatus`)).lastAsyncUploadState;
}
if (state !== 'SUCCEEDED') {
  fail(`upload did not succeed (state: ${state}).\n${JSON.stringify(upload, null, 2)}`);
}
console.log(`Uploaded version ${upload.crxVersion ?? '(processing)'}.`);

if (mode === 'upload-only') {
  console.log('Draft uploaded. Submit it from the Chrome Web Store Developer Dashboard.');
} else {
  const publishType = mode === 'staged' ? 'STAGED_PUBLISH' : 'DEFAULT_PUBLISH';
  const result = await call(`${API}:publish`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ publishType }),
  });
  console.log(`Submitted for review (${publishType}). Store state: ${result.state ?? 'unknown'}.`);
}

async function accessToken() {
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    body: new URLSearchParams({
      client_id: env.CWS_CLIENT_ID,
      client_secret: env.CWS_CLIENT_SECRET,
      refresh_token: env.CWS_REFRESH_TOKEN,
      grant_type: 'refresh_token',
    }),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok || !json.access_token) {
    fail(`could not get an access token (HTTP ${res.status}): ${json.error_description ?? json.error ?? ''}`);
  }
  return json.access_token;
}

async function call(url, init = {}) {
  const res = await fetch(url, {
    ...init,
    headers: { Authorization: `Bearer ${token}`, ...init.headers },
  });
  const text = await res.text();
  if (!res.ok) fail(`${init.method ?? 'GET'} ${url.replace(/\?.*/, '')} → HTTP ${res.status}\n${text}`);
  return text ? JSON.parse(text) : {};
}

function fail(message) {
  console.error(`::error::${message.split('\n')[0]}`);
  console.error(message);
  process.exit(1);
}
