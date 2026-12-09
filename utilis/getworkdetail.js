import axios from 'axios'
import qs from 'qs'
import * as cheerio from 'cheerio'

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

const headers = {
    'accept': 'text/html, */*; q=0.01',
    'accept-encoding': 'gzip, deflate, br, zstd',
    'accept-language': 'zh-CN,zh;q=0.9',
    'cache-control': 'no-cache',
    'content-type': 'application/x-www-form-urlencoded; charset=UTF-8',
    'cookie': '',
    'origin': 'https://mooc2-ans.chaoxing.com',
    'pragma': 'no-cache',
    'referer': 'https://mooc2-ans.chaoxing.com/visit/interaction?s=9ad48a153fe799dc5674236f75cc064c',
    'sec-ch-ua': '"Chromium";v="158", "Not.A/Brand";v="24", "Google Chrome";v="158"',
    'sec-ch-ua-mobile': '?0',
    'sec-ch-ua-platform': '"Windows"',
    'sec-fetch-dest': 'empty',
    'sec-fetch-mode': 'cors',
    'sec-fetch-site': 'same-origin',
    'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Safari/537.36',
    'x-requested-with': 'XMLHttpRequest'
}


try {
    const res = await axios.get(url, {
        headers,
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