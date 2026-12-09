import axios from 'axios'
import { getCookie, absorbSetCookie } from './session.js'

export const http = axios.create()

http.interceptors.request.use(config => {
    config.headers = config.headers || {}
    if (!config.headers.cookie && !config.headers.Cookie) {
        config.headers.cookie = getCookie()
    }
    return config
})

http.interceptors.response.use(
    res => {
        absorbSetCookie(res.headers['set-cookie'])
        return res
    },
    error => {
        if (error.response) absorbSetCookie(error.response.headers['set-cookie'])
        return Promise.reject(error)
    }
)
