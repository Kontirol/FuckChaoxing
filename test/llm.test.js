import test from 'node:test'
import assert from 'node:assert/strict'
import { parseJson } from '../agent/llm.js'

test('解析纯 JSON', () => {
    assert.deepEqual(parseJson('{"answer":"A"}'), { answer: 'A' })
})

test('解析 Markdown 代码块里的 JSON', () => {
    assert.deepEqual(parseJson('```json\n{"answer":"B"}\n```'), { answer: 'B' })
})

test('从说明文字中提取 JSON', () => {
    assert.deepEqual(parseJson('结果如下：{"answers":[1,2]} 请查收'), { answers: [1, 2] })
})

test('非法内容抛出错误', () => {
    assert.throws(() => parseJson('没有 JSON'), /不是合法 JSON/)
})
