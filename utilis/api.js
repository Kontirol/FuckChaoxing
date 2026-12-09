import { http } from './http.js'
import qs from 'qs'
import * as cheerio from 'cheerio'
import { commonHeaders } from './headers.js'

const HOST = 'https://mooc1.chaoxing.com'

// 课程主页跳转时会下发新的 cookie，这里做简单的合并
const createCookieJar = () => {
    const jar = new Map()
    commonHeaders.cookie.split(';').forEach(part => {
        const i = part.indexOf('=')
        if (i > 0) jar.set(part.slice(0, i).trim(), part.slice(i + 1).trim())
    })
    return {
        value: () => [...jar].map(([k, v]) => `${k}=${v}`).join('; '),
        absorb: (setCookie = []) => setCookie.forEach(item => {
            const pair = item.split(';')[0]
            const i = pair.indexOf('=')
            if (i > 0) jar.set(pair.slice(0, i).trim(), pair.slice(i + 1).trim())
        })
    }
}

const decodeAttachMeta = (name) => {
    try {
        return JSON.parse(decodeURIComponent(Buffer.from(name, 'base64').toString('utf8')))
    } catch (e) {
        return {}
    }
}

// 获取课程列表
export async function getCourses() {
    const res = await http.post('https://mooc2-ans.chaoxing.com/mooc2-ans/visit/courselistdata', qs.stringify({
        courseType: 1,
        courseFolderId: 0,
        pageHeader: -1,
        single: 0,
        superstarClass: 0,
        isFirefly: 0,
        courseLevelLabelId: 0
    }), { headers: commonHeaders, responseType: 'text' })

    const $ = cheerio.load(res.data)
    const courses = []
    $('#stuNormalCourseListDiv .course').each((_, el) => {
        const $el = $(el)
        const courseId = $el.find('.courseId').val()
        const classId = $el.find('.clazzId').val()
        if (!courseId || !classId) return
        courses.push({
            name: $el.find('.course-name').text().trim(),
            courseId,
            classId,
            cpi: $el.find('.curPersonId').val() || ''
        })
    })

    if (!courses.length && !$('#stuNormalCourseListDiv').length) {
        throw new Error('没有获取到课程，登录态可能已失效，请用 login 命令更新 Cookie')
    }
    return courses
}

// 进入课程主页拿作业入口的 enc
async function getWorkEnc(course) {
    const jar = createCookieJar()
    const headers = () => ({ ...commonHeaders, cookie: jar.value() })

    const res = await http.get(`${HOST}/visit/stucoursemiddle`, {
        headers: headers(),
        params: {
            courseid: course.courseId,
            clazzid: course.classId,
            cpi: course.cpi,
            ismooc2: '1',
            v: '2'
        },
        responseType: 'text',
        maxRedirects: 0,
        validateStatus: () => true
    })
    jar.absorb(res.headers['set-cookie'])
    if (!res.headers.location) throw new Error('无法进入课程主页，请检查 cookie 是否有效')

    const home = await http.get(res.headers.location, { headers: headers(), responseType: 'text' })
    jar.absorb(home.headers['set-cookie'])
    const workEnc = cheerio.load(home.data)('#workEnc').val()
    if (!workEnc) throw new Error('课程主页中未找到作业入口参数')
    return workEnc
}

// 获取某课程的作业列表
export async function getWorks(course) {
    const enc = await getWorkEnc(course)
    const fetchPage = async (pageNum) => {
        const res = await http.get(`${HOST}/mooc2/work/list`, {
            headers: commonHeaders,
            params: {
                courseId: course.courseId,
                classId: course.classId,
                cpi: course.cpi,
                ut: 's',
                t: Date.now(),
                enc,
                ...(pageNum > 1 ? { pageNum } : {})
            },
            responseType: 'text'
        })

        const $ = cheerio.load(res.data)
        const works = []
        $('.bottomList ul li').each((_, el) => {
            const $el = $(el)
            const taskUrl = $el.attr('data')
            if (!taskUrl) return
            works.push({
                name: $el.find('.right-content .overHidden2').text().trim(),
                status: $el.find('.right-content .status').text().trim(),
                taskUrl
            })
        })

        // 分页脚本里带总页数：pageNum : 2
        const totalPages = Number((res.data.match(/pageNum\s*:\s*(\d+)/) || [])[1] || 1)
        return { works, totalPages }
    }

    const first = await fetchPage(1)
    const all = [...first.works]
    for (let page = 2; page <= first.totalPages; page++) {
        const { works } = await fetchPage(page)
        all.push(...works)
    }

    const seen = new Set()
    return all.filter(work => {
        if (seen.has(work.taskUrl)) return false
        seen.add(work.taskUrl)
        return true
    })
}

// 打开作业页：自动跟随 task 跳转，已交进 view，未交进 dowork
export async function resolveWorkPage(taskUrl) {
    const task = await http.get(taskUrl, {
        headers: commonHeaders,
        responseType: 'text',
        maxRedirects: 0,
        validateStatus: () => true
    })
    const detailUrl = task.headers.location || taskUrl
    const res = await http.get(detailUrl, { headers: commonHeaders, responseType: 'text' })
    return {
        detailUrl,
        mode: detailUrl.includes('/work/view') ? 'view' : 'dowork',
        html: res.data,
        $: cheerio.load(res.data)
    }
}

// 获取作业详情（未交跳到 dowork，已交跳到 view）
export async function getWorkDetail(taskUrl) {
    const { $, detailUrl, mode } = await resolveWorkPage(taskUrl)

    const questions = []
    $('.singleQuesId').each((_, el) => {
        const $q = $(el)
        const $title = ($q.find('.mark_name').length ? $q.find('.mark_name') : $q.find('.Zy_TItle')).first()

        // 克隆标题后去掉题型标签并把换行符规整，避免只取到第一个 <p> 导致题干缺失
        const $clone = $title.clone()
        $clone.find('.colorShallow').remove()
        $clone.find('br').replaceWith('\n')
        $clone.find('p, div, li').each((_, node) => {
            $(node).append('\n')
        })

        const text = $clone
            .text()
            .replace(/\u00a0/g, ' ')
            .split('\n')
            .map(line => line.replace(/[ \t]+/g, ' ').trim())
            .filter(Boolean)
            .join('\n')
            // 去掉题号，如 “1.”、“2、”
            .replace(/^\d+\s*[、.．]\s*/, '')
            // 去掉未包在 colorShallow 里的题型标签，如 “(单选题)”
            .replace(/^[（(【\[]\s*(单选题|多选题|判断题|填空题|简答题|论述题|名词解释|计算题|问答题)\s*[）)】\]]\s*/, '')

        const images = $title.find('img').map((_, img) => {
            const src = $(img).attr('src')
            if (!src) return null
            return src.startsWith('//') ? `https:${src}` : src
        }).get().filter(Boolean)

        // 题干里以 iframe 形式嵌入的云盘附件
        const attachments = $title.find('iframe.attach-iframe, iframe[objectid]').map((_, iframe) => {
            const $iframe = $(iframe)
            const objectid = $iframe.attr('objectid')
            if (!objectid) return null
            const meta = decodeAttachMeta($iframe.attr('name') || '')
            const filename = $iframe.attr('filename') || meta.name || ''
            const filetype = $iframe.attr('filetype') || meta.type || ''
            return {
                objectid,
                name: filename,
                type: filetype,
                size: meta.size || '',
                url: `${HOST}/mooc-ans/ueditorupload/read?objectId=${objectid}&fileOriName=${encodeURIComponent(filename)}`
            }
        }).get().filter(Boolean)

        const typeName = $q.attr('typeName') || $q.attr('typename') || $q.find('.colorShallow').first().text().replace(/[()（）]/g, '')
        const id = $q.attr('data') || ''
        const answerType = $q.find(`input[name="answertype${id}"]`).val() || ''

        // 填空题：每个空对应一个 answerEditor<题目id><序号> 编辑器
        const blanks = []
        $q.find('textarea').each((_, textarea) => {
            const name = $(textarea).attr('name') || ''
            const match = name.match(new RegExp(`^answerEditor${id}(\\d+)$`))
            if (!match) return
            const label = $(textarea).closest('.Answer').find('.tiankong').text().trim()
            blanks.push({
                name,
                index: Number(match[1]),
                label: label || `第${match[1]}空`
            })
        })
        blanks.sort((a, b) => a.index - b.index)

        // 简答题/程序题等单编辑器题目的答案字段
        const answerField = $q.find(`textarea[name="answer${id}"]`).length ? `answer${id}` : ''

        // 选择题/判断题选项
        const options = $q.find('.answerBg').map((_, option) => {
            const $option = $(option)
            const $num = $option.find('.num_option, .num_option_dx').first()
            return {
                label: $num.text().trim(),
                value: $num.attr('data') || '',
                text: $option.find('.answer_p').text().trim()
            }
        }).get()

        questions.push({
            id,
            type: typeName.trim(),
            text,
            images,
            attachments,
            answerType,
            answerField,
            blanks,
            options
        })
    })

    return {
        mode,
        url: detailUrl,
        questions
    }
}
