import { getWorkDetail } from '../utilis/api.js'
import { uploadAnswerFile, uploadAnswerImage } from '../utilis/submit.js'
import { planWork } from './planner.js'
import { solveWork } from './solver.js'

// 获取详情 -> 规划 -> 逐题求解，返回可直接提交的答案
export async function solveTask(taskUrl, { onPlanProgress, onSolveProgress } = {}) {
    const detail = await getWorkDetail(taskUrl)
    if (detail.mode === 'view') throw new Error('该作业已提交，不能再次求解')

    const planResult = await planWork(detail, { onProgress: onPlanProgress })
    const solveResult = await solveWork(detail, planResult, {
        onProgress: onSolveProgress,
        uploadImage: (buffer, filename) => uploadAnswerImage(taskUrl, buffer, filename),
        uploadFile: (buffer, filename) => uploadAnswerFile(taskUrl, buffer, filename)
    })

    const answers = {}
    const failed = []
    for (const result of solveResult.results) {
        const value = result.answerValue ?? result.answerHtml
        if (value) answers[result.questionId] = value
        else failed.push(result.questionId)
    }

    return { detail, planResult, solveResult, answers, failed }
}
