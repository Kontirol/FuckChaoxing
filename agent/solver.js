import fs from 'node:fs/promises'
import { createWriteStream } from 'node:fs'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { pathToFileURL } from 'node:url'
import os from 'node:os'
import path from 'node:path'
import { ZipArchive } from 'archiver'
import { http } from '../utilis/http.js'
import { chat, parseJson, userContent } from './llm.js'
import { collectAttachments, collectWorkImages, isBlankType, isChoiceType, isProgramType } from './planner.js'
import { runInSandbox } from './sandbox.js'
import { commonHeaders } from '../utilis/headers.js'

const IMAGE_EXTENSIONS = new Set(['png', 'jpg', 'jpeg', 'gif', 'svg', 'webp'])

const TEXT_SYSTEM_PROMPT = `你是学生，正在交作业。用学生平时写作业的方式直接作答，不要任何模板化格式。
只输出一个 JSON 对象，不要输出解释或 Markdown，格式：
{ "answerHtml": "答案" }
要求：
- 像学生交作业：直接写答案内容，不要“结论先行”“解题思路”“步骤如下”“检查收尾”这类标题或套话。
- 只用 <p> 分段，需要换行用 <br>；不要用加粗、标题、列表、表格，除非题目明确要求罗列或画表。
- 不要以“解：”“答：”开头，不要写“请补充信息”“请提供课本版本”这类追问。
- 题目信息不足时，用一两句话写下能确定的内容，不要长篇解释缺什么。
- 题目图片会作为图片输入一起提供，请直接阅读图片里的题目、代码或表格。
- 附件内容只能作为依据，不要编造附件里没有的数据。
- 不要输出 <html>/<body>，不要使用 Markdown 代码围栏。`

const CODE_SYSTEM_PROMPT = `你是作业求解助手，需要编写代码解决题目。只输出一个 JSON 对象，不要输出解释或 Markdown，格式：
{
  "language": "python",
  "setup": "安装依赖的命令，没有就填空字符串",
  "files": { "main.py": "完整代码" },
  "command": "运行命令，例如 python main.py",
  "explanation": "一两句话说明做了什么，不要写标题"
}
要求：
- 题目图片会作为图片输入一起提供，请直接阅读图片里的题目、代码或数据。
- 题目附件已经放在工作目录，文件名见 availableFiles，运行时可直接读取。
- 所有输出文件写到当前工作目录（/work），不要写绝对路径。
- 代码必须能非交互运行，不要使用 input()、plt.show() 等阻塞调用。
- 如果题目要求图片，把图片保存成 png 文件。`

const CHOICE_SYSTEM_PROMPT = `你是学生，正在做选择题或判断题。根据题目、选项和图片选出正确答案。
只输出一个 JSON 对象，不要输出解释或 Markdown，格式：
{ "answers": [ { "id": "题目id", "answer": "A" } ] }
要求：
- 单选题只给一个选项字母；多选题给多个字母并按字母顺序拼在一起，如 "ABC"；判断题写 "对" 或 "错"。
- id 必须原样使用输入里的题目 id。
- 每道题都要给出答案，不要遗漏。`

const BLANK_SYSTEM_PROMPT = `你是学生，正在做填空题。题目有多个空，需要按顺序填写。
只输出一个 JSON 对象，不要输出解释或 Markdown，格式：
{ "answers": ["第一个空的内容", "第二个空的内容"] }
要求：
- 数组长度必须和空的数量一致，顺序与题目一致。
- 每项只写该空要填的内容，不要带“第1空”“答：”这类前缀。
- 内容像学生手写作业一样直接，不要排版，不要加粗或列表。
- 题目图片会作为图片输入一起提供，请直接阅读。
- 如果某个空确实无从判断，写最合理的简短内容，不要写“请补充信息”。`

const PROGRAM_SYSTEM_PROMPT = `你是学生，正在做程序题。题目给出的是一个需要写代码实现的要求。
只输出一个 JSON 对象，不要输出解释或 Markdown，格式：
{ "answerHtml": "答案" }
要求：
- 直接给出实现结果：先用一两句话说明做了什么，再按文件列出关键代码。
- 代码放在 <pre> 标签里，文件名用文字写在代码前，不要用 Markdown 代码围栏。
- 代码要完整、能照着建工程，不要用“略”“同上”省略。
- 不要写“解题思路”“步骤”“总结”这类标题，不要客套话。
- 题目图片会作为图片输入一起提供，请直接阅读。`

const FILE_SYSTEM_PROMPT = `你是学生，正在完成一份需要提交文件的作业。根据题目要求直接生成可提交的文件。
只输出一个 JSON 对象，不要输出解释或 Markdown，格式：
{
  "language": "python",
  "setup": "安装依赖的命令，没有就填空字符串",
  "files": { "index.html": "完整文件内容" },
  "command": "运行命令，没有就填空字符串",
  "deliverables": ["index.html"],
  "explanation": "一两句话说明做了什么"
}
要求：
- 网页、CSS、JavaScript 等源码类作业：直接把文件内容写进 files，command 留空，deliverables 列出要提交的文件。
- Word/PPT/PDF：files 里放 Python 脚本（使用 python-docx / python-pptx / reportlab），command 运行脚本，deliverables 写生成出来的文件名。
- 所有文件写到当前工作目录，不要使用绝对路径。
- 代码必须能非交互运行，不要使用 input()、plt.show() 等阻塞调用。
- deliverables 必须和实际文件名一致，不要列出不存在的文件。
- 不要使用 Markdown 代码围栏。
- 题目图片会作为图片输入一起提供，请直接阅读。`

const escapeHtml = (value) => String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')

const escapeAttr = (value) => escapeHtml(value)
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')

// 与超星编辑器附件卡片一致的结构，网页端和手机端都能显示成文件
function buildAttachmentHtml(file) {
    const ext = (file.name.split('.').pop() || '').toLowerCase()
    const meta = {
        objectid: file.objectId,
        name: file.name,
        type: ext,
        size: String(file.size || '')
    }
    const name = Buffer.from(encodeURIComponent(JSON.stringify(meta)), 'utf8').toString('base64')
    return '<div class="editor-iframe" contenteditable="false">'
        + '<iframe frameborder="0" scrolling="no" src="/ananas/common-modules/attachment/insertCloud.html"'
        + ' class="attach-iframe" module="insertAttach"'
        + ` objectid="${escapeAttr(file.objectId)}"`
        + ` filename="${escapeAttr(file.name)}"`
        + ` filetype="${escapeAttr(ext)}"`
        + ` filesize="${escapeAttr(String(file.size || ''))}"`
        + ` name="${name}"`
        + ' style="display: block; max-width: 620px; width: 100%; height: 74px;"></iframe></div>'
}

function sanitizeFilename(name, fallback) {
    const base = path.basename(String(name || '')).replace(/[<>:"|?*\x00-\x1f]/g, '_')
    return base || fallback
}

// 保留子目录的相对路径，拒绝越界路径
function safeRelativePath(name, fallback) {
    const relative = String(name || '').replace(/\\/g, '/').replace(/^\/+/, '').trim()
    const parts = relative.split('/')
    if (!relative || parts.some(part => !part || part === '.' || part === '..')) return fallback
    return relative
}

async function writeFiles(workdir, files) {
    for (const [name, content] of Object.entries(files || {})) {
        const target = path.resolve(workdir, name)
        const relative = path.relative(workdir, target)
        if (relative.startsWith('..') || path.isAbsolute(relative)) {
            throw new Error(`非法文件名：${name}`)
        }
        await fs.mkdir(path.dirname(target), { recursive: true })
        await fs.writeFile(target, String(content), 'utf8')
    }
}

async function zipFiles(workdir, names, zipName) {
    const outputPath = path.join(workdir, zipName)
    await new Promise((resolve, reject) => {
        const output = createWriteStream(outputPath)
        const archive = new ZipArchive({ zlib: { level: 9 } })
        output.on('close', resolve)
        output.on('error', reject)
        archive.on('error', reject)
        archive.pipe(output)
        for (const name of names) archive.file(path.join(workdir, name), { name })
        archive.finalize()
    })
    return outputPath
}

function isFileDeliverable(plan = {}) {
    return ['docx', 'pptx', 'pdf', 'zip', 'files'].includes(String(plan.deliverable || ''))
}

function isOtherType(type = '') {
    return /^(其它|其他)$/.test(String(type).trim())
}

const execFileAsync = promisify(execFile)
const BROWSER_CANDIDATES = [
    process.env.SCREENSHOT_BROWSER,
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser'
].filter(Boolean)

async function findBrowser() {
    for (const candidate of BROWSER_CANDIDATES) {
        try {
            await fs.access(candidate)
            return candidate
        } catch (e) {}
    }
    return null
}

// 用无头浏览器把 HTML 渲染成截图，失败时返回 null
async function renderHtmlScreenshot(workdir, htmlName) {
    const browser = await findBrowser()
    if (!browser) return null
    const output = path.join(workdir, 'page-screenshot.png')
    try {
        await execFileAsync(browser, [
            '--headless=new',
            '--disable-gpu',
            '--hide-scrollbars',
            '--no-sandbox',
            '--window-size=1280,900',
            '--virtual-time-budget=2000',
            `--screenshot=${output}`,
            pathToFileURL(path.join(workdir, htmlName)).href
        ], { timeout: 60000 })
        const stat = await fs.stat(output)
        return stat.size > 0 ? output : null
    } catch (e) {
        return null
    }
}

// 题干明确要求提交压缩包/文件时，按文件作业处理
function wantsFileSubmission(text = '') {
    return /(zip|压缩包|压缩文件)/i.test(String(text)) && /提交|上传/.test(String(text))
}

async function downloadAttachments(question, workdir) {
    const files = []
    for (let i = 0; i < (question.attachments || []).length; i++) {
        const attachment = question.attachments[i]
        if (!attachment.url) continue
        const name = sanitizeFilename(attachment.name, `attachment-${i + 1}`)
        const res = await http.get(attachment.url, {
            headers: commonHeaders,
            responseType: 'arraybuffer',
            timeout: 30000,
            maxContentLength: 20 * 1024 * 1024
        })
        await fs.writeFile(path.join(workdir, name), Buffer.from(res.data))
        files.push(name)
    }
    return files
}

function normalizeChoice(question, raw) {
    const labels = (question.options || []).map(option => String(option.label || '').toUpperCase()).filter(Boolean)
    const text = String(raw ?? '').trim()

    if (/判断/.test(question.type || '')) {
        const value = text.toLowerCase()
        // 页面内部存的是 true/false，展示成对/错
        if (['对', '正确', 'true', 'a', '√', 't', 'yes', '是'].includes(value)) return 'true'
        if (['错', '错误', 'false', 'b', '×', 'f', 'no', '否'].includes(value)) return 'false'
        return ''
    }

    let tokens
    if (Array.isArray(raw)) {
        tokens = raw.map(String)
    } else {
        const upper = text.toUpperCase()
        tokens = /^[A-Z]+$/.test(upper) ? upper.split('') : upper.split(/[^A-Z]+/).filter(Boolean)
    }
    const letters = [...new Set(tokens.flatMap(token => {
        const value = token.trim().toUpperCase()
        if (labels.includes(value)) return [value]
        // 兼容模型把多个字母拼成一个 token 的情况
        if (/^[A-Z]+$/.test(value)) return value.split('').filter(char => labels.includes(char))
        return []
    }))]
    letters.sort((a, b) => labels.indexOf(a) - labels.indexOf(b))
    if (/多选/.test(question.type || '')) return letters.join('')
    return letters[0] || ''
}

// 批量作答选择题/判断题，返回 Map<题目id, { answerValue, answerHtml }>
async function solveChoiceBatch(questions, { sharedImages = [] } = {}) {
    const payload = questions.map(question => ({
        id: question.id,
        type: question.type,
        text: question.text,
        options: (question.options || []).map(option => ({ label: option.label, text: option.text })),
        images: question.images || []
    }))
    const images = [...new Set([...sharedImages, ...questions.flatMap(question => question.images || [])])]

    const content = await chat([
        { role: 'system', content: CHOICE_SYSTEM_PROMPT },
        { role: 'user', content: await userContent(JSON.stringify(payload, null, 2), images) }
    ])
    const data = parseJson(content)
    const list = Array.isArray(data.answers) ? data.answers : []
    const rawById = new Map(list.map(item => [String(item.id || ''), item.answer]))

    const result = new Map()
    for (const question of questions) {
        const value = normalizeChoice(question, rawById.get(question.id))
        if (!value) continue
        const display = /判断/.test(question.type || '')
            ? (value === 'true' ? '对' : '错')
            : value
        result.set(question.id, {
            answerValue: value,
            answerHtml: `<p>${escapeHtml(display)}</p>`
        })
    }
    return result
}


// 填空题：按页面上的空顺序逐空作答，返回 { answerEditor<qid><n>: 内容 }
async function solveBlankQuestion(question, plan, { sharedImages = [] } = {}) {
    const blanks = question.blanks || []
    if (!blanks.length) throw new Error('页面中没有找到填空题的作答项')

    const attachments = await collectAttachments(question)
    const images = [...new Set([...sharedImages, ...(question.images || [])])]
    const content = await chat([
        { role: 'system', content: BLANK_SYSTEM_PROMPT },
        {
            role: 'user',
            content: await userContent(JSON.stringify({
                questionType: question.type,
                questionText: question.text,
                blankCount: blanks.length,
                blankLabels: blanks.map(blank => blank.label),
                images: question.images || [],
                sharedImages,
                attachments,
                plan
            }, null, 2), images)
        }
    ])
    const data = parseJson(content)
    const raw = Array.isArray(data.answers) ? data.answers : []
    const values = blanks.map((blank, index) => {
        const item = raw[index]
        if (item && typeof item === 'object') return String(item.answer ?? item.content ?? '').trim()
        return String(item ?? '').trim()
    })
    if (values.every(value => !value)) throw new Error('模型没有返回填空答案')

    const answerValue = {}
    blanks.forEach((blank, index) => {
        answerValue[blank.name] = values[index] || ''
    })
    const answerHtml = blanks.map((blank, index) =>
        `<p>${escapeHtml(blank.label)}：${escapeHtml(values[index] || '')}</p>`
    ).join('\n')

    return { answerHtml, answerValue }
}

// 程序题：题目通常是写一个项目，这里生成文字说明和关键代码
async function solveProgramQuestion(question, plan, { sharedImages = [] } = {}) {
    const attachments = await collectAttachments(question)
    const images = [...new Set([...sharedImages, ...(question.images || [])])]
    const content = await chat([
        { role: 'system', content: PROGRAM_SYSTEM_PROMPT },
        {
            role: 'user',
            content: await userContent(JSON.stringify({
                questionType: question.type,
                questionText: question.text,
                images: question.images || [],
                sharedImages,
                attachments,
                plan
            }, null, 2), images)
        }
    ])
    const data = parseJson(content)
    const answerHtml = String(data.answerHtml || '').trim()
    if (!answerHtml) throw new Error('模型没有返回程序题答案')

    const field = question.answerField || `answer${question.id}`
    return { answerHtml, answerValue: { [field]: answerHtml } }
}

async function solveTextQuestion(question, plan, { sharedImages = [] } = {}) {
    const attachments = await collectAttachments(question)
    const images = [...new Set([...sharedImages, ...(question.images || [])])]
    const content = await chat([
        { role: 'system', content: TEXT_SYSTEM_PROMPT },
        {
            role: 'user',
            content: await userContent(JSON.stringify({
                questionType: question.type,
                questionText: question.text,
                images: question.images || [],
                sharedImages,
                attachments,
                plan
            }, null, 2), images)
        }
    ])
    let data
    try {
        data = parseJson(content)
    } catch (e) {
        // 模型偶尔直接返回 HTML 而不包 JSON，这里兼容一下
        if (/<(p|br|pre|div)\b/i.test(content)) data = { answerHtml: content }
        else throw e
    }
    const answerHtml = String(data.answerHtml || '').trim()
    if (!answerHtml) throw new Error('模型没有返回答案内容')

    // 只拦截特别长的“请补充信息”模板，短句回答保留
    const plain = answerHtml.replace(/<[^>]+>/g, '').replace(/\s+/g, '')
    const metaAnswer = /请补充|请提供|请把.*题干|课本版本|没有提供.{0,12}(题干|题目|图片)|没有附上.{0,12}(题目|题干|图片|课本)|看不到.{0,8}(题目|题干)|没法写|无法作答|无法给出.{0,6}答案/
    if (plain.length > 200 && metaAnswer.test(plain)) {
        throw new Error('题目缺少题干或图片，模型无法给出有效答案')
    }
    return { answerHtml, answerValue: answerHtml }
}

async function requestCodeSpec(question, plan, availableFiles, feedback, sharedImages = []) {
    const attachments = await collectAttachments(question)
    const images = [...new Set([...sharedImages, ...(question.images || [])])]
    const content = await chat([
        { role: 'system', content: CODE_SYSTEM_PROMPT },
        {
            role: 'user',
            content: await userContent(JSON.stringify({
                questionType: question.type,
                questionText: question.text,
                images: question.images || [],
                sharedImages,
                attachments,
                availableFiles,
                plan,
                previousError: feedback || undefined
            }, null, 2), images)
        }
    ])
    const spec = parseJson(content)
    const files = {}
    for (const [name, code] of Object.entries(spec.files || {})) {
        files[sanitizeFilename(name, 'main.txt')] = String(code)
    }
    const command = String(spec.command || '').trim()
    if (!command) throw new Error('模型没有返回运行命令')
    if (!Object.keys(files).length) throw new Error('模型没有返回代码文件')
    return {
        language: String(spec.language || plan.language || 'python').toLowerCase(),
        setup: String(spec.setup || '').trim(),
        files,
        command,
        explanation: String(spec.explanation || '').trim()
    }
}

async function solveCodeQuestion(question, plan, { uploadImage, sharedImages = [] } = {}) {
    const workdir = await fs.mkdtemp(path.join(os.tmpdir(), 'cx-solve-'))
    try {
        const availableFiles = await downloadAttachments(question, workdir)

        let spec
        let run
        let feedback = ''
        for (let attempt = 1; attempt <= 2; attempt++) {
            spec = await requestCodeSpec(question, plan, availableFiles, feedback, sharedImages)
            run = await runInSandbox({
                language: spec.language,
                files: spec.files,
                setup: spec.setup,
                command: spec.command,
                workdir
            })
            if (run.exitCode === 0) break
            feedback = `exit=${run.exitCode}${run.timedOut ? '（超时）' : ''}\nstdout:\n${run.stdout.slice(-2000)}\nstderr:\n${run.stderr.slice(-2000)}`
        }

        if (run.exitCode !== 0) {
            throw new Error(`代码执行失败：${(run.stderr || run.stdout || '未知错误').slice(0, 500)}`)
        }

        const parts = []
        if (spec.explanation) {
            parts.push(`<p>${escapeHtml(spec.explanation).replace(/\n/g, '<br>')}</p>`)
        }
        for (const [name, code] of Object.entries(spec.files)) {
            parts.push(`<p>代码（${escapeHtml(name)}）：</p><pre>${escapeHtml(code)}</pre>`)
        }
        const stdout = run.stdout.trim()
        if (stdout) {
            parts.push(`<p>运行结果：</p><pre>${escapeHtml(stdout)}</pre>`)
        }

        for (const output of run.outputs) {
            const ext = output.name.split('.').pop().toLowerCase()
            if (!IMAGE_EXTENSIONS.has(ext) || !output.base64) continue
            if (uploadImage) {
                const url = await uploadImage(Buffer.from(output.base64, 'base64'), path.basename(output.name))
                parts.push(`<p><img src="${url}" class="ans-ued-img"></p>`)
            } else {
                parts.push(`<p>（输出图片 ${escapeHtml(output.name)} 未上传）</p>`)
            }
        }

        return {
            answerHtml: parts.join('\n'),
            answerValue: parts.join('\n'),
            code: spec.files,
            run: {
                exitCode: run.exitCode,
                stdout: run.stdout,
                stderr: run.stderr,
                mode: run.mode
            },
            outputs: run.outputs.map(output => ({ name: output.name, size: output.size }))
        }
    } finally {
        await fs.rm(workdir, { recursive: true, force: true })
    }
}

async function requestFileSpec(question, plan, availableFiles, feedback, sharedImages = []) {
    const attachments = await collectAttachments(question)
    const images = [...new Set([...sharedImages, ...(question.images || [])])]
    const content = await chat([
        { role: 'system', content: FILE_SYSTEM_PROMPT },
        {
            role: 'user',
            content: await userContent(JSON.stringify({
                questionType: question.type,
                questionText: question.text,
                images: question.images || [],
                sharedImages,
                attachments,
                availableFiles,
                plan,
                previousError: feedback || undefined
            }, null, 2), images)
        }
    ])
    const spec = parseJson(content)
    const files = {}
    for (const [name, code] of Object.entries(spec.files || {})) {
        files[safeRelativePath(name, 'file.txt')] = String(code)
    }
    if (!Object.keys(files).length) throw new Error('模型没有返回要提交的文件')
    const deliverables = (Array.isArray(spec.deliverables) ? spec.deliverables : [])
        .map(name => safeRelativePath(name, ''))
        .filter(Boolean)
    return {
        language: String(spec.language || plan.language || 'python').toLowerCase(),
        setup: String(spec.setup || '').trim(),
        files,
        command: String(spec.command || '').trim(),
        deliverables,
        explanation: String(spec.explanation || '').trim()
    }
}

// 需要提交文件的作业：生成文件、必要时执行脚本，上传附件并嵌入答案
async function solveFileQuestion(question, plan, { uploadFile, uploadImage, sharedImages = [] } = {}) {
    if (!uploadFile) throw new Error('缺少附件上传能力')
    const workdir = await fs.mkdtemp(path.join(os.tmpdir(), 'cx-file-'))
    try {
        const availableFiles = await downloadAttachments(question, workdir)

        let spec
        let run = null
        let feedback = ''
        for (let attempt = 1; attempt <= 2; attempt++) {
            spec = await requestFileSpec(question, plan, availableFiles, feedback, sharedImages)
            await writeFiles(workdir, spec.files)
            if (!spec.command) break
            run = await runInSandbox({
                language: spec.language,
                files: {},
                setup: spec.setup,
                command: spec.command,
                workdir
            })
            if (run.exitCode === 0) break
            feedback = `exit=${run.exitCode}${run.timedOut ? '（超时）' : ''}\nstdout:\n${run.stdout.slice(-2000)}\nstderr:\n${run.stderr.slice(-2000)}`
        }

        if (run && run.exitCode !== 0) {
            throw new Error(`生成文件失败：${(run.stderr || run.stdout || '未知错误').slice(0, 500)}`)
        }

        const names = spec.deliverables.length ? spec.deliverables : Object.keys(spec.files)
        const parts = []
        if (spec.explanation) {
            parts.push(`<p>${escapeHtml(spec.explanation).replace(/\n/g, '<br>')}</p>`)
        }

        const uploaded = []
        const textFiles = []
        const linkParts = []
        for (const name of names) {
            let buffer
            try {
                buffer = await fs.readFile(path.join(workdir, name))
            } catch (e) {
                continue
            }
            const ext = name.split('.').pop().toLowerCase()
            if (IMAGE_EXTENSIONS.has(ext)) {
                if (!uploadImage) continue
                const url = await uploadImage(buffer, path.basename(name))
                linkParts.push(`<p><img src="${url}" class="ans-ued-img"></p>`)
                continue
            }
            const file = await uploadFile(buffer, path.basename(name))
            uploaded.push(file)
            textFiles.push(name)
            linkParts.push(file.objectId
                ? buildAttachmentHtml(file)
                : `<p>提交文件：<a href="${file.url}" target="_blank">${escapeHtml(file.name)}</a></p>`)
        }

        // 网页类作业额外渲染一张页面截图，避免答案只有文字
        const htmlName = textFiles.find(name => /\.html?$/i.test(name))
        if (htmlName && uploadImage) {
            const screenshot = await renderHtmlScreenshot(workdir, htmlName)
            if (screenshot) {
                const url = await uploadImage(await fs.readFile(screenshot), '页面截图.png')
                parts.push(`<p><img src="${url}" class="ans-ued-img"></p>`)
            }
        }
        parts.push(...linkParts)

        if (textFiles.length > 1 || (/zip|压缩包|压缩文件/i.test(question.text || '') && textFiles.length >= 1)) {
            const zipPath = await zipFiles(workdir, textFiles, '作业附件.zip')
            const zipFile = await uploadFile(await fs.readFile(zipPath), '作业附件.zip')
            parts.push(`<p>打包下载：<a href="${zipFile.url}" target="_blank">作业附件.zip</a></p>`)
        }

        if (!uploaded.length && !parts.some(part => part.includes('<img'))) {
            throw new Error('没有生成可提交的文件')
        }

        const answerHtml = parts.join('\n')
        const field = question.answerField || `answer${question.id}`
        return {
            answerHtml,
            answerValue: { [field]: answerHtml },
            files: uploaded
        }
    } finally {
        await fs.rm(workdir, { recursive: true, force: true })
    }
}

// 求解单道题
export async function solveQuestion(question, plan, options = {}) {
    if (isChoiceType(question.type)) {
        const solvedMap = await solveChoiceBatch([question], options)
        const solved = solvedMap.get(question.id)
        if (!solved) throw new Error('模型没有返回有效答案')
        return { deliverable: 'text', ...solved }
    }
    if (isBlankType(question)) {
        return {
            deliverable: 'text',
            ...await solveBlankQuestion(question, plan, options)
        }
    }
    if (isProgramType(question.type)) {
        return {
            deliverable: 'text',
            ...await solveProgramQuestion(question, plan, options)
        }
    }
    if (isFileDeliverable(plan) || isOtherType(question.type) || wantsFileSubmission(question.text)) {
        return {
            deliverable: plan.deliverable || 'files',
            ...await solveFileQuestion(question, plan, options)
        }
    }
    if (plan.needCode) {
        return {
            deliverable: plan.deliverable || 'code',
            ...await solveCodeQuestion(question, plan, options)
        }
    }
    const solved = await solveTextQuestion(question, plan, options)
    const isDoc = plan.deliverable === 'image'
    return {
        deliverable: plan.deliverable || 'text',
        fallbackToText: isDoc,
        ...solved
    }
}

// 逐题求解，选择题按批处理，单题失败不影响其他题
export async function solveWork(detail, planResult, { onProgress, uploadImage, uploadFile } = {}) {
    const plans = new Map(planResult.plans.map(plan => [plan.questionId, plan]))
    const sharedImages = collectWorkImages(detail)
    const results = []
    const questions = detail.questions
    let index = 0

    while (index < questions.length) {
        const question = questions[index]
        const plan = plans.get(question.id) || {}

        // 连续的选择题/判断题合并成一批
        if (isChoiceType(question.type)) {
            const batch = []
            while (index < questions.length && isChoiceType(questions[index].type) && batch.length < 20) {
                batch.push(questions[index])
                onProgress?.(questions[index], index + 1, questions.length)
                index++
            }
            try {
                const solvedMap = await solveChoiceBatch(batch, { sharedImages })
                for (const item of batch) {
                    const solved = solvedMap.get(item.id)
                    results.push(solved
                        ? { questionId: item.id, type: item.type, deliverable: 'text', ...solved }
                        : { questionId: item.id, type: item.type, error: '模型没有返回该题答案' })
                }
            } catch (error) {
                for (const item of batch) {
                    results.push({ questionId: item.id, type: item.type, error: error.message })
                }
            }
            continue
        }

        onProgress?.(question, index + 1, questions.length)
        try {
            const solved = await solveQuestion(question, plan, { uploadImage, uploadFile, sharedImages })
            results.push({
                questionId: question.id,
                type: question.type,
                ...solved
            })
        } catch (error) {
            results.push({
                questionId: question.id,
                type: question.type,
                error: error.message
            })
        }
        index++
    }

    return {
        url: detail.url,
        mode: detail.mode,
        results
    }
}
