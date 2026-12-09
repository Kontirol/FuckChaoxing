const getConfig = () => ({
    baseUrl: (process.env.LLM_BASE_URL || 'https://api.openai.com/v1').replace(/\/+$/, ''),
    apiKey: process.env.LLM_API_KEY || process.env.OPENAI_API_KEY || '',
    model: process.env.LLM_MODEL || 'gpt-4o-mini'
})

export function isLLMConfigured() {
    return Boolean(getConfig().apiKey)
}

export function llmInfo() {
    const { baseUrl, model } = getConfig()
    return { baseUrl, model }
}

import { http } from '../utilis/http.js'
import { commonHeaders } from '../utilis/headers.js'

const imageCache = new Map()

async function imagePart(url) {
    // 默认直接给外链，DeepSeek 服务端可以拉取；LLM_IMAGE_INLINE=1 时改为 base64
    if (process.env.LLM_IMAGE_INLINE !== '1') {
        return { type: 'image_url', image_url: { url, detail: 'high' } }
    }
    if (imageCache.has(url)) return imageCache.get(url)

    try {
        const res = await http.get(url, {
            headers: commonHeaders,
            responseType: 'arraybuffer',
            timeout: 30000,
            maxContentLength: 32 * 1024 * 1024
        })
        const contentType = (res.headers['content-type'] || 'image/jpeg').split(';')[0]
        const dataUrl = `data:${contentType};base64,${Buffer.from(res.data).toString('base64')}`
        const part = { type: 'image_url', image_url: { url: dataUrl, detail: 'high' } }
        imageCache.set(url, part)
        return part
    } catch (e) {
        return { type: 'image_url', image_url: { url, detail: 'high' } }
    }
}

// 构造用户消息：文本 + 题目图片（LLM_VISION=0 可关闭图片输入）
export async function userContent(text, images = []) {
    const content = [{ type: 'text', text }]
    if (process.env.LLM_VISION !== '0') {
        for (const url of images) {
            if (!url) continue
            content.push(await imagePart(url))
        }
    }
    return content
}

// 从模型输出里解析 JSON（兼容 ```json 代码块和前后说明文字）
export function parseJson(content) {
    const cleaned = String(content).trim().replace(/^```(?:json)?/i, '').replace(/```$/, '').trim()
    try {
        return JSON.parse(cleaned)
    } catch (e) {
        const match = cleaned.match(/\{[\s\S]*\}/)
        if (match) return JSON.parse(match[0])
        throw new Error(`模型返回的不是合法 JSON：${cleaned.slice(0, 200)}`)
    }
}

// OpenAI 兼容的 chat completions
export async function chat(messages, { temperature = 0.2 } = {}) {
    const { baseUrl, apiKey, model } = getConfig()
    if (!apiKey) {
        throw new Error('未配置模型：请设置环境变量 LLM_API_KEY（可选 LLM_BASE_URL、LLM_MODEL）')
    }

    const res = await fetch(`${baseUrl}/chat/completions`, {
        method: 'POST',
        headers: {
            'content-type': 'application/json',
            authorization: `Bearer ${apiKey}`
        },
        body: JSON.stringify({ model, messages, temperature })
    })

    if (!res.ok) {
        const body = await res.text()
        throw new Error(`模型请求失败 (${res.status})：${body.slice(0, 300)}`)
    }

    const data = await res.json()
    return data.choices?.[0]?.message?.content || ''
}
