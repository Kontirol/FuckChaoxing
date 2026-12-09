import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { cookie as legacyCookie, commonHeaders } from './headers.js'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const SESSION_FILE = process.env.SESSION_FILE || path.join(ROOT, '.session.json')

// 只合并登录相关 cookie，避免不同域的非鉴权 cookie 互相覆盖
const AUTH_COOKIE_NAMES = new Set([
    'fid', 'xxtenc', 'tl', 'source', '_uid', '_d', 'UID', 'vc3', 'uf',
    'cx_p_token', 'p_auth_token', 'DSSTASH_LOG', 'spaceFidEnc', 'spaceFid',
    'spaceRoleId', 'siteRole', 'roleEnc', 'space_version', 'jrose',
    'schoolId', 'examinationRole'
])

const jar = new Map()
let updatedAt = null
let source = 'legacy'

function parseCookie(cookieStr) {
    jar.clear()
    String(cookieStr || '').split(';').forEach(part => {
        const index = part.indexOf('=')
        if (index > 0) jar.set(part.slice(0, index).trim(), part.slice(index + 1).trim())
    })
}

function serialize() {
    return [...jar].map(([key, value]) => `${key}=${value}`).join('; ')
}

function persist() {
    try {
        fs.writeFileSync(SESSION_FILE, JSON.stringify({
            cookie: serialize(),
            updatedAt
        }, null, 2), { mode: 0o600 })
    } catch (e) {
        console.warn(`保存登录态失败：${e.message}`)
    }
}

function load() {
    const envCookie = process.env.CHAOXING_COOKIE
    if (envCookie) {
        parseCookie(envCookie)
        return 'env'
    }

    try {
        const data = JSON.parse(fs.readFileSync(SESSION_FILE, 'utf8'))
        if (data.cookie) {
            parseCookie(data.cookie)
            updatedAt = data.updatedAt || null
            return 'file'
        }
    } catch (e) {
        // 没有会话文件时使用旧版 headers.js 里的 cookie
    }

    parseCookie(legacyCookie)
    return 'legacy'
}

source = load()
commonHeaders.cookie = serialize()

export function getCookie() {
    return serialize()
}

export function setCookie(cookieStr) {
    if (!String(cookieStr || '').trim()) throw new Error('Cookie 不能为空')
    parseCookie(cookieStr)
    source = 'file'
    updatedAt = new Date().toISOString()
    commonHeaders.cookie = serialize()
    persist()
}

// 吸收响应里的 Set-Cookie，保持登录态新鲜
export function absorbSetCookie(setCookieHeaders = []) {
    let changed = false
    for (const item of setCookieHeaders) {
        const pair = item.split(';')[0]
        const index = pair.indexOf('=')
        if (index <= 0) continue
        const name = pair.slice(0, index).trim()
        const value = pair.slice(index + 1).trim()
        if (!AUTH_COOKIE_NAMES.has(name)) continue
        if (!value) jar.delete(name)
        else jar.set(name, value)
        changed = true
    }
    if (changed) {
        updatedAt = new Date().toISOString()
        commonHeaders.cookie = serialize()
        persist()
    }
}

export function clearSession() {
    jar.clear()
    source = 'legacy'
    updatedAt = null
    commonHeaders.cookie = ''
}

export function sessionInfo() {
    return {
        file: SESSION_FILE,
        source,
        cookieCount: jar.size,
        updatedAt,
        hasCookie: jar.size > 0
    }
}
