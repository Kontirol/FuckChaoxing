import { spawn } from 'node:child_process'
import fs from 'node:fs/promises'
import path from 'node:path'

const DOCKER_BIN = process.env.DOCKER_BIN || 'docker'

export const LANGUAGE_IMAGES = {
    python: 'python:3.11-slim',
    node: 'node:20-slim',
    javascript: 'node:20-slim',
    typescript: 'node:20-slim',
    java: 'eclipse-temurin:17-jdk',
    c: 'gcc:13',
    cpp: 'gcc:13',
    'c++': 'gcc:13',
    go: 'golang:1.22',
    r: 'r-base:4.3'
}

// docker | local，local 仅供本机调试，不具备隔离能力
export function sandboxMode() {
    return (process.env.SANDBOX || 'docker').toLowerCase()
}

let dockerReady = null
export function isDockerAvailable() {
    if (dockerReady) return dockerReady
    dockerReady = new Promise(resolve => {
        const child = spawn(DOCKER_BIN, ['version', '--format', '{{.Server.Version}}'], { windowsHide: true })
        child.on('error', () => resolve(false))
        child.on('close', code => resolve(code === 0))
    })
    return dockerReady
}

function runProcess(command, args, { cwd, timeoutMs, shell = false } = {}) {
    return new Promise(resolve => {
        const child = spawn(command, args, { cwd, shell, windowsHide: true })
        let stdout = ''
        let stderr = ''
        let timedOut = false

        const timer = setTimeout(() => {
            timedOut = true
            child.kill()
        }, timeoutMs || 180000)

        child.stdout?.on('data', chunk => {
            stdout += chunk.toString()
            if (stdout.length > 1024 * 1024) stdout = stdout.slice(-1024 * 1024)
        })
        child.stderr?.on('data', chunk => {
            stderr += chunk.toString()
            if (stderr.length > 1024 * 1024) stderr = stderr.slice(-1024 * 1024)
        })
        child.on('error', error => {
            clearTimeout(timer)
            resolve({ exitCode: -1, stdout, stderr: stderr + error.message, timedOut })
        })
        child.on('close', code => {
            clearTimeout(timer)
            resolve({ exitCode: code, stdout, stderr, timedOut })
        })
    })
}

async function listFiles(dir, base = dir) {
    const files = []
    for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name)
        if (entry.isDirectory()) {
            files.push(...await listFiles(full, base))
        } else {
            const stat = await fs.stat(full)
            files.push({
                name: path.relative(base, full).replace(/\\/g, '/'),
                path: full,
                size: stat.size
            })
        }
    }
    return files
}

async function collectOutputs(workdir, before) {
    const after = await listFiles(workdir)
    const outputs = []
    for (const file of after) {
        if (before.has(file.name)) continue
        const item = { name: file.name, size: file.size }
        if (file.size <= 3 * 1024 * 1024) {
            item.base64 = (await fs.readFile(file.path)).toString('base64')
        }
        outputs.push(item)
    }
    return outputs
}

// 用来在容器里切分“安装依赖”和“运行代码”的输出
const SETUP_MARKER = '__CX_SETUP_DONE__'

// 在沙箱里写文件并执行，返回 stdout/stderr 和产生的文件
export async function runInSandbox({ language, files, setup, command, workdir, timeoutMs = 180000 }) {
    if (!command) throw new Error('缺少要执行的命令')
    await fs.mkdir(workdir, { recursive: true })

    for (const [name, content] of Object.entries(files || {})) {
        const target = path.resolve(workdir, name)
        const relative = path.relative(workdir, target)
        if (relative.startsWith('..') || path.isAbsolute(relative)) {
            throw new Error(`非法文件名：${name}`)
        }
        await fs.mkdir(path.dirname(target), { recursive: true })
        await fs.writeFile(target, String(content), 'utf8')
    }

    const before = new Set((await listFiles(workdir)).map(file => file.name))
    const mode = sandboxMode()
    let setupStdout = ''
    let setupStderr = ''

    let result
    if (mode === 'local') {
        console.warn('警告：SANDBOX=local，代码将直接在本机执行，不具备隔离能力')
        result = { exitCode: 0, stdout: '', stderr: '', timedOut: false }
        const steps = [setup, command].filter(Boolean)
        for (let i = 0; i < steps.length; i++) {
            const isSetup = Boolean(setup) && i === 0
            const step = await runProcess(steps[i], [], { cwd: workdir, timeoutMs, shell: true })
            if (isSetup) {
                setupStdout += step.stdout
                setupStderr += step.stderr
                if (step.exitCode !== 0) {
                    // 安装失败时把输出并入结果，便于排查
                    result = {
                        exitCode: step.exitCode,
                        stdout: setupStdout,
                        stderr: setupStderr,
                        timedOut: step.timedOut
                    }
                    break
                }
                continue
            }
            result = {
                exitCode: step.exitCode,
                stdout: result.stdout + step.stdout,
                stderr: result.stderr + step.stderr,
                timedOut: step.timedOut
            }
            if (step.exitCode !== 0) break
        }
    } else {
        if (!(await isDockerAvailable())) {
            throw new Error('未检测到 Docker，请安装并启动 Docker Desktop，或临时设置 SANDBOX=local（不安全，仅供调试）')
        }
        const image = process.env.SANDBOX_IMAGE || LANGUAGE_IMAGES[language] || LANGUAGE_IMAGES.python
        const container = `cx-sandbox-${Date.now()}`
        const args = [
            'run', '--rm', '--name', container,
            '--memory', process.env.SANDBOX_MEMORY || '1g',
            '--cpus', process.env.SANDBOX_CPUS || '1',
            '-v', `${path.resolve(workdir)}:/work`,
            '-w', '/work'
        ]
        // 默认做基础加固，可通过 SANDBOX_HARDEN=0 关闭
        if (process.env.SANDBOX_HARDEN !== '0') {
            args.push(
                '--cap-drop', 'ALL',
                '--security-opt', 'no-new-privileges',
                '--pids-limit', process.env.SANDBOX_PIDS || '256'
            )
        }
        if (process.env.SANDBOX_NETWORK) args.push('--network', process.env.SANDBOX_NETWORK)
        const script = [setup, setup ? `echo ${SETUP_MARKER}` : '', command].filter(Boolean).join('\n')
        args.push(image, 'sh', '-c', script)

        result = await runProcess(DOCKER_BIN, args, { timeoutMs })
        if (result.timedOut) {
            await runProcess(DOCKER_BIN, ['rm', '-f', container], { timeoutMs: 20000 })
        }

        // 成功时把安装依赖的输出切出去，只保留代码运行结果
        if (result.exitCode === 0 && setup) {
            const index = result.stdout.indexOf(SETUP_MARKER)
            if (index >= 0) {
                setupStdout = result.stdout.slice(0, index)
                result = {
                    ...result,
                    stdout: result.stdout.slice(index + SETUP_MARKER.length).replace(/^[\r\n]+/, '')
                }
            }
        }

        // Linux 下容器通常以 root 写文件，交还属主，避免宿主机无法清理
        if (process.platform !== 'win32' && typeof process.getuid === 'function') {
            await runProcess(DOCKER_BIN, [
                'run', '--rm',
                '-v', `${path.resolve(workdir)}:/work`,
                image, 'chown', '-R', `${process.getuid()}:${process.getgid()}`, '/work'
            ], { timeoutMs: 30000 })
        }
    }

    return {
        ...result,
        setupStdout,
        setupStderr,
        mode,
        outputs: await collectOutputs(workdir, before),
        workdir
    }
}
