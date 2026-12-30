import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { basename, join, resolve } from 'node:path'
import test from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { pathToFileURL } from 'node:url'

const inputs = ['DART_V1_TGZ', 'DART_BRIDGE_TGZ', 'DART_GO_ASSETS']
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex')

// Run each installer and its updater in a fresh process so native home lookups are isolated too.
if (process.argv[2] === '--sandbox') {
  await exercise(process.argv[3] === 'project')
  process.exit(0) // The isolated project case runs the real dashboard on port 0.
} else {
  const skip = !inputs.every(key => process.env[key]) && 'Provide ' + inputs.join(', ')
  for (const scope of ['global', 'project']) {
    test(`v1.22.17 → Go v2.0.1 after confirmation (${scope})`, { skip }, t => {
      const home = mkdtempSync(join(realpathSync(tmpdir()), 'agy-dart-migration-'))
      t.after(() => rmSync(home, { recursive: true, force: true, maxRetries: 3 }))
      const env = { ...process.env }
      for (const key of Object.keys(env)) {
        if (/^(AGY_|ANTIGRAVITY_|GEMINI_|XDG_|SIDECAR_|NODE_TEST_|CONVERSATION_ID$)/i.test(key)) delete env[key]
      }
      for (const key of inputs) env[key] = resolve(env[key])
      Object.assign(env, {
        HOME: home, USERPROFILE: home, APPDATA: home, LOCALAPPDATA: home, TMP: home, TEMP: home, TMPDIR: home,
        GEMINI_HOME: join(home, '.gemini'), PORT: '0', AGY_DART_DISABLE_STALL_WATCHDOG: '1',
        AGY_DART_CONFIG_PATH: join(home, 'config.json'), AGY_DART_DB_PATH: join(home, 'context.db')
      })
      execFileSync(process.execPath, [import.meta.filename, '--sandbox', scope],
        { cwd: home, env, windowsHide: true, timeout: 90000 })
    })
  }
}

async function exercise(project) {
  const home = process.cwd()
  assert.match(basename(home), /^agy-dart-migration-/)
  assert.equal(realpathSync(homedir()), home)
  const { DART_V1_TGZ, DART_BRIDGE_TGZ, DART_GO_ASSETS } = process.env
  assert.equal(sha256(readFileSync(DART_V1_TGZ)), '5084bc6a67789b73ddeb693350022f8a2def1ab6face9e097e09d4e9fcba223c')
  execFileSync('tar', ['-xzf', DART_V1_TGZ])
  const flags = project ? ['--project'] : ['--mode', 'no-read-hook', '--tool-loading', 'lazy']
  execFileSync(process.execPath, ['package/scripts/install.mjs', 'install', '--no-sync-hosts', ...flags])
  const globalRoot = join(home, '.gemini/config/plugins/agy-dart')
  const root = project ? join(home, '.agents/plugins/agy-dart') : globalRoot
  const json = file => JSON.parse(readFileSync(join(root, file), 'utf8'))
  const local = join(root, 'rules/AGENTS.local.md')
  writeFileSync(local, '# keep this rule\n')
  assert.equal(json('plugin.json').version, '1.22.17')

  const sidecarDirectory = join(root, 'sidecars/dashboard')
  const load = name => import(pathToFileURL(join(sidecarDirectory, name)))
  const { evaluateAutoInstallEligibility } = await load('version-update.mjs')
  const { createUpdateCoordinator } = await load('update-coordinator.mjs')
  const coordinator = createUpdateCoordinator({ sidecarDirectory, invalidateVersionCache() {} })
  const bridge = readFileSync(DART_BRIDGE_TGZ)
  const manifest = JSON.parse(readFileSync(new URL('../latest.json', import.meta.url)))
  globalThis.fetch = async url => {
    if (url.endsWith('/main/latest.json')) return Response.json(manifest)
    assert.equal(url, manifest.assetUrl)
    return new Response(bridge)
  }
  const release = await coordinator.handleVersionCheck({ mode: 'auto', source: 'official' })
  assert.equal(release.signatureVerified, true)
  assert.equal(release.assetSha256, sha256(bridge))
  const auto = evaluateAutoInstallEligibility({ currentVersion: '1.22.17', release })
  assert.equal(auto.skipReason, 'majorUpgrade')
  const result = await coordinator.handlePluginUpdate({ version: '2.0.1', source: 'official' })
  assert.equal(result.status, 'updated', JSON.stringify(result))
  assert.equal(result.verifiedSha256, release.assetSha256)

  const platform = process.platform === 'win32' ? 'windows' : process.platform
  const arch = process.arch === 'x64' ? 'amd64' : process.arch
  const ext = platform === 'windows' ? '.exe' : ''
  const asset = `agy-dart-${platform}-${arch}${ext}`
  const bytes = readFileSync(join(DART_GO_ASSETS, asset))
  const exe = join(root, 'bin', 'agy-dart' + ext)
  const sidecar = () => json('sidecars/dashboard/sidecar.json')
  let corrupt = true
  let requests = 0
  globalThis.fetch = async url => {
    requests++
    assert.ok(String(url).endsWith('/v2.0.1/' + asset))
    const body = Buffer.from(bytes)
    if (corrupt) body[body.length - 1] ^= 1
    return new Response(body)
  }
  const { migrate } = await load('migrate-go.mjs')
  const oldCommand = sidecar().command
  await assert.rejects(migrate())
  assert.ok(requests > 0)
  assert.equal(sidecar().command, oldCommand)
  assert.equal(existsSync(exe), false)
  corrupt = false
  if (project) {
    process.argv = [process.execPath, join(sidecarDirectory, 'server.mjs')]
    await load('server.mjs')
    for (let i = 0; i < 150 && sidecar().command === oldCommand; i++) await delay(100)
    assert.notEqual(sidecar().command, oldCommand)
  } else {
    await migrate()
  }
  assert.equal(execFileSync(exe, ['version'], { encoding: 'utf8' }).trim(), '2.0.1')
  assert.equal(json('plugin.json').version, '2.0.1')
  assert.equal(sidecar().command, exe)
  assert.deepEqual(sidecar().args, ['sidecar'])
  const { fast, context } = json('mcp_config.json').mcpServers
  assert.equal(fast.command, exe)
  assert.equal(context.command, exe)
  assert.equal(Boolean(fast.tools), project)
  assert.equal(context.tools, undefined)
  const pre = json('hooks.json')['agy-dart-lifecycle'].PreToolUse[0]
  assert.equal(pre.matcher, project ? 'run_command|read_file|view_file' : 'run_command')
  assert.match(pre.hooks[0].command, /agy-dart(?:\.exe)?["'] hook pre-tool-use$/)
  assert.equal(readFileSync(local, 'utf8'), '# keep this rule\n')
  if (project) assert.equal(existsSync(globalRoot), false)
  const count = requests
  await migrate()
  assert.equal(requests, count)
}
