import readline from 'node:readline/promises'
import { stdin as input, stdout as output } from 'node:process'
import { getCourses, getWorks, getWorkDetail } from './utilis/api.js'

const rl = readline.createInterface({ input, output })
let closed = false
rl.on('close', () => {
    closed = true
})

// 输入流结束（如管道、Ctrl+D）时按“退出”处理，避免挂起
const ask = (text) => {
    if (closed) return Promise.resolve('0')
    return new Promise(resolve => {
        const onClose = () => {
            rl.off('close', onClose)
            resolve('0')
        }
        rl.once('close', onClose)
        rl.question(text).then(answer => {
            rl.off('close', onClose)
            resolve(answer.trim())
        }).catch(() => {
            rl.off('close', onClose)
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
    courses.forEach((c, i) => console.log(`${i + 1}. ${c.name}`))
    const index = Number(await ask('请输入课程编号（回车返回）：'))
    if (!index) return null
    const course = courses[index - 1]
    if (!course) {
        console.log('课程编号无效')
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
    return work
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

async function main() {
    console.log('===== 超星学习通作业工具 =====')
    while (true) {
        console.log('\n1. 获取课程列表')
        console.log('2. 获取某课程的作业列表')
        console.log('3. 获取作业详情')
        console.log('0. 退出')
        const choice = await ask('请选择操作：')
        try {
            if (choice === '0') break
            if (choice === '1') {
                const courses = await loadCourses()
                console.log('')
                courses.forEach((c, i) => console.log(`${i + 1}. ${c.name}`))
            } else if (choice === '2') {
                await showWorks()
            } else if (choice === '3') {
                await showDetail()
            } else {
                console.log('无效的选项')
            }
        } catch (error) {
            console.error('\n操作失败：', error.response?.status || '', error.message)
        }
    }
    rl.close()
}

main()
