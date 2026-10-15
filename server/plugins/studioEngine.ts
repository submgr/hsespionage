import { spawn } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync, statSync } from 'node:fs'
import net from 'node:net'
import { join, resolve } from 'node:path'

const PORT = 47632
const ROOT = resolve(process.cwd(), 'admin')
const SCRIPT = join(ROOT, 'process_audio.py')
const META = join(ROOT, 'library', 'engine.json')

function pythonBin(): string | undefined {
  const folders = [...(process.env.PATH || '').split(':'), '/opt/homebrew/bin', '/usr/local/bin', '/usr/bin']
  for (const folder of folders) {
    if (!folder) continue
    const full = join(folder, 'python3')
    if (existsSync(full)) return full
  }
  return undefined
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

function portOpen(): Promise<boolean> {
  return new Promise((resolvePort) => {
    const socket = net.connect(PORT, '127.0.0.1')
    const done = (open: boolean) => {
      socket.removeAllListeners()
      socket.destroy()
      resolvePort(open)
    }
    socket.once('connect', () => done(true))
    socket.once('error', () => done(false))
  })
}

export default defineNitroPlugin(() => {
  if (!existsSync(SCRIPT)) return
  const mtime = statSync(SCRIPT).mtimeMs
  let previous: { pid?: number; mtime?: number } = {}
  try {
    previous = JSON.parse(readFileSync(META, 'utf8'))
  } catch {
    previous = {}
  }
  const sameBuild = previous.mtime === mtime && typeof previous.pid === 'number' && alive(previous.pid)
  if (sameBuild) return
  if (typeof previous.pid === 'number' && alive(previous.pid)) {
    try { process.kill(previous.pid, 'SIGTERM') } catch { /* already gone */ }
  }
  const bin = pythonBin()
  if (!bin) return
  const child = spawn(bin, ['-u', SCRIPT, '--serve'], {
    cwd: process.cwd(),
    stdio: 'ignore',
    detached: true,
  })
  child.on('error', (err) => {
    console.warn('[studio] audio worker did not start:', err.message)
  })
  child.unref()
  if (!child.pid) return
  try {
    writeFileSync(META, `${JSON.stringify({ pid: child.pid, mtime })}\n`)
  } catch {
    // The library still runs the script per take if the worker is down.
  }
  void portOpen()
})
