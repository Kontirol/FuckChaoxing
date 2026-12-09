import axios from 'axios'
import qs from 'qs'
import * as cheerio from 'cheerio'
import { commonHeaders } from './headers.js'

const url = 'https://mooc2-ans.chaoxing.com/mooc2-ans/visit/courselistdata'
// 表单参数，按你抓包里实际的 form data 填

const form = {
    'courseType':1,
    'courseFolderId':0,
    'pageHeader':-1,
    'single':0,
    'superstarClass':0,
    'isFirefly':0,
    'courseLevelLabelId':0,
}

try {
  const res = await axios.post(url, qs.stringify(form), {
    headers:commonHeaders,
    responseType: 'text'
  })
  let data = res.data
  console.log(data);
  
  const $ = cheerio.load(data)
  let courses = []
  $('#stuNormalCourseListDiv .course').each((_,el)=>{
    const $el = $(el)
    const courseId = $el.find('.courseId').val()
    const clazzId = $el.find('.clazzId').val()
    const name = $el.find('.course-name').text().trim()
    courses.push({ courseId, clazzId, name })
  })
  console.log(courses)
} catch (err) {
  console.error(err.response?.status, err.message)
}