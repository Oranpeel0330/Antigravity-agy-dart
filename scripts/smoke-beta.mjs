// Exercise the native artifact built for release, using only the temporary
// workspace and home prepared by package-beta.mjs.
import { spawnSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import assert from 'node:assert/strict'

export function verifyCandidate(bin, env, cwd) {
  const id = 'native-smoke'
  const run = (args, input) => {
    const p = spawnSync(bin, args, { cwd, env, input, encoding: 'utf8', windowsHide: true, timeout: 60000 })
    if (p.error) throw p.error
    assert.equal(p.status, 0, p.stderr)
    assert.equal(p.stderr, '')
    return p.stdout.trim().split(/\r?\n/).map(line => {
      assert.ok(Buffer.byteLength(line) <= 8800)
      return JSON.parse(line)
    })
  }
  const hook = run(['hook', 'pre-tool-use'], JSON.stringify({
    conversationId: id, cwd, tool_name: 'read_file', tool_input: { path: 'notes.txt' },
  }))
  assert.equal(hook.length, 1)
  assert.ok(hook[0] && typeof hook[0] === 'object')
  const win = process.platform === 'win32'
  let short = 'RUNNER~1'
  if (win) {
    mkdirSync(join(cwd, 'RunnerProfile'))
    const probe = spawnSync('cmd.exe', ['/d', '/c', 'for', '%I', 'in', '(RunnerProfile)', 'do', '@echo', '%~snxI'],
      { cwd, env, encoding: 'utf8', windowsHide: true, timeout: 10000 })
    assert.equal(probe.status, 0, probe.stderr)
    const alias = probe.stdout.trim()
    if (/^[A-Z0-9]+~\d+$/i.test(alias)) short = alias
    else mkdirSync(join(cwd, short)) // volumes with 8.3 generation disabled
    console.log('Windows short-path smoke', short, alias === short ? '(native)' : '(literal)')
    writeFileSync(join(cwd, short, 'notes.txt'), 'short-path-ok')
    const ps = 'Write-Output "海棠"\r\ncmd.exe /d /c "exit 17"\r\nWrite-Output "child=$LASTEXITCODE"\r\n'
    writeFileSync(join(cwd, short, 'bom.ps1'), '\uFEFF' + ps)
    writeFileSync(join(cwd, short, 'utf8.ps1'), ps)
  }
  const calls = [
    ['ctx_resume', {}],
    ['ctx_execute', { language: 'shell', code: win ? 'cmd.exe /d /c type ' + short + '\\notes.txt' : 'printf short-path-ok' }],
  ]
  if (win) for (const file of ['bom.ps1', 'utf8.ps1']) {
    calls.push(['ctx_execute', { language: 'powershell', file: short + '/' + file }])
  }
  const requests = [
    { id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26', capabilities: {} } },
    ...calls.map(([name, args], i) => ({ id: i + 2, method: 'tools/call',
      params: { name, _meta: { conversationId: id }, arguments: { cwd, ...args } } })),
  ]
  const replies = run(['mcp', 'context'], requests.map(req => JSON.stringify({ jsonrpc: '2.0', ...req })).join('\n') + '\n')
  assert.equal(replies.length, requests.length)
  const payload = id => {
    const frame = replies.find(r => r.id === id)
    assert.ok(frame?.result && !frame.result.isError, JSON.stringify(frame))
    return JSON.parse(frame.result.content[0].text)
  }
  assert.equal(payload(2).sessionId, id)
  assert.ok(!payload(2).readOnly)
  assert.equal(payload(3).exitCode, 0)
  assert.match(payload(3).output, /short-path-ok/)
  if (win) for (const request of [4, 5]) {
    assert.match(payload(request).output, /海棠[\s\S]*child=17/)
    assert.equal(payload(request).exitCode, 17)
  }
}
