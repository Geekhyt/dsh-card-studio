#!/usr/bin/env node
import { createServer } from 'node:http'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const PORT = Number(process.env.MOCK_LLM_PORT ?? 18996)

const PLAIN_CHAT_REPLY =
  '给 Agent 写工具说明，比给人写更难。人读文档时会自己补全语境，Agent 不会。一条好的工具说明要回答三件事：什么时候该用，什么时候不该用，用错了会怎样。把边界写清楚，比把功能写漂亮重要得多。'

function writeSse(res, obj) {
  res.write(`data: ${JSON.stringify(obj)}\n\n`)
}

function streamTextReply(res, model, text) {
  const id = `chatcmpl-${Date.now()}`
  writeSse(res, {
    id,
    object: 'chat.completion.chunk',
    created: Math.floor(Date.now() / 1000),
    model,
    choices: [{ index: 0, delta: { role: 'assistant', content: text }, finish_reason: null }],
  })
  writeSse(res, {
    id,
    object: 'chat.completion.chunk',
    created: Math.floor(Date.now() / 1000),
    model,
    choices: [{ index: 0, delta: {}, finish_reason: 'stop' }],
    usage: { prompt_tokens: 60, completion_tokens: 40, total_tokens: 100 },
  })
  res.write('data: [DONE]\n\n')
  res.end()
}

export function startMockLlmServer(port = PORT) {
  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', `http://${req.headers.host ?? '127.0.0.1'}`)

    if (req.method === 'GET' && url.pathname.endsWith('/models')) {
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ object: 'list', data: [{ id: 'mock-card-1', object: 'model' }] }))
      return
    }

    if (req.method === 'POST' && url.pathname.endsWith('/chat/completions')) {
      let body = ''
      for await (const chunk of req) body += chunk
      const payload = JSON.parse(body || '{}')
      const model = payload.model ?? 'mock-card-1'

      if (payload.stream === false) {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(
          JSON.stringify({
            id: `chatcmpl-${Date.now()}`,
            object: 'chat.completion',
            created: Math.floor(Date.now() / 1000),
            model,
            choices: [
              {
                index: 0,
                message: { role: 'assistant', content: '方寸卡片实测对话' },
                finish_reason: 'stop',
              },
            ],
            usage: { prompt_tokens: 20, completion_tokens: 8, total_tokens: 28 },
          }),
        )
        return
      }

      res.writeHead(200, {
        'content-type': 'text/event-stream; charset=utf-8',
        'cache-control': 'no-cache',
        connection: 'keep-alive',
      })
      streamTextReply(res, model, PLAIN_CHAT_REPLY)
      return
    }

    res.writeHead(404, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ error: 'not found' }))
  })

  return new Promise((resolvePromise, rejectPromise) => {
    server.once('error', rejectPromise)
    server.listen(port, '127.0.0.1', () => resolvePromise(server))
  })
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const srv = await startMockLlmServer(PORT)
  console.log(`[mock-llm] listening on http://127.0.0.1:${PORT}/v1`)
  process.on('SIGINT', () => srv.close(() => process.exit(0)))
}
