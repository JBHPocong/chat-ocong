import {
  runUnifiedResearchOrchestrator,
  shouldRunExternalRag
} from './research-orchestrator.js';
import { executeWebSearch } from './web-search.js';
import { readWebPage } from './website-reader.js';
import { readPdfFromUrl } from './pdf-reader.js';
import { retrieveRagContext } from './external-rag.js';

export { shouldRunExternalRag };

export const REGISTERED_TOOLS = Object.freeze({
  web_search: {
    id: 'web_search',
    name: 'Web Search Tool',
    sourceTag: '[WEB SOURCE]',
    description: 'Pencarian internet cerdas berbasis intent (otomatis hanya untuk info terkini, riset, atau entitas eksternal) melalui SerpApi Google Search (utama) dengan LangSearch (fallback).'
  },
  website_reader: {
    id: 'website_reader',
    name: 'Website Reader Tool',
    sourceTag: '[DOCUMENT SOURCE]',
    description: 'Pembacaan halaman web HTTP/HTTPS terproteksi SSRF, ekstraksi konten utama, link navigation, find-in-page, dan perbandingan website.'
  },
  pdf_reader: {
    id: 'pdf_reader',
    name: 'Public PDF Reader Tool',
    sourceTag: '[DOCUMENT SOURCE]',
    description: 'Ekstraksi teks, metadata, halaman tertentu, dan tabel dari file PDF publik dengan deteksi PDF scan/non-OCR.'
  },
  deep_research: {
    id: 'deep_research',
    name: 'Deep Research & Verification Engine',
    sourceTag: '[DOCUMENT SOURCE]',
    description: 'Riset bertahap bounded dengan analisis celah informasi, verifikasi lintas sumber, deteksi kontradiksi, dan kronologi.'
  },
  github_research: {
    id: 'github_research',
    name: 'GitHub Research Adapter',
    sourceTag: '[DOCUMENT SOURCE]',
    description: 'Pemeriksaan repository publik GitHub, status fork vs resmi, README, dan release notes.'
  },
  external_rag: {
    id: 'external_rag',
    name: 'External RAG Retrieval',
    sourceTag: '[RAG SOURCE]',
    description: 'Semantic & hybrid vector retrieval atas dokumen pengguna/project di Cloudflare D1 + Vectorize + Workers AI.'
  }
});

/**
 * OpenAI-compatible function tool definitions for models such as NVIDIA NIM.
 * @param {object} [opts]
 * @param {boolean} [opts.allowWebSearch=true]
 * @param {boolean} [opts.allowRag=true]
 * @returns {Array<Record<string, any>>}
 */
export function getOpenAiToolDefinitions({ allowWebSearch = true, allowRag = true } = {}) {
  const defs = [];
  if (allowWebSearch) {
    defs.push(
      {
        type: 'function',
        function: {
          name: 'web_search',
          description: 'Cari informasi terbaru atau entitas spesifik dari internet melalui SerpApi Google Search (utama) dengan fallback LangSearch.',
          parameters: {
            type: 'object',
            properties: {
              query: { type: 'string', description: 'Kata kunci pencarian yang spesifik.' }
            },
            required: ['query']
          }
        }
      },
      {
        type: 'function',
        function: {
          name: 'website_reader',
          description: 'Baca isi halaman web publik HTTP/HTTPS atau PDF publik untuk verifikasi detail.',
          parameters: {
            type: 'object',
            properties: {
              url: { type: 'string', description: 'URL HTTP/HTTPS publik yang ingin dibaca.' }
            },
            required: ['url']
          }
        }
      }
    );
  }
  if (allowRag) {
    defs.push({
      type: 'function',
      function: {
        name: 'external_rag',
        description: 'Cari kutipan relevan dari dokumen atau codebase project milik pengguna di RAG database.',
        parameters: {
          type: 'object',
          properties: {
            query: { type: 'string', description: 'Topik atau kata kunci yang dicari di dokumen RAG.' }
          },
          required: ['query']
        }
      }
    });
  }
  return defs;
}

/**
 * Execute a registered tool call emitted by NVIDIA NIM / OpenAI-compatible function calling.
 * @param {object} params
 * @param {string} params.name
 * @param {string | Record<string, any>} params.argumentsInput
 * @param {Record<string, unknown>} [params.env]
 * @param {any} [params.db]
 * @param {any} [params.vectorize]
 * @param {any} [params.ai]
 * @param {number | string | null} [params.userId]
 * @param {string} [params.projectId]
 * @param {string} [params.timeZone]
 * @param {AbortSignal} [params.signal]
 * @param {typeof fetch} [params.fetchImpl]
 * @returns {Promise<{ ok: boolean; content: string; sources: Array<Record<string, any>>; queries: string[] }>}
 */
export async function executeRegisteredToolCall({
  name,
  argumentsInput,
  env = {},
  db = null,
  vectorize = null,
  ai = null,
  userId = null,
  projectId = '',
  timeZone = undefined,
  signal = undefined,
  fetchImpl = globalThis.fetch
} = {}) {
  let args = {};
  if (typeof argumentsInput === 'string') {
    const trimmedArgs = argumentsInput.trim();
    try {
      args = JSON.parse(trimmedArgs);
    } catch {
      const qMatch = trimmedArgs.match(/"query"\s*:\s*"([^"]+)"/i);
      const uMatch = trimmedArgs.match(/"url"\s*:\s*"([^"]+)"/i);
      if (qMatch && qMatch[1]) {
        args = { query: qMatch[1] };
      } else if (uMatch && uMatch[1]) {
        args = { url: uMatch[1] };
      } else if (trimmedArgs && !trimmedArgs.startsWith('{')) {
        args = { query: trimmedArgs, url: trimmedArgs };
      } else {
        args = {};
      }
    }
  } else if (argumentsInput && typeof argumentsInput === 'object') {
    args = argumentsInput;
  }

  const toolName = String(name || '').trim();
  try {
    if (toolName === 'web_search') {
      const query = String(args.query || args.q || '').trim();
      if (!query) return { ok: false, content: JSON.stringify({ error: 'Query pencarian kosong.' }), sources: [], queries: [] };
      const ws = await executeWebSearch({ query, env, timeZone, signal, fetchImpl });
      const sources = Array.isArray(ws?.sources) ? ws.sources : [];
      const queries = Array.isArray(ws?.queries) ? ws.queries : [query];
      return {
        ok: ws?.status === 'ok',
        content: JSON.stringify({
          status: ws?.status || 'empty',
          sources: sources.slice(0, 5).map((s) => ({
            title: s.title,
            url: s.url,
            snippet: String(s.snippet || '').slice(0, 600),
            publishedAt: s.publishedAt || ''
          })),
          error: ws?.errorMessage || ''
        }),
        sources,
        queries
      };
    }

    if (toolName === 'website_reader') {
      const url = String(args.url || '').trim();
      if (!url) return { ok: false, content: JSON.stringify({ error: 'URL kosong.' }), sources: [], queries: [] };
      if (/\.pdf(?:$|\?)/i.test(url)) {
        const pdf = await readPdfFromUrl(url, { env, signal, fetchImpl });
        const pdfText = String(pdf?.extractedText || pdf?.text || '');
        const pdfErr = pdf?.errorMessage || pdf?.error || '';
        const pdfTitle = pdf?.metadata?.title || pdf?.title || url;
        return {
          ok: Boolean(pdf?.ok),
          content: JSON.stringify({
            ok: Boolean(pdf?.ok),
            title: pdfTitle,
            url,
            text: pdfText.slice(0, 4000),
            error: pdfErr
          }),
          sources: pdf?.ok ? [{ title: pdfTitle, url, snippet: pdfText.slice(0, 300), sourceType: 'document' }] : [],
          queries: []
        };
      }
      const page = await readWebPage(url, { env, signal, fetchImpl });
      const pageText = String(page?.mainText || page?.text || '');
      const pageErr = page?.errorMessage || page?.error || '';
      const pageTitle = page?.title || url;
      return {
        ok: Boolean(page?.ok),
        content: JSON.stringify({
          ok: Boolean(page?.ok),
          title: pageTitle,
          url: page?.finalUrl || url,
          text: pageText.slice(0, 4000),
          error: pageErr
        }),
        sources: page?.ok ? [{ title: pageTitle, url: page?.finalUrl || url, snippet: pageText.slice(0, 300), sourceType: 'document' }] : [],
        queries: []
      };
    }

    if (toolName === 'external_rag') {
      const query = String(args.query || args.q || '').trim();
      if (!query || !db || !userId) {
        return { ok: false, content: JSON.stringify({ matches: [] }), sources: [], queries: [] };
      }
      const rag = await retrieveRagContext({ db, vectorize, ai, userId, projectId, query, topK: 5, charBudget: 3500 });
      const matches = Array.isArray(rag?.matches) ? rag.matches : [];
      return {
        ok: matches.length > 0,
        content: JSON.stringify({
          status: rag?.status || 'empty',
          matches: matches.map((m) => ({
            title: m.title,
            content: String(m.content || '').slice(0, 700),
            score: m.score
          }))
        }),
        sources: [],
        queries: []
      };
    }

    return {
      ok: false,
      content: JSON.stringify({ error: `Tool "${toolName}" tidak terdaftar.` }),
      sources: [],
      queries: []
    };
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : String(err || 'Eksekusi tool gagal.');
    return {
      ok: false,
      errorCode: 'tool_execution_failed',
      errorMessage: errMsg,
      content: JSON.stringify({ error: errMsg }),
      sources: [],
      queries: []
    };
  }
}

/**
 * Unified Tool Orchestrator:
 * Delegates to the Unified Research & Information Retrieval Engine while preserving
 * full backward compatibility with all existing callers and response fields.
 */
export async function orchestrateTools(options = {}) {
  return await runUnifiedResearchOrchestrator(options);
}
