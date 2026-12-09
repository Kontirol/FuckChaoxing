import axios from 'axios'
import qs from 'qs'
import * as cheerio from 'cheerio'
import { commonHeaders } from './headers.js'

const url = "https://mooc1.chaoxing.com/mooc2/work/list"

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
        headers:commonHeaders,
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