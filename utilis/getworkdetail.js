import axios from 'axios'
import qs from 'qs'
import * as cheerio from 'cheerio'
import { commonHeaders } from './headers.js'

const defaultUrl = "https://mooc1.chaoxing.com/mooc-ans/mooc2/work/dowork"

const defaultParams = {
    'courseId': '268315263',
    'classId': '157738365',
    'cpi': '429766431',
    'workId': '59188832',
    'answerId': '55852792',
    'standardEnc': 'c831ed3d2b1ccab2aa4049b042108325',
    'enc': '017b8707096f2e6c3cf708c0dbfa301e'
}

// 可直接传入作业地址：node utilis/getworkdetail.js "https://.../work/view?..." 或 ".../work/dowork?..."
const target = process.argv[2]
const url = target ? `${new URL(target).origin}${new URL(target).pathname}` : defaultUrl
const params = target ? Object.fromEntries(new URL(target).searchParams) : defaultParams

const decodeAttachMeta = (name) => {
    try {
        return JSON.parse(decodeURIComponent(Buffer.from(name, 'base64').toString('utf8')))
    } catch (e) {
        return {}
    }
}

try {
    const res = await axios.get(url, {
        headers:commonHeaders,
        params,
        responseType: 'text'
    })
    const $ = cheerio.load(res.data)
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
                url: `https://mooc1.chaoxing.com/mooc-ans/ueditorupload/read?objectId=${objectid}&fileOriName=${encodeURIComponent(filename)}`
            }
        }).get().filter(Boolean)

        const typeName = $q.attr('typeName') || $q.attr('typename') || $q.find('.colorShallow').first().text().replace(/[()（）]/g, '')

        questions.push({
            id: $q.attr('data') || '',
            type: typeName.trim(),
            text,
            images,
            attachments
        })
    })
    console.log(JSON.stringify(questions, null, 2))
} catch (error) {
    console.error(error.response?.status, error.message)
}