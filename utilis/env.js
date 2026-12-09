// 优先加载项目根目录的 .env（需在其他模块之前 import）
try {
    process.loadEnvFile?.('.env')
} catch (e) {
    // 没有 .env 时忽略
}
