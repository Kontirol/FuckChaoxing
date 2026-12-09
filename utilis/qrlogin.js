import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { execFile } from 'node:child_process'
import axios from 'axios'
import * as cheerio from 'cheerio'
import { setCookie } from './session.js'

const LOGIN_URL = 'https://passport2.chaoxing.com/login?fid=&newversion=true&refer=https%3A%2F%2Fi.chaoxing.com'
const STATUS_URL = 'https://passport2.chaoxing.com/getauthstatus/v2'
const BASE = 'https://passport2.chaoxing.com'

const HEADERS = {
    'accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
    'accept-language': 'zh-CN,zh;q=0.9',
    'cache-control': 'no-cache',
    'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Safari/537.36'
}

function createJar() {
    const jar = new Map()
    return {
        header: () => [...jar].map(([key, value]) => `${key}=${value}`).join('; '),
        serialize: () => [...jar].map(([key, value]) => `${key}=${value}`).join('; '),
        absorb: (setCookieHeaders = []) => setCookieHeaders.forEach(item => {
            const pair = item.split(';')[0]
            const index = pair.indexOf('=')
            if (index > 0) jar.set(pair.slice(0, index).trim(), pair.slice(index + 1).trim())
        })
    }
}

const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms))

function openFile(file) {
    if (process.platform === 'win32') {
        execFile('cmd', ['/c', 'start', '', file], { windowsHide: true }, () => {})
    } else {
        execFile(process.platform === 'darwin' ? 'open' : 'xdg-open', [file], () => {})
    }
}

// 拉取登录页，拿到 uuid/enc 和二维码图片
async function fetchQr(client, jar) {
    const page = await client.get(LOGIN_URL, {
        headers: { ...HEADERS, cookie: jar.header() },
        responseType: 'text',
        validateStatus: () => true
    })
    jar.absorb(page.headers['set-cookie'])

    const $ = cheerio.load(page.data)
    const uuid = $('#uuid').val()
    const enc = $('#enc').val()
    const src = $('#quickCode').attr('src')
    if (!uuid || !enc || !src) throw new Error('未获取到扫码参数，登录页结构可能已变化')

    const qr = await client.get(new URL(src, BASE).href, {
        headers: { ...HEADERS, cookie: jar.header(), referer: LOGIN_URL },
        responseType: 'arraybuffer',
        validateStatus: () => true
    })
    jar.absorb(qr.headers['set-cookie'])
    return { uuid, enc, image: Buffer.from(qr.data) }
}

/**
 * 扫码登录：获取二维码 → 轮询扫码状态 → 成功后写入本地会话
 * @param {object} options
 * @param {(file: string) => void} [options.onQr] 二维码保存后的回调
 * @param {(state: 'waiting'|'scanned'|'expired', nickname?: string) => void} [options.onStatus] 状态变化回调
 */
export async function qrLogin({ onQr, onStatus, pollMs = 2000, timeoutMs = 180000, open = true } = {}) {
    const client = axios.create({ timeout: 20000 })
    const jar = createJar()
    const qrFile = path.join(os.tmpdir(), 'chaoxing-qr.png')

    let qr = await fetchQr(client, jar)
    const showQr = async () => {
        await fs.writeFile(qrFile, qr.image)
        if (open) openFile(qrFile)
        onQr?.(qrFile)
    }
    await showQr()

    let lastState = ''
    const notify = (state, nickname = '') => {
        const key = `${state}:${nickname}`
        if (key === lastState) return
        lastState = key
        onStatus?.(state, nickname)
    }

    let started = Date.now()
    while (Date.now() - started < timeoutMs) {
        await sleep(pollMs)
        const res = await client.post(STATUS_URL, new URLSearchParams({
            enc: qr.enc,
            uuid: qr.uuid,
            doubleFactorLogin: '0',
            forbidotherlogin: '0'
        }).toString(), {
            headers: {
                ...HEADERS,
                accept: 'application/json, text/javascript, */*; q=0.01',
                'content-type': 'application/x-www-form-urlencoded; charset=UTF-8',
                'x-requested-with': 'XMLHttpRequest',
                origin: BASE,
                referer: LOGIN_URL,
                cookie: jar.header()
            },
            responseType: 'text',
            validateStatus: () => true
        })
        jar.absorb(res.headers['set-cookie'])

        const body = String(res.data)
        if (/二维码已失效|ewmDisable/.test(body)) {
            qr = await fetchQr(client, jar)
            await showQr()
            notify('expired')
            started = Date.now()
            continue
        }

        let data
        try {
            data = JSON.parse(body)
        } catch (e) {
            continue
        }

        if (data.status === true) {
            setCookie(jar.serialize())
            return {
                cookie: jar.serialize(),
                nickname: String(data.nickname || ''),
                uid: String(data.uid || '')
            }
        }
        if (data.type === '4' || data.mes === '已扫描') notify('scanned', String(data.nickname || ''))
        else notify('waiting')
    }

    throw new Error('扫码登录超时，请重试')
}
