import { http } from './http.js'
import { resolveWorkPage } from './api.js'
import { commonHeaders } from './headers.js'
import { getCookie } from './session.js'

const HOST = 'https://mooc1.chaoxing.com'

// answers: { [题目id]: 答案HTML }，简答题直接放富文本/文本
async function postWork(taskUrl, answers, save) {
    const { $, detailUrl } = await resolveWorkPage(taskUrl)
    if (detailUrl.includes('/work/view')) {
        throw new Error('该作业已提交，不能再提交')
    }

    const $form = $('#submitForm')
    if (!$form.length) throw new Error('页面中没有提交表单，可能章节任务点未达标')
    const action = $form.attr('action')
    if (!action) throw new Error('提交表单缺少 action')

    // 先带上页面里的全部隐藏字段；未选中的单选/复选框不提交
    const data = new URLSearchParams()
    $form.find('input[name], textarea[name]').each((_, el) => {
        const $el = $(el)
        const type = ($el.attr('type') || '').toLowerCase()
        if ((type === 'radio' || type === 'checkbox') && !$el.is(':checked')) return
        data.set($el.attr('name'), $el.val() ?? '')
    })

    // 题目 id 列表，格式与页面一致：id1,id2,...,（末尾带逗号）
    const questionIds = []
    $('.singleQuesId').each((_, el) => {
        const id = $(el).attr('data')
        if (id) questionIds.push(id)
    })
    data.set('answerwqbid', questionIds.map(id => `${id},`).join(''))
    data.set('pyFlag', save ? '1' : '')

    // 答案支持三种形式：
    // 1) 字符串 -> answer<题目id>
    // 2) 数组 -> answerEditor<题目id><序号>（填空题按空顺序）
    // 3) 对象 -> 逐字段写入，如 { answerEditor1231: "..." }
    Object.entries(answers || {}).forEach(([id, value]) => {
        if (Array.isArray(value)) {
            value.forEach((item, index) => {
                const name = `answerEditor${id}${index + 1}`
                if (!data.has(name)) throw new Error(`题目 ${id} 没有第 ${index + 1} 空的输入项`)
                data.set(name, item ?? '')
            })
            return
        }
        if (value && typeof value === 'object') {
            for (const [name, item] of Object.entries(value)) {
                if (!data.has(name)) throw new Error(`题目 ${id} 缺少输入项 ${name}`)
                data.set(name, item ?? '')
            }
            return
        }
        const name = `answer${id}`
        if (!data.has(name)) throw new Error(`题目 ${id} 没有对应的答案输入项`)
        data.set(name, value)
    })

    const url = `${HOST}${action}`
        + (save ? '&pyFlag=1' : '')
        + '&ua=pc&formType=post&saveStatus=1&version=1'

    // 正式提交前先走页面的账号校验，和浏览器行为保持一致
    if (!save) {
        const check = await http.get(`${HOST}/mooc-ans/work/validate`, {
            params: {
                courseId: $form.find('[name=courseId]').val(),
                classId: $form.find('[name=classId]').val(),
                cpi: $form.find('[name=cpi]').val()
            }
        })
        if (check.data?.status === 1) throw new Error('账号异常，请重新登录后再提交')
        if (check.data?.status === 2) throw new Error('提交需要验证码，无法自动提交')
    }

    const res = await http.post(url, data.toString(), {
        headers: {
            ...commonHeaders,
            'content-type': 'application/x-www-form-urlencoded; charset=UTF-8'
        }
    })
    return res.data
}

// 暂时保存（不提交）
export function saveWork(taskUrl, answers) {
    return postWork(taskUrl, answers, true)
}

// 正式提交
export function submitWork(taskUrl, answers) {
    return postWork(taskUrl, answers, false)
}

const IMAGE_MIME = {
    png: 'image/png',
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    gif: 'image/gif',
    webp: 'image/webp',
    svg: 'image/svg+xml'
}

// 上传答案里用到的图片，返回可放进 <img src> 的地址
export async function uploadAnswerImage(taskUrl, buffer, filename) {
    const { $, detailUrl } = await resolveWorkPage(taskUrl)
    if (detailUrl.includes('/work/view')) throw new Error('已提交作业不能上传附件')

    const uploadEnc = $('#uploadEnc').val()
    const uid = $('#userId').val()
    const timestamp = $('#uploadTimeStamp').val() || Date.now()
    if (!uploadEnc || !uid) throw new Error('作业页面缺少上传参数')

    const ext = (filename.split('.').pop() || '').toLowerCase()
    const form = new FormData()
    form.append('upfile', new Blob([buffer], { type: IMAGE_MIME[ext] || 'application/octet-stream' }), filename)

    const res = await fetch(`https://mooc1.chaoxing.com/upload-ans/ueditorupload/upload?t=${timestamp}&enc2=${uploadEnc}&uid=${uid}&uploadtype=work`, {
        method: 'POST',
        headers: {
            cookie: getCookie(),
            'user-agent': commonHeaders['user-agent'],
            origin: 'https://mooc1.chaoxing.com',
            referer: detailUrl
        },
        body: form
    })
    const data = await res.json().catch(() => null)
    if (!data || data.state !== 'SUCCESS' || !data.url) {
        throw new Error(`图片上传失败：${JSON.stringify(data).slice(0, 200)}`)
    }
    return data.url
}

const FILE_MIME = {
    txt: 'text/plain',
    md: 'text/markdown',
    html: 'text/html',
    htm: 'text/html',
    css: 'text/css',
    js: 'text/javascript',
    json: 'application/json',
    py: 'text/x-python',
    java: 'text/x-java-source',
    sql: 'application/sql',
    zip: 'application/zip',
    doc: 'application/msword',
    docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    ppt: 'application/vnd.ms-powerpoint',
    pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    pdf: 'application/pdf',
    png: 'image/png',
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    gif: 'image/gif'
}

// 上传任意附件，返回 { url, name, objectId, size }
export async function uploadAnswerFile(taskUrl, buffer, filename) {
    const { $, detailUrl } = await resolveWorkPage(taskUrl)
    if (detailUrl.includes('/work/view')) throw new Error('已提交作业不能上传附件')

    const uploadEnc = $('#uploadEnc').val()
    const uid = $('#userId').val()
    const timestamp = $('#uploadTimeStamp').val() || Date.now()
    if (!uploadEnc || !uid) throw new Error('作业页面缺少上传参数')

    const ext = (filename.split('.').pop() || '').toLowerCase()
    const form = new FormData()
    form.append('upfile', new Blob([buffer], { type: FILE_MIME[ext] || 'application/octet-stream' }), filename)

    const res = await fetch(`https://mooc1.chaoxing.com/upload-ans/ueditorupload/attachment?t=${timestamp}&enc2=${uploadEnc}&uid=${uid}&uploadtype=work`, {
        method: 'POST',
        headers: {
            cookie: getCookie(),
            'user-agent': commonHeaders['user-agent'],
            origin: 'https://mooc1.chaoxing.com',
            referer: detailUrl
        },
        body: form
    })
    const data = await res.json().catch(() => null)
    if (!data || data.state !== 'SUCCESS' || !data.url) {
        throw new Error(`附件上传失败：${JSON.stringify(data).slice(0, 200)}`)
    }
    return {
        url: data.url.startsWith('http') ? data.url : `${HOST}${data.url}`,
        name: data.original || filename,
        objectId: data.objectid || data.objectId || '',
        size: Number(data.size) || buffer.length
    }
}
