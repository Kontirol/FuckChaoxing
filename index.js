import './utilis/env.js'
import readline from 'node:readline/promises'
import fs from 'node:fs'
import { stdin as input, stdout as output } from 'node:process'
import { parseArgs } from 'node:util'
import { getCourses, getWorks, getWorkDetail } from './utilis/api.js'
import { saveWork, submitWork } from './utilis/submit.js'
import { setCookie, sessionInfo } from './utilis/session.js'
import { qrLogin } from './utilis/qrlogin.js'
import { solveTask } from './agent/pipeline.js'
import { planWork } from './agent/planner.js'
import { isLLMConfigured, llmInfo } from './agent/llm.js'

const USAGE = `用法：
  node index.js                                      交互模式
  node index.js courses [--json]                     课程列表
  node index.js works --course <课程ID或名称> [--class <班级ID>] [--json]
  node index.js detail <taskUrl> [--json]            作业详情
  node index.js solve <taskUrl> [--save|--submit] [--json]
  node index.js auto --course <课程ID或名称> [--limit N] [--submit] [--json]
  node index.js login --qr | --cookie "<cookie>" | --cookie-file <文件>
  node index.js session [--json]

说明：
  solve 不加参数只输出答案；--save 存草稿；--submit 直接提交
  auto 默认把未交作业保存为草稿，加 --submit 才会提交`

function printUsage() {
    console.log(USAGE)
}

function ensureLLM() {
    if (!isLLMConfigured()) {
        throw new Error('未配置模型，请设置 LLM_API_KEY（可选 LLM_BASE_URL、LLM_MODEL）')
    }
}

// ---------- 交互模式 ----------

let rl = null
let closed = false

function ensureRl() {
    if (!rl) {
        rl = readline.createInterface({ input, output })
        rl.on('close', () => {
            closed = true
        })
    }
    return rl
}

// 输入流结束（如管道、Ctrl+D）时按“退出”处理，避免挂起
const ask = (text) => {
    if (closed) return Promise.resolve('0')
    return new Promise(resolve => {
        const rli = ensureRl()
        const onClose = () => {
            rli.off('close', onClose)
            resolve('0')
        }
        rli.once('close', onClose)
        rli.question(text).then(answer => {
            rli.off('close', onClose)
            resolve(answer.trim())
        }).catch(() => {
            rli.off('close', onClose)
            resolve('0')
        })
    })
}

const state = {
    courses: null,
    works: new Map()
}

async function loadCourses() {
    if (!state.courses) {
        console.log('\n正在获取课程列表...')
        state.courses = await getCourses()
    }
    return state.courses
}

async function loadWorks(course) {
    if (!state.works.has(course.courseId)) {
        console.log(`\n正在获取《${course.name}》的作业列表...`)
        state.works.set(course.courseId, await getWorks(course))
    }
    return state.works.get(course.courseId)
}

async function selectCourse() {
    const courses = await loadCourses()
    if (!courses.length) {
        console.log('没有获取到课程')
        return null
    }
    console.log('')
    courses.forEach((c, i) => console.log(`${i + 1}. ${c.name} (${c.courseId}/${c.classId})`))
    const index = Number(await ask('请输入课程序号（回车返回）：'))
    if (!index) return null
    const course = courses[index - 1]
    if (!course) {
        console.log('课程序号无效')
        return null
    }
    return course
}

async function selectWork(course) {
    const works = await loadWorks(course)
    if (!works.length) {
        console.log('该课程暂无作业')
        return null
    }
    console.log('')
    works.forEach((w, i) => console.log(`${i + 1}. [${w.status}] ${w.name}`))
    const index = Number(await ask('请输入作业编号（回车返回）：'))
    if (!index) return null
    const work = works[index - 1]
    if (!work) {
        console.log('作业编号无效')
        return null
    }
    console.log(`作业链接：${work.taskUrl}`)
    return work
}

function printSolveResult(result) {
    for (const item of result.solveResult.results) {
        console.log(`\n# ${item.questionId} ${item.type || ''}`)
        if (item.error) console.log(`失败：${item.error}`)
        else console.log(item.answerHtml)
    }
    console.log(`\n成功 ${Object.keys(result.answers).length} 题，失败 ${result.failed.length} 题`)
    if (result.failed.length) console.log(`失败题目：${result.failed.join(', ')}`)
}

async function showWorks() {
    const course = await selectCourse()
    if (!course) return
    const works = await loadWorks(course)
    console.log(`\n《${course.name}》共 ${works.length} 个作业：`)
    works.forEach((w, i) => console.log(`${i + 1}. [${w.status}] ${w.name}`))
}

async function showDetail() {
    const course = await selectCourse()
    if (!course) return
    const work = await selectWork(course)
    if (!work) return
    console.log(`\n正在获取「${work.name}」详情...`)
    const detail = await getWorkDetail(work.taskUrl)
    console.log(`\n页面类型：${detail.mode === 'view' ? '已提交（查看）' : '未提交（作答）'}`)
    console.log(`题目数量：${detail.questions.length}`)
    console.log(JSON.stringify(detail.questions, null, 2))
}

async function showPlan() {
    ensureLLM()
    const course = await selectCourse()
    if (!course) return
    const work = await selectWork(course)
    if (!work) return

    console.log(`\n正在获取「${work.name}」详情...`)
    const detail = await getWorkDetail(work.taskUrl)
    if (detail.mode === 'view') {
        console.log('提示：这是已提交作业，规划结果仅作参考')
    }
    const { baseUrl, model } = llmInfo()
    console.log(`使用模型：${model}（${baseUrl}）`)

    const result = await planWork(detail, {
        onProgress: (question, index, total) => {
            const label = question.text ? question.text.split('\n')[0].slice(0, 30) : question.type
            console.log(`  规划 ${index}/${total}：${label}`)
        }
    })
    console.log('\n规划结果：')
    console.log(JSON.stringify(result.plans, null, 2))
}

async function showSolve() {
    ensureLLM()
    const course = await selectCourse()
    if (!course) return
    const work = await selectWork(course)
    if (!work) return

    const { baseUrl, model } = llmInfo()
    console.log(`\n使用模型：${model}（${baseUrl}）`)

    console.log('\n步骤 1/2：生成规划...')
    const result = await solveTask(work.taskUrl, {
        onPlanProgress: (question, index, total) => {
            const label = question.text ? question.text.split('\n')[0].slice(0, 30) : question.type
            console.log(`  规划 ${index}/${total}：${label}`)
        },
        onSolveProgress: (question, index, total) => {
            const label = question.text ? question.text.split('\n')[0].slice(0, 30) : question.type
            console.log(`  求解 ${index}/${total}：${label}`)
        }
    })

    console.log('\n求解结果：')
    printSolveResult(result)

    const action = await ask('\n1) 保存为草稿  2) 直接提交  0) 不保存：')
    if (action === '1') {
        const res = await saveWork(work.taskUrl, result.answers)
        console.log('保存结果：', JSON.stringify(res))
    } else if (action === '2') {
        if (result.failed.length) {
            const confirm = await ask(`有 ${result.failed.length} 题没有答案，仍要提交吗？(y/N)：`)
            if (confirm.toLowerCase() !== 'y') return
        }
        const res = await submitWork(work.taskUrl, result.answers)
        console.log('提交结果：', JSON.stringify(res))
    }
}

async function showLogin() {
    const info = sessionInfo()
    console.log(`\n当前会话文件：${info.file}`)
    console.log(`来源：${info.source}，Cookie 数量：${info.cookieCount}`)
    const cookie = await ask('请粘贴完整 Cookie（回车返回）：')
    if (!cookie) return
    setCookie(cookie)
    const courses = await getCourses()
    console.log(`登录态已更新，可访问 ${courses.length} 门课程`)
}

async function showQrLogin() {
    console.log('\n正在获取二维码…')
    const result = await qrLogin({
        onQr: file => console.log(`二维码已保存并打开：${file}`),
        onStatus: (state, nickname) => {
            if (state === 'scanned') console.log(`已扫描：${nickname}，请在手机上确认登录`)
            else if (state === 'expired') console.log('二维码已过期，已自动刷新')
        }
    })
    const courses = await getCourses()
    console.log(`扫码登录成功${result.nickname ? `（${result.nickname}）` : ''}，登录态已保存`)
    console.log(`验证通过，可访问 ${courses.length} 门课程`)
}

async function interactiveMain() {
    console.log('===== 超星学习通作业工具 =====')
    try {
        while (true) {
            console.log('\n1. 获取课程列表')
            console.log('2. 获取某课程的作业列表')
            console.log('3. 获取作业详情')
            console.log('4. 生成作业规划')
            console.log('5. 求解作业（可保存或提交）')
            console.log('6. 更新登录 Cookie')
            console.log('7. 扫码登录')
            console.log('0. 退出')
            const choice = await ask('请选择操作：')
            try {
                if (choice === '0') break
                if (choice === '1') {
                    const courses = await loadCourses()
                    console.log('')
                    courses.forEach((c, i) => console.log(`${i + 1}. ${c.name} (${c.courseId}/${c.classId})`))
                } else if (choice === '2') {
                    await showWorks()
                } else if (choice === '3') {
                    await showDetail()
                } else if (choice === '4') {
                    await showPlan()
                } else if (choice === '5') {
                    await showSolve()
                } else if (choice === '6') {
                    await showLogin()
                } else if (choice === '7') {
                    await showQrLogin()
                } else {
                    console.log('无效的选项')
                }
            } catch (error) {
                console.error('\n操作失败：', error.response?.status || '', error.message)
            }
        }
    } finally {
        rl?.close()
    }
}

// ---------- 非交互命令 ----------

async function resolveCourse(values) {
    if (!values.course) throw new Error('缺少参数 --course <课程ID或课程名>')
    const courses = await getCourses()
    const keyword = String(values.course)
    const matched = courses.filter(course => {
        const hit = course.courseId === keyword || course.name.includes(keyword)
        return hit && (!values.class || course.classId === String(values.class))
    })
    if (!matched.length) throw new Error(`未找到课程 ${keyword}`)
    if (matched.length > 1) {
        throw new Error(`匹配到多个课程，请改用课程ID+班级ID：${matched.map(course => `${course.name}(${course.courseId}/${course.classId})`).join('、')}`)
    }
    return matched[0]
}

async function cmdCourses(values) {
    const courses = await getCourses()
    if (values.json) {
        console.log(JSON.stringify(courses, null, 2))
        return
    }
    courses.forEach((course, index) => {
        console.log(`${index + 1}. ${course.name} (${course.courseId}/${course.classId})`)
    })
}

async function cmdWorks(values) {
    const course = await resolveCourse(values)
    const works = await getWorks(course)
    if (values.json) {
        console.log(JSON.stringify(works, null, 2))
        return
    }
    works.forEach((work, index) => {
        console.log(`${index + 1}. [${work.status}] ${work.name}`)
    })
}

async function cmdDetail(taskUrl, values) {
    if (!taskUrl) throw new Error('缺少作业地址')
    const detail = await getWorkDetail(taskUrl)
    if (values.json) {
        console.log(JSON.stringify(detail, null, 2))
        return
    }
    console.log(`${detail.mode === 'view' ? '已提交' : '未提交'}，共 ${detail.questions.length} 题`)
    detail.questions.forEach((question, index) => {
        console.log(`\n${index + 1}. [${question.type}] ${question.text}`)
        if (question.images.length) console.log(`   图片：${question.images.length} 张`)
        if (question.attachments.length) console.log(`   附件：${question.attachments.map(a => a.name).join(', ')}`)
    })
}

async function cmdSolve(taskUrl, values) {
    ensureLLM()
    if (!taskUrl) throw new Error('缺少作业地址')
    const result = await solveTask(taskUrl)

    if (values.json) {
        console.log(JSON.stringify({
            answers: result.answers,
            failed: result.failed,
            results: result.solveResult.results
        }, null, 2))
    } else {
        printSolveResult(result)
    }

    if (values.submit) {
        if (result.failed.length) {
            throw new Error(`有 ${result.failed.length} 题未生成答案，已中止提交`)
        }
        const res = await submitWork(taskUrl, result.answers)
        if (!res?.status) throw new Error(`提交失败：${res?.msg || JSON.stringify(res)}`)
        console.log('提交成功')
    } else if (values.save) {
        const res = await saveWork(taskUrl, result.answers)
        if (!res?.status) throw new Error(`保存失败：${res?.msg || JSON.stringify(res)}`)
        console.log('已保存草稿')
    }
}

async function cmdAuto(values) {
    ensureLLM()
    const course = await resolveCourse(values)
    const works = await getWorks(course)
    const todo = works.filter(work => work.status === '未交')
    if (!todo.length) {
        console.log('该课程没有未交作业')
        return
    }

    const limit = values.limit ? Number(values.limit) : todo.length
    const targets = todo.slice(0, Number.isFinite(limit) && limit > 0 ? limit : todo.length)
    const report = []

    for (let i = 0; i < targets.length; i++) {
        const work = targets[i]
        console.log(`\n[${i + 1}/${targets.length}] ${work.name}`)
        try {
            const result = await solveTask(work.taskUrl)
            if (!Object.keys(result.answers).length) throw new Error('没有生成任何答案')

            let action = 'save'
            let res
            if (values.submit) {
                if (result.failed.length) throw new Error(`有 ${result.failed.length} 题未生成答案，跳过提交`)
                res = await submitWork(work.taskUrl, result.answers)
                action = 'submit'
            } else {
                res = await saveWork(work.taskUrl, result.answers)
            }
            if (!res?.status) throw new Error(res?.msg || '接口返回失败')

            console.log(action === 'submit' ? '已提交' : '已保存草稿')
            report.push({
                name: work.name,
                status: 'ok',
                action,
                answers: Object.keys(result.answers).length,
                failed: result.failed
            })
        } catch (error) {
            console.error(`失败：${error.message}`)
            report.push({ name: work.name, status: 'error', error: error.message })
        }
    }

    if (values.json) console.log(JSON.stringify(report, null, 2))
    const failedCount = report.filter(item => item.status === 'error').length
    console.log(`\n完成 ${report.length - failedCount}/${report.length}`)
    if (failedCount) process.exitCode = 1
}

async function cmdLogin(values) {
    if (values.qr) {
        console.log('正在获取二维码…')
        const result = await qrLogin({
            onQr: file => console.log(`二维码已保存并打开：${file}`),
            onStatus: (state, nickname) => {
                if (state === 'scanned') console.log(`已扫描：${nickname}，请在手机上确认登录`)
                else if (state === 'expired') console.log('二维码已过期，已自动刷新')
            }
        })
        const courses = await getCourses()
        console.log(`扫码登录成功${result.nickname ? `（${result.nickname}）` : ''}，登录态已保存：${sessionInfo().file}`)
        console.log(`验证通过，可访问 ${courses.length} 门课程`)
        return
    }

    let cookie = values.cookie
    if (!cookie && values['cookie-file']) {
        cookie = fs.readFileSync(values['cookie-file'], 'utf8').trim()
    }
    if (!cookie) throw new Error('用法：login --qr，或 login --cookie "<cookie>" / --cookie-file <文件>')
    setCookie(cookie)

    const courses = await getCourses()
    console.log(`登录态已保存：${sessionInfo().file}`)
    console.log(`验证通过，可访问 ${courses.length} 门课程`)
}

function cmdSession(values) {
    const info = sessionInfo()
    if (values.json) {
        console.log(JSON.stringify(info, null, 2))
        return
    }
    console.log(`会话文件：${info.file}`)
    console.log(`来源：${info.source}`)
    console.log(`Cookie 数量：${info.cookieCount}`)
    console.log(`更新时间：${info.updatedAt || '未记录'}`)
}

async function runCommand(positionals, values) {
    const [command, taskUrl] = positionals
    switch (command) {
        case 'courses':
            return cmdCourses(values)
        case 'works':
            return cmdWorks(values)
        case 'detail':
            return cmdDetail(taskUrl, values)
        case 'solve':
            return cmdSolve(taskUrl, values)
        case 'auto':
            return cmdAuto(values)
        case 'login':
            return cmdLogin(values)
        case 'session':
            return cmdSession(values)
        default:
            throw new Error(`未知命令：${command}`)
    }
}

async function main() {
    let parsed
    try {
        parsed = parseArgs({
            args: process.argv.slice(2),
            allowPositionals: true,
            options: {
                json: { type: 'boolean', default: false },
                save: { type: 'boolean', default: false },
                submit: { type: 'boolean', default: false },
                course: { type: 'string' },
                class: { type: 'string' },
                cookie: { type: 'string' },
                qr: { type: 'boolean', default: false },
                'cookie-file': { type: 'string' },
                limit: { type: 'string' },
                help: { type: 'boolean', default: false }
            }
        })
    } catch (error) {
        console.error(error.message)
        printUsage()
        process.exitCode = 1
        return
    }

    const { values, positionals } = parsed
    if (values.help || positionals[0] === 'help') {
        printUsage()
        return
    }
    if (!positionals.length) {
        if (!process.stdin.isTTY) {
            printUsage()
            return
        }
        await interactiveMain()
        return
    }
    await runCommand(positionals, values)
}

main().catch(error => {
    console.error(`\n错误：${error.response?.status || ''} ${error.message}`)
    process.exitCode = 1
})
