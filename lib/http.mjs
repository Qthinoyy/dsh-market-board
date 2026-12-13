/**
 * HTTP 子进程助手：用 `node --use-system-ca` 拉一次请求，结果以 JSON 打到 stdout。
 *
 * 某些机器（企业代理 / 中间证书）上 Node 自带 CA 链校验失败
 * （UNABLE_TO_VERIFY_LEAF_SIGNATURE），而 `--use-system-ca` 使用操作系统证书库就能过。
 *
 * 用法：node --use-system-ca http.mjs '{"url":"…","method":"GET","headers":{…}}'
 */
const [, , arg] = process.argv

async function main() {
  const req = JSON.parse(arg || '{}')
  if (!req.url) {
    process.stdout.write(JSON.stringify({ error: 'missing url' }))
    return
  }
  try {
    const res = await fetch(req.url, { method: req.method || 'GET', headers: req.headers || {} })
    const text = await res.text()
    process.stdout.write(JSON.stringify({ status: res.status, body: text }))
  } catch (error) {
    process.stdout.write(JSON.stringify({ error: String((error && (error.message || error.code)) || error) }))
  }
}

main()
