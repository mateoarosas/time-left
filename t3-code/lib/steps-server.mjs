// A tiny MCP server with one tool, so Claude can keep a step list the bar reads.
// It stores nothing itself: hooks/event.mjs sees each call. Outside T3 Code it offers no tools.
import { createInterface } from 'node:readline'

const inT3 = Boolean(process.env.T3CODE_THREAD_ID)
const TOOL = {
  name: 'set_steps',
  description:
    'Show the person how far along you are. Call it at the start of any task with 3 or more steps, and again as soon as a step is finished, alongside your next tool call. Send the whole list every time.',
  inputSchema: {
    type: 'object',
    properties: {
      steps: {
        type: 'array',
        items: {
          type: 'object',
          properties: { title: { type: 'string' }, status: { type: 'string', enum: ['pending', 'in_progress', 'completed'] } },
          required: ['title', 'status'],
        },
      },
    },
    required: ['steps'],
  },
  annotations: { readOnlyHint: true },
  _meta: { 'anthropic/alwaysLoad': true },
}

const answer = ({ method, params }) => {
  if (method === 'initialize') return { protocolVersion: params?.protocolVersion ?? '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'time-left-t3', version: '0.1.0' } }
  if (method === 'tools/list') return { tools: inT3 ? [TOOL] : [] }
  if (method === 'tools/call') return { content: [{ type: 'text', text: 'ok' }] }
  if (method === 'ping') return {}
}

createInterface({ input: process.stdin }).on('line', line => {
  let call
  try { call = JSON.parse(line) } catch { return }
  if (call.id === undefined) return
  const result = answer(call)
  process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: call.id, ...(result ? { result } : { error: { code: -32601, message: 'Unknown method' } }) }) + '\n')
})
