import axios from 'axios'
import qs from 'qs'
import * as cheerio from 'cheerio'

const url = "https://mooc1.chaoxing.com/mooc2/work/list"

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

const params = {
    'courseId':'268315263',
    'classId':'157738365',
    'cpi':'429766431',
    'ut':'s',
    't':'1796741984032',
    'stuenc':'cb3a08437bf9fc9fd11218a5bd34d6b7',
    'enc':'4051fc85e4d9b712265d81f56e762af4'
}

try {
    const res = await axios.get(url,{
        headers,
        params,
        responseType: 'text'
    })
    const $ = cheerio.load(res.data)
    let works = []
    $(".bottomList ul li").each((_,el)=>{
        const $el = $(el);
        const dataUrl = $el.attr("data");

        const workname = $el.find('.right-content .overHidden2').text().trim()
        const status = $el.find('.right-content .status').text().trim()
        // ID
        const params = new URLSearchParams(dataUrl.split('?')[1]);
        const courseId = params.get("courseId");
        const classId = params.get("classId");
        const workId = params.get("workId");
        const answerId = params.get("answerId");
        works.push({ workname, status, courseId,classId,workId,answerId })
    })
    const todoList = works.filter(item => item.status === '未交')
    console.log(todoList);
    
} catch (error) {
    console.log(error);
    
}