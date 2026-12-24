import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import {
  ENGINE_SETTINGS_PATH,
  invalidateEngineConfigCache,
} from '../../src/server/config.js';
import { createApp } from '../../src/server/index.js';
import {
  callTextLlm,
  callTextLlmJson,
  extractJsonFromText,
  normalizeTextLlmProtocol,
  normalizeTextLlmUrl,
  probeTextLlmEndpoint,
  streamTextLlm,
} from '../../src/server/llm/text-llm.js';

interface RecordedRequest {
  path: string;
  headers: http.IncomingHttpHeaders;
  body: Record<string, unknown>;
}

async function readBody(req: http.IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return Buffer.concat(chunks).toString('utf8');
}

async function main() {
  console.log('🧪 [verify-text-llm] 启动三协议文本 LLM 与无副作用探测离线回归...');

  // 1. 协议名与 URL 归一化断言
  assert.equal(normalizeTextLlmProtocol('anthropic'), 'anthropic_messages');
  assert.equal(normalizeTextLlmProtocol('anthropic_messages'), 'anthropic_messages');
  assert.equal(normalizeTextLlmProtocol('openai'), 'openai_chat');
  assert.equal(normalizeTextLlmProtocol('openai_chat'), 'openai_chat');
  assert.equal(normalizeTextLlmProtocol('openai_responses'), 'openai_responses');

  assert.equal(
    normalizeTextLlmUrl('https://api.example.com', 'anthropic_messages'),
    'https://api.example.com/v1/messages',
  );
  assert.equal(
    normalizeTextLlmUrl('https://api.example.com/v1', 'anthropic_messages'),
    'https://api.example.com/v1/messages',
  );
  assert.equal(
    normalizeTextLlmUrl('https://api.example.com/v1/messages', 'anthropic_messages'),
    'https://api.example.com/v1/messages',
  );
  assert.equal(
    normalizeTextLlmUrl('https://api.example.com/v1', 'openai_chat'),
    'https://api.example.com/v1/chat/completions',
  );
  assert.equal(
    normalizeTextLlmUrl('https://api.example.com/v1', 'openai_responses'),
    'https://api.example.com/v1/responses',
  );

  // JSON 提取断言
  assert.deepEqual(extractJsonFromText<{ ok: boolean }>('```json\n{"ok":true}\n```'), { ok: true });
  assert.deepEqual(extractJsonFromText<{ nested: { n: number } }>('前缀噪声 {"nested": {"n": 2}} 后缀'), {
    nested: { n: 2 },
  });

  // 2. 启动本机 Mock HTTP Server
  const recorded: RecordedRequest[] = [];
  let forceMode:
    | 'normal'
    | 'json'
    | 'fail_400'
    | 'responses_failed'
    | 'slow_hang'
    | 'responses_multipart'
    | 'responses_multipart_json'
    | 'chat_stream_refusal_after_text'
    | 'responses_stream_refusal_after_text'
    | 'truncated_json' = 'normal';
  let requestCount = 0;

  const server = http.createServer(async (req, res) => {
    requestCount += 1;
    const raw = await readBody(req);
    const body = raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
    const reqPath = req.url || '/';
    recorded.push({ path: reqPath, headers: req.headers, body });

    if (forceMode === 'fail_400') {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: { message: 'mock bad request 400' } }));
      return;
    }

    if (forceMode === 'slow_hang') {
      setTimeout(() => {
        if (!res.writableEnded) {
          if (forceMode === 'responses_multipart' || forceMode === 'responses_multipart_json') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            status: 'completed',
            output: [
              { type: 'reasoning', summary: [{ text: 'MULTIPART_THINKING' }] },
              {
                type: 'message',
                content:
                  forceMode === 'responses_multipart_json'
                    ? [
                        { type: 'output_text', text: '{"ok":true,' },
                        { type: 'output_text', text: '"part":2}' },
                      ]
                    : [
                        { type: 'output_text', text: '前文' },
                        { type: 'output_text', text: '后文' },
                      ],
              },
            ],
          }),
        );
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: true }));
        }
      }, 2000);
      return;
    }

    const isStream = body.stream === true;
    const wantsJson = forceMode === 'json' || /JSON|json|"ok":\s*true/.test(raw);

    if (reqPath.endsWith('/messages')) {
      if (isStream) {
        res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' });
        res.write(
          `event: message_start\ndata: ${JSON.stringify({
            type: 'message_start',
            message: {
              usage: {
                input_tokens: 120,
                cache_read_input_tokens: 80,
                cache_creation_input_tokens: 20,
              },
            },
          })}\n\n`,
        );
        res.write(
          `event: content_block_delta\ndata: ${JSON.stringify({
            type: 'content_block_delta',
            delta: { type: 'thinking_delta', thinking: 'ANTHROPIC_SECRET_THINKING' },
          })}\n\n`,
        );
        res.write(
          `event: content_block_delta\ndata: ${JSON.stringify({
            type: 'content_block_delta',
            delta: { type: 'text_delta', text: '微风拂过' },
          })}\n\n`,
        );
        res.write(
          `event: content_block_delta\ndata: ${JSON.stringify({
            type: 'content_block_delta',
            delta: { type: 'text_delta', text: '青石桥。' },
          })}\n\n`,
        );
        res.write(
          `event: message_delta\ndata: ${JSON.stringify({
            type: 'message_delta',
            usage: { output_tokens: 18 },
          })}\n\n`,
        );
        res.end('event: message_stop\ndata: {"type":"message_stop"}\n\n');
        return;
      }

      if (forceMode === 'responses_multipart' || forceMode === 'responses_multipart_json') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            status: 'completed',
            output: [
              { type: 'reasoning', summary: [{ text: 'MULTIPART_THINKING' }] },
              {
                type: 'message',
                content:
                  forceMode === 'responses_multipart_json'
                    ? [
                        { type: 'output_text', text: '{"ok":true,' },
                        { type: 'output_text', text: '"part":2}' },
                      ]
                    : [
                        { type: 'output_text', text: '前文' },
                        { type: 'output_text', text: '后文' },
                      ],
              },
            ],
          }),
        );
        return;
      }
      if (forceMode === 'truncated_json') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            stop_reason: 'max_tokens',
            content: [{ type: 'text', text: '{"floorMemory":{"summary":"截断' }],
            usage: { input_tokens: 10, output_tokens: 20 },
          }),
        );
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          stop_reason: 'end_turn',
          content: [
            { type: 'thinking', thinking: 'ANTHROPIC_NONSTREAM_THINKING' },
            {
              type: 'text',
              text: wantsJson ? '```json\n{"protocol":"anthropic_messages","ok":true}\n```' : 'Anthropic 正常响应',
            },
          ],
          usage: {
            input_tokens: 100,
            output_tokens: 24,
            cache_read_input_tokens: 60,
            cache_creation_input_tokens: 15,
          },
        }),
      );
      return;
    }

    if (reqPath.endsWith('/chat/completions')) {
      if (isStream) {
        res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' });
        if (forceMode === 'chat_stream_refusal_after_text') {
          res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: '前半段正文' } }] })}\n\n`);
          res.write(`data: ${JSON.stringify({ choices: [{ delta: { refusal: '策略拒绝' } }] })}\n\n`);
          res.write(`data: ${JSON.stringify({ choices: [{ finish_reason: 'stop' }] })}\n\n`);
          res.end('data: [DONE]\n\n');
          return;
        }
        res.write(
          `data: ${JSON.stringify({
            choices: [{ delta: { reasoning_content: 'CHAT_INTERNAL_REASONING' } }],
          })}\n\n`,
        );
        res.write(
          `data: ${JSON.stringify({
            choices: [{ delta: { content: '夜色降临，' } }],
          })}\n\n`,
        );
        res.write(
          `data: ${JSON.stringify({
            choices: [{ delta: { content: '灯火初明。' } }],
            usage: {
              prompt_tokens: 90,
              completion_tokens: 14,
              prompt_tokens_details: { cached_tokens: 45 },
            },
          })}\n\n`,
        );
        res.end('data: [DONE]\n\n');
        return;
      }

      if (forceMode === 'responses_multipart' || forceMode === 'responses_multipart_json') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            status: 'completed',
            output: [
              { type: 'reasoning', summary: [{ text: 'MULTIPART_THINKING' }] },
              {
                type: 'message',
                content:
                  forceMode === 'responses_multipart_json'
                    ? [
                        { type: 'output_text', text: '{"ok":true,' },
                        { type: 'output_text', text: '"part":2}' },
                      ]
                    : [
                        { type: 'output_text', text: '前文' },
                        { type: 'output_text', text: '后文' },
                      ],
              },
            ],
          }),
        );
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          choices: [
            {
              message: {
                reasoning_content: 'CHAT_NONSTREAM_THINKING',
                content: wantsJson ? '{"protocol":"openai_chat","ok":true}' : 'OpenAI Chat 正常响应',
              },
            },
          ],
          usage: {
            prompt_tokens: 90,
            completion_tokens: 22,
            prompt_tokens_details: { cached_tokens: 30 },
          },
        }),
      );
      return;
    }

    if (reqPath.endsWith('/responses')) {
      if (isStream) {
        res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' });
        if (forceMode === 'responses_failed') {
          res.write(
            `event: response.failed\ndata: ${JSON.stringify({
              type: 'response.failed',
              response: { error: { message: 'upstream rate limited' } },
            })}\n\n`,
          );
          res.end();
          return;
        }
        if (forceMode === 'responses_stream_refusal_after_text') {
          res.write(
            `event: response.output_text.delta\ndata: ${JSON.stringify({
              type: 'response.output_text.delta',
              delta: '前半段正文',
            })}\n\n`,
          );
          res.write(
            `event: response.refusal.delta\ndata: ${JSON.stringify({
              type: 'response.refusal.delta',
              delta: '敏感内容拒答',
            })}\n\n`,
          );
          res.write(
            `event: response.completed\ndata: ${JSON.stringify({
              type: 'response.completed',
              response: { status: 'completed' },
            })}\n\n`,
          );
          res.end();
          return;
        }
        res.write(
          `event: response.reasoning_summary_text.delta\ndata: ${JSON.stringify({
            type: 'response.reasoning_summary_text.delta',
            delta: 'RESPONSES_HIDDEN_THINKING',
          })}\n\n`,
        );
        res.write(
          `event: response.output_text.delta\ndata: ${JSON.stringify({
            type: 'response.output_text.delta',
            delta: '山雨欲来，',
          })}\n\n`,
        );
        res.write(
          `event: response.output_text.delta\ndata: ${JSON.stringify({
            type: 'response.output_text.delta',
            delta: '风满楼。',
          })}\n\n`,
        );
        res.write(
          `event: response.completed\ndata: ${JSON.stringify({
            type: 'response.completed',
            response: {
              usage: {
                input_tokens: 110,
                output_tokens: 19,
                input_tokens_details: { cached_tokens: 55 },
              },
            },
          })}\n\n`,
        );
        res.end();
        return;
      }

      if (forceMode === 'responses_multipart' || forceMode === 'responses_multipart_json') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            status: 'completed',
            output: [
              { type: 'reasoning', summary: [{ text: 'MULTIPART_THINKING' }] },
              {
                type: 'message',
                content:
                  forceMode === 'responses_multipart_json'
                    ? [
                        { type: 'output_text', text: '{"ok":true,' },
                        { type: 'output_text', text: '"part":2}' },
                      ]
                    : [
                        { type: 'output_text', text: '前文' },
                        { type: 'output_text', text: '后文' },
                      ],
              },
            ],
          }),
        );
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          output: [
            { type: 'reasoning', summary: [{ text: 'RESPONSES_NONSTREAM_THINKING' }] },
            {
              type: 'message',
              content: [
                {
                  type: 'output_text',
                  text: wantsJson ? '{"protocol":"openai_responses","ok":true}' : 'Responses 正常响应',
                },
              ],
            },
          ],
          usage: {
            input_tokens: 110,
            output_tokens: 21,
            input_tokens_details: { cached_tokens: 55 },
          },
        }),
      );
      return;
    }

    res.writeHead(404);
    res.end();
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');
  const mockBaseUrl = `http://127.0.0.1:${addr.port}/v1`;

  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'df-text-llm-'));
  const settingsBefore = fs.existsSync(ENGINE_SETTINGS_PATH)
    ? fs.readFileSync(ENGINE_SETTINGS_PATH)
    : null;

  try {
    // 3. 三协议非流式 + 缓存 Usage + 认证头验证
    for (const protocol of ['anthropic_messages', 'openai_chat', 'openai_responses'] as const) {
      recorded.length = 0;
      const res = await callTextLlm({
        endpoint: { baseUrl: mockBaseUrl, apiKey: 'sk-test-token', model: 'test-model', protocol },
        system: [{ text: '系统提示词', cache: true }],
        messages: [{ role: 'user', content: '你好' }],
        maxTokens: 128,
        thinkingBudget: 1024,
      });
      assert.equal(recorded.length, 1);
      const last = recorded[0]!;
      if (protocol === 'anthropic_messages') {
        assert.equal(last.path, '/v1/messages');
        assert.equal(last.headers['x-api-key'], 'sk-test-token');
        assert.equal(last.headers['anthropic-version'], '2023-06-01');
        assert.equal(res.usage.cacheReadTokens, 60);
        assert.equal(res.usage.cacheCreateTokens, 15);
      } else if (protocol === 'openai_chat') {
        assert.equal(last.path, '/v1/chat/completions');
        assert.equal(last.headers.authorization, 'Bearer sk-test-token');
        assert.equal(res.usage.cacheReadTokens, 30);
      } else {
        assert.equal(last.path, '/v1/responses');
        assert.equal(last.headers.authorization, 'Bearer sk-test-token');
        assert.equal(res.usage.cacheReadTokens, 55);
      }
      assert.equal(res.text.includes('THINKING'), false, `${protocol}: thinking 不得混入非流式正文`);

      // JSON 解析校验
      forceMode = 'json';
      const jsonRes = await callTextLlmJson<{ protocol: string; ok: boolean }>({
        endpoint: { baseUrl: mockBaseUrl, apiKey: 'sk-test-token', model: 'test-model', protocol },
        system: [{ text: '输出 JSON' }],
        messages: [{ role: 'user', content: '请输出 JSON' }],
        maxTokens: 128,
      });
      forceMode = 'normal';
      assert.equal(jsonRes.data.protocol, protocol);
      assert.equal(jsonRes.data.ok, true);
      if (protocol === 'anthropic_messages') {
        assert.equal(jsonRes.stopReason, 'end_turn', 'anthropic_messages JSON 响应必须透出 stopReason');
      }

      // SSE 流式 + Thinking 严格隔离
      const proseChunks: string[] = [];
      const thinkingChunks: string[] = [];
      const streamRes = await streamTextLlm({
        endpoint: { baseUrl: mockBaseUrl, apiKey: 'sk-test-token', model: 'test-model', protocol },
        system: [{ text: '系统提示词' }],
        messages: [{ role: 'user', content: '请续写段落' }],
        maxTokens: 128,
        onThinkingDelta: (d) => thinkingChunks.push(d),
        onTextDelta: (d) => proseChunks.push(d),
      });
      const proseJoined = proseChunks.join('');
      const thinkingJoined = thinkingChunks.join('');
      assert.ok(proseJoined.length > 0, `${protocol}: SSE 必须吐出正文`);
      assert.ok(thinkingJoined.length > 0, `${protocol}: SSE 必须捕获 thinking delta`);
      assert.equal(proseJoined.includes('THINKING') || proseJoined.includes('REASONING'), false);
      assert.equal(streamRes.text, proseJoined);
      assert.equal(streamRes.thinking, thinkingJoined);
    }

    // 4. OpenAI Responses response.failed 错误透传
    forceMode = 'responses_failed';
    await assert.rejects(
      () =>
        streamTextLlm({
          endpoint: { baseUrl: mockBaseUrl, apiKey: 'sk-test-token', model: 'test-model', protocol: 'openai_responses' },
          system: [{ text: 'sys' }],
          messages: [{ role: 'user', content: 'hi' }],
          onTextDelta: () => undefined,
        }),
      /upstream rate limited/,
    );
    forceMode = 'normal';

    // 4b. OpenAI Responses 非流式多段输出完整拼接（P1-10）
    forceMode = 'responses_multipart';
    const multiPartTextRes = await callTextLlm({
      endpoint: { baseUrl: mockBaseUrl, apiKey: 'sk-test-token', model: 'test-model', protocol: 'openai_responses' },
      system: [{ text: 'sys' }],
      messages: [{ role: 'user', content: 'hi' }],
    });
    assert.equal(multiPartTextRes.text, '前文后文', 'OpenAI Responses 非流式多段 output_text 必须完整拼接');

    forceMode = 'responses_multipart_json';
    const multiPartJsonRes = await callTextLlmJson<{ ok: boolean; part: number }>({
      endpoint: { baseUrl: mockBaseUrl, apiKey: 'sk-test-token', model: 'test-model', protocol: 'openai_responses' },
      system: [{ text: 'sys' }],
      messages: [{ role: 'user', content: 'hi' }],
    });
    assert.deepEqual(multiPartJsonRes.data, { ok: true, part: 2 }, 'OpenAI Responses 跨片段 JSON 必须可严格解析');

    // 4c. Chat & Responses 流式先正文后拒答再正常结束，必须抛拒答错且不得吐残稿（P2-6）
    for (const [mode, protocol] of [
      ['chat_stream_refusal_after_text', 'openai_chat'],
      ['responses_stream_refusal_after_text', 'openai_responses'],
    ] as const) {
      forceMode = mode;
      await assert.rejects(
        () =>
          streamTextLlm({
            endpoint: { baseUrl: mockBaseUrl, apiKey: 'sk-test-token', model: 'test-model', protocol },
            system: [{ text: 'sys' }],
            messages: [{ role: 'user', content: 'hi' }],
            onTextDelta: () => undefined,
          }),
        /拒绝|refusal/,
      );
    }
    forceMode = 'normal';

    // 4d. JSON 截断解析失败必须保留原前缀并附加 stopReason / chars 诊断
    forceMode = 'truncated_json';
    await assert.rejects(
      () =>
        callTextLlmJson({
          endpoint: { baseUrl: mockBaseUrl, apiKey: 'sk-test-token', model: 'test-model', protocol: 'anthropic_messages' },
          system: [{ text: '输出 JSON' }],
          messages: [{ role: 'user', content: '请输出 JSON' }],
          maxTokens: 128,
        }),
      /Failed to parse JSON.*stopReason=max_tokens.*chars=/,
    );
    forceMode = 'normal';

    // 5. HTTP 400 禁止退避重试
    forceMode = 'fail_400';
    requestCount = 0;
    await assert.rejects(
      () =>
        callTextLlm({
          endpoint: { baseUrl: mockBaseUrl, apiKey: 'sk-test-token', model: 'test-model', protocol: 'openai_chat' },
          system: [{ text: 'sys' }],
          messages: [{ role: 'user', content: 'hi' }],
        }),
      /400/,
    );
    assert.equal(requestCount, 1, 'HTTP 4xx 严禁重复重试');
    forceMode = 'normal';

    // 6. AbortSignal 中止生效
    forceMode = 'slow_hang';
    const ac = new AbortController();
    setTimeout(() => ac.abort(), 50);
    await assert.rejects(() =>
      callTextLlm({
        endpoint: { baseUrl: mockBaseUrl, apiKey: 'sk-test-token', model: 'test-model', protocol: 'anthropic_messages' },
        system: [{ text: 'sys' }],
        messages: [{ role: 'user', content: 'abort me' }],
        signal: ac.signal,
      }),
    );
    forceMode = 'normal';

    // 7. 分级探测函数断言 (basic & full)
    const probeBasic = await probeTextLlmEndpoint({
      endpoint: { baseUrl: mockBaseUrl, apiKey: 'sk-test-token', model: 'test-model', protocol: 'openai_responses' },
      role: 'writer',
      probeLevel: 'basic',
    });
    assert.equal(probeBasic.ok, true);
    assert.equal(probeBasic.checks.basic.ok, true);
    assert.equal(probeBasic.checks.stream, undefined);

    const probeFull = await probeTextLlmEndpoint({
      endpoint: { baseUrl: mockBaseUrl, apiKey: 'sk-test-token', model: 'test-model', protocol: 'anthropic_messages' },
      role: 'writer',
      probeLevel: 'full',
    });
    assert.equal(probeFull.ok, true);
    assert.equal(probeFull.checks.basic.ok, true);
    assert.equal(probeFull.checks.stream?.ok, true);

    // 8. POST /api/settings/test-models 草稿探测不写盘断言
    const savesDir = path.join(tmpRoot, 'saves');
    const worldPacksDir = path.join(tmpRoot, 'worldpacks');
    const presetsDir = path.join(tmpRoot, 'presets');
    const assetsDir = path.join(tmpRoot, 'assets');
    const tmpDir = path.join(tmpRoot, 'tmp');
    for (const dir of [savesDir, worldPacksDir, presetsDir, assetsDir, tmpDir]) {
      fs.mkdirSync(dir, { recursive: true });
    }
    const app = createApp({ savesDir, worldPacksDir, presetsDir, assetsDir, tmpDir });
    const draftModels = {
      writer: {
        protocol: 'openai_responses',
        baseUrl: mockBaseUrl,
        apiKey: 'sk-draft-writer',
        model: 'draft-writer-v1',
      },
      logic: {
        protocol: 'openai_chat',
        baseUrl: mockBaseUrl,
        apiKey: 'sk-draft-logic',
        model: 'draft-logic-v1',
      },
      fastRewrite: {
        protocol: 'anthropic_messages',
        baseUrl: mockBaseUrl,
        apiKey: 'sk-draft-fast',
        model: 'draft-fast-v1',
      },
    } as const;

    for (const [role, checkKey] of [
      ['writer', 'stream'],
      ['logic', 'json'],
      ['fastRewrite', 'json'],
    ] as const) {
      const res = await app.request('/api/settings/test-models', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          target: role,
          probeLevel: 'full',
          draftModels,
        }),
      });
      assert.equal(res.status, 200);
      const body = (await res.json()) as {
        results: Array<{
          key: string;
          model: string;
          protocol?: string;
          ok: boolean;
          checks?: { basic: { ok: boolean }; stream?: { ok: boolean }; json?: { ok: boolean } };
        }>;
      };
      assert.ok(Array.isArray(body.results));
      const item = body.results.find((r) => r.key === role);
      assert.ok(item, `${role} 必须返回探测结果`);
      assert.equal(item.ok, true);
      assert.equal(item.protocol, draftModels[role].protocol);
      assert.equal(item.model, draftModels[role].model);
      assert.equal(item.checks?.basic.ok, true);
      assert.equal(item.checks?.[checkKey]?.ok, true);
    }

    const settingsAfter = fs.existsSync(ENGINE_SETTINGS_PATH)
      ? fs.readFileSync(ENGINE_SETTINGS_PATH)
      : null;
    if (settingsBefore === null) {
      assert.equal(settingsAfter, null, 'draftModels 探测不得意外新建 engine-settings.json');
    } else {
      assert.ok(settingsAfter && settingsBefore.equals(settingsAfter), 'draftModels 探测不得改写磁盘上的 engine-settings.json');
    }

    // 9. P0-02：复用无密钥槽位必须被拦截、零外发且原配置不变
    const setupRes = await app.request('/api/settings', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        models: {
          logic: {
            protocol: 'openai_chat',
            baseUrl: `${mockBaseUrl}/old-logic`,
            apiKey: 'sk-old-logic-secret',
            model: 'old-logic-model',
          },
          fastRewrite: {
            protocol: 'openai_chat',
            baseUrl: `${mockBaseUrl}/empty-source`,
            clearApiKey: true,
            model: 'empty-source-model',
          },
        },
      }),
    });
    assert.equal(setupRes.status, 200);
    const settingsBeforeReuseFail = fs.readFileSync(ENGINE_SETTINGS_PATH);
    recorded.length = 0;

    const probeEmptyCopyRes = await app.request('/api/settings/test-models', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        target: 'logic',
        draftModels: {
          logic: {
            baseUrl: `${mockBaseUrl}/empty-source`,
            copyKeyFrom: 'fastRewrite',
          },
          fastRewrite: {
            baseUrl: `${mockBaseUrl}/empty-source`,
            clearApiKey: true,
          },
        },
      }),
    });
    assert.equal(probeEmptyCopyRes.status, 400, '复用空密钥槽位草稿探测必须返回 400 拦截');
    const probeEmptyBody = (await probeEmptyCopyRes.json()) as { code?: string };
    assert.equal(probeEmptyBody.code, 'COPY_KEY_SOURCE_EMPTY');
    assert.equal(recorded.length, 0, '复用空密钥槽位探测被拦截时严禁发出任何 HTTP 请求');

    const saveEmptyCopyRes = await app.request('/api/settings', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        models: {
          logic: {
            baseUrl: `${mockBaseUrl}/empty-source`,
            copyKeyFrom: 'fastRewrite',
          },
        },
      }),
    });
    assert.equal(saveEmptyCopyRes.status, 400, '保存复用空密钥槽位必须返回 400 拦截');
    const saveEmptyBody = (await saveEmptyCopyRes.json()) as { code?: string };
    assert.equal(saveEmptyBody.code, 'COPY_KEY_SOURCE_EMPTY');
    assert.equal(recorded.length, 0);
    const settingsAfterReuseFail = fs.readFileSync(ENGINE_SETTINGS_PATH);
    assert.ok(settingsBeforeReuseFail.equals(settingsAfterReuseFail), '保存复用空密钥失败不得改写原配置');

    console.log('✅ [verify-text-llm] 全部断言通过（3 协议 / SSE Thinking 隔离 / 多段合并 / 拒答保护 / 复用空槽零外发）');
  } finally {
    if (settingsBefore === null) {
      if (fs.existsSync(ENGINE_SETTINGS_PATH)) fs.unlinkSync(ENGINE_SETTINGS_PATH);
    } else {
      fs.writeFileSync(ENGINE_SETTINGS_PATH, settingsBefore);
    }
    invalidateEngineConfigCache();
    server.close();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error('❌ [verify-text-llm] 失败:', err);
  process.exit(1);
});
