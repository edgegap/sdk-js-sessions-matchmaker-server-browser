#!/usr/bin/env node
// Creates (or reuses) and starts an Edgegap matchmaker and server browser through API v3,
// then prints the URL and tokens for the SDK (baseUrl / authToken, EDGEGAP_MM_URL / EDGEGAP_MM_TOKEN).
//
//   export EDGEGAP_API_TOKEN="token <your API token>"   # Edgegap dashboard > Account > API tokens
//   node scripts/edgegap-setup.mjs --name my-game --app my-game-server --app-version 20261216-1200
//
// Options (env fallback): --name (EDGEGAP_NAME, default sdk-js-samples), --app (EDGEGAP_APP),
// --app-version (EDGEGAP_APP_VERSION), --only matchmaker|server-browser, --delete (stops, then removes the instances).
// Free tier instances run 3 h; run the script again to start them again.
// URL and tokens are printed only, never written to tracked files.
import { readFile } from 'node:fs/promises'
import { parseArgs } from 'node:util'

const { values } = parseArgs({
  options: {
    name: { type: 'string', default: process.env.EDGEGAP_NAME ?? 'sdk-js-samples' },
    app: { type: 'string', default: process.env.EDGEGAP_APP ?? 'my-game-server' },
    'app-version': { type: 'string', default: process.env.EDGEGAP_APP_VERSION ?? 'my-version' },
    only: { type: 'string', default: 'both' },
    delete: { type: 'boolean', default: false },
  },
})
if (!['both', 'matchmaker', 'server-browser'].includes(values.only)) throw new Error('--only: matchmaker | server-browser')
if (!process.env.EDGEGAP_API_TOKEN) throw new Error('Set EDGEGAP_API_TOKEN (value starts with "token ").')
let auth = process.env.EDGEGAP_API_TOKEN
if (!/^(token|Bearer) /.test(auth)) auth = `token ${auth}`

const base = 'https://api.edgegap.com/v3/managed-services'
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

async function api(method, url, body) {
  const res = await fetch(url, {
    method,
    headers: { authorization: auth, 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const text = await res.text()
  if (!res.ok) throw new Error(`${method} ${url} -> ${res.status} ${text}`)
  return text ? JSON.parse(text) : {}
}

async function ensure(kind, serviceVersion, file) {
  const name = values.name
  const list = (await api('GET', `${base}/${kind}/instances?limit=100`)).data ?? []
  let inst = list.find((i) => i.name === name)
  if (values.delete) {
    if (!inst) return
    if (inst.status !== 'stopped') {
      await api('POST', `${base}/${kind}/instances/${inst.id}/stop`)
      for (let i = 0; i < 60 && (await api('GET', `${base}/${kind}/instances/${inst.id}`)).status !== 'stopped'; i++) await sleep(5000)
    }
    await api('DELETE', `${base}/${kind}/instances/${inst.id}`)
    console.log(`${kind} '${name}' deleted`)
    return
  }
  if (!inst) {
    const raw = await readFile(new URL(`./configs/${file}`, import.meta.url), 'utf8')
    const config = JSON.parse(raw.replaceAll('__EDGEGAP_APP__', values.app).replaceAll('__EDGEGAP_APP_VERSION__', values['app-version']))
    inst = await api('POST', `${base}/${kind}/instances`, {
      name, description: 'Edgegap JS SDK samples', config, tier: 'free', location: null, service_version: serviceVersion,
    })
    console.log(`${kind} '${name}' created`)
  } else console.log(`${kind} '${name}' reused`)
  if (inst.status !== 'running') await api('POST', `${base}/${kind}/instances/${inst.id}/start`)
  let access = {}
  for (let i = 0; i < 60; i++) {
    access = await api('GET', `${base}/${kind}/instances/${inst.id}/access`)
    if (access.url) break
    await sleep(5000)
  }
  if (!access.url) throw new Error(`${kind} '${name}' did not start in time`)
  console.log(`  ${kind} URL:   ${access.url}`)
  for (const [k, v] of Object.entries(access)) if (k !== 'name' && k !== 'url') console.log(`  ${kind} ${k}: ${v}`)
}

if (values.only !== 'server-browser') await ensure('matchmaking', '3.3.3', 'matchmaker.json')
if (values.only !== 'matchmaker') await ensure('server-browser', '1.3.1', 'server-browser.json')
