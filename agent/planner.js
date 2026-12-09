import { http } from '../utilis/http.js'
import { chat, parseJson, userContent } from './llm.js'
import { commonHeaders } from '../utilis/headers.js'

// 规划阶段能直接读的文本类附件
const TEXT_EXTENSIONS = new Set([
    'txt', 'csv', 'md', 'json', 'js', 'ts', 'py', 'java', 'c', 'cpp', 'h', 'cs',
    'go', 'rs', 'sql', 'html', 'css', 'xml', 'yaml', 'yml', 'ini', 'log', 'r',
    'm', 'ipynb', 'sh', 'bat', 'ps1'
])

const MAX_PREVIEW = 4000
const MAX_FILE_SIZE = 5 * 1024 * 1024

async function readAttachment(attachment) {
    const ext = (attachment.type || attachment.name?.split('.').pop() || '').toLowerCase()
    const info = {
        name: attachment.name,
        type: attachment.type,
        size: attachment.size,
        content: '',
        readable: TEXT_EXTENSIONS.has(ext)
    }
    if (!info.readable || !attachment.url) return info

    try {
        const res = await http.get(attachment.url, {
            headers: commonHeaders,
            responseType: 'text',
            timeout: 20000,
            maxContentLength: MAX_FILE_SIZE
        })
        info.content = String(res.data).slice(0, MAX_PREVIEW)
    } catch (e) {
        info.content = `（附件读取失败：${e.message}）`
    }
    return info
}

// 读取题目附件（文本类返回内容，二进制只返回元信息）
export async function collectAttachments(question) {
    const attachments = []
    for (const attachment of question.attachments || []) {
        attachments.push(await readAttachment(attachment))
    }
    return attachments
}

const SYSTEM_PROMPT = `你是作业规划助手。根据题目和附件，判断这份作业要做什么、最终提交什么形式，并给出执行步骤。
只输出一个 JSON 对象，不要输出解释或 Markdown，字段如下：
{
  "goal": "这道题要达成的目标",
  "deliverable": "text | image | docx | pptx | pdf | code",
  "needCode": true/false,          // 是否需要编程执行（将交给 Docker 沙箱）
  "language": "编程题使用的语言，非编程题填空字符串",
  "steps": ["按顺序的可执行步骤"],
  "answerFormat": "最终答案如何组织（如 纯文本、HTML、图片+说明、代码文件+运行结果）",
  "notes": "风险或需要额外确认的点"
}
判断规则：
- 题目图片会作为图片输入一起提供，请直接阅读图片里的题目、代码或表格。
- 需要写代码、跑程序、处理数据文件、生成图表的一律 needCode=true。
- 要求提交 PPT/PDF/Word 的，deliverable 对应选择 pptx/pdf/docx。
- 要求提交网页、代码工程、压缩包等文件作业的，deliverable 选 files。
- 只要求文字作答的选 text，要求画图/截图的选 image。
- answerFormat 只描述答案内容；学生作业以纯文字为主，不要建议标题、加粗、列表等排版。
- 附件内容优先参考，不要臆造附件里的数据。`

// 整份作业共用图片（如最上面的课本页照片），去重后供每道题参考
export function collectWorkImages(detail) {
    const images = (detail.questions || []).flatMap(question => question.images || [])
    return [...new Set(images.filter(Boolean))].slice(0, 10)
}

export function isChoiceType(type = '') {
    return /^(单选题|多选题|判断题)$/.test(String(type).trim())
}

// 填空题按页面上的空逐个作答，不需要规划
export function isBlankType(question = {}) {
    return Boolean(question.blanks?.length) || /填空题/.test(question.type || '')
}

// 程序题直接用文字作答，不走代码沙箱
export function isProgramType(type = '') {
    return /程序题/.test(String(type).trim())
}

// 规划单道题
export async function planQuestion(question, { sharedImages = [] } = {}) {
    const attachments = await collectAttachments(question)
    const images = [...new Set([...sharedImages, ...(question.images || [])])]

    const input = {
        questionType: question.type,
        questionText: question.text,
        images: question.images || [],
        sharedImages,
        options: question.options || [],
        attachments
    }

    const content = await chat([
        { role: 'system', content: SYSTEM_PROMPT },
        {
            role: 'user',
            content: await userContent(JSON.stringify(input, null, 2), images)
        }
    ])
    const plan = parseJson(content)
    const deliverables = ['text', 'image', 'docx', 'pptx', 'pdf', 'code', 'files']

    return {
        goal: String(plan.goal || ''),
        deliverable: deliverables.includes(plan.deliverable) ? plan.deliverable : 'text',
        needCode: Boolean(plan.needCode),
        language: String(plan.language || ''),
        steps: Array.isArray(plan.steps) ? plan.steps.map(String) : [],
        answerFormat: String(plan.answerFormat || ''),
        notes: String(plan.notes || '')
    }
}

// 逐题规划整份作业
export async function planWork(detail, { onProgress } = {}) {
    const plans = []
    const sharedImages = collectWorkImages(detail)
    for (let i = 0; i < detail.questions.length; i++) {
        const question = detail.questions[i]
        onProgress?.(question, i + 1, detail.questions.length)

        // 选择题/判断题不需要规划，直接进入作答
        if (isChoiceType(question.type)) {
            plans.push({
                questionId: question.id,
                type: question.type,
                text: question.text,
                goal: '选出正确答案',
                deliverable: 'text',
                needCode: false,
                language: '',
                steps: [],
                answerFormat: '直接给出选项字母；判断题写对或错',
                notes: ''
            })
            continue
        }

        // 填空题/程序题也不需要规划
        if (isBlankType(question) || isProgramType(question.type)) {
            plans.push({
                questionId: question.id,
                type: question.type,
                text: question.text,
                goal: isBlankType(question) ? '按顺序填好每个空' : '按题目要求给出程序实现',
                deliverable: 'text',
                needCode: false,
                language: '',
                steps: [],
                answerFormat: isBlankType(question) ? '按空顺序给出每空内容' : '文字说明加关键代码',
                notes: ''
            })
            continue
        }

        const plan = await planQuestion(question, { sharedImages })
        plans.push({
            questionId: question.id,
            type: question.type,
            text: question.text,
            ...plan
        })
    }
    return {
        url: detail.url,
        mode: detail.mode,
        plans
    }
}
