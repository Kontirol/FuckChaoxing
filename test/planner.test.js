import test from 'node:test'
import assert from 'node:assert/strict'
import { isBlankType, isChoiceType, isProgramType } from '../agent/planner.js'

test('识别选择题和判断题', () => {
    for (const type of ['单选题', '多选题', '判断题']) {
        assert.equal(isChoiceType(type), true)
    }
    assert.equal(isChoiceType('简答题'), false)
    assert.equal(isChoiceType(''), false)
})

test('填空题同时支持题型名和解析出的空', () => {
    assert.equal(isBlankType({ type: '填空题' }), true)
    assert.equal(isBlankType({ type: '简答题', blanks: [{ name: 'answerEditor1' }] }), true)
    assert.equal(isBlankType({ type: '简答题', blanks: [] }), false)
    assert.equal(isBlankType({}), false)
})

test('识别程序题', () => {
    assert.equal(isProgramType('程序题'), true)
    assert.equal(isProgramType('编程题'), false)
})
