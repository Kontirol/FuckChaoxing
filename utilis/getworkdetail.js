import axios from 'axios'
import qs from 'qs'
import * as cheerio from 'cheerio'
import { commonHeaders } from './headers.js'

const url = "https://mooc1.chaoxing.com/mooc-ans/mooc2/work/dowork"

const params = {
    'courseId': '268315263',
    'classId': '157738365',
    'cpi': '429766431',
    'workId': '59189879',
    'answerId': '55853004',
    'standardEnc': '47059219b762f5cf60ac3eb482bdd492',
    'enc': '897eaa5c7816207a21a2e73e5ccf98d8'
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
        const $pList = $q.find('.mark_name p')

        const question = $pList.eq(0).text()
        const imgList = $pList.eq(1).find('img').map((_, img) => $(img).attr('src')).get().filter(Boolean)
        questions.push({
            text: question,
            images: imgList
        })
    })
    console.log(questions)
} catch (error) {

}