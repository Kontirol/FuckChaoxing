// utilis/headers.js

// 不要在这里写死 Cookie。
// 登录态统一放在项目根目录的 .session.json（已被 .gitignore 忽略），
// 通过 `node index.js login --cookie "..."` 写入。
export const cookie = ''

// ====== 通用 headers，引用上面的 cookie ======
export const commonHeaders = {
  'accept': 'text/html, */*; q=0.01',
  'accept-encoding': 'gzip, deflate, br, zstd',
  'accept-language': 'zh-CN,zh;q=0.9',
  'cache-control': 'no-cache',
  'content-type': 'application/x-www-form-urlencoded; charset=UTF-8',
  'cookie': cookie,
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
