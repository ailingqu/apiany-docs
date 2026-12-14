import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';

const read = (file) => readFile(file, 'utf8');
const { navigation } = JSON.parse(await read('docs.json'));
const live = process.argv.includes('--live');
const dev = 'https://devnextapiany.mexxxxai.win';
const fragment = 'gpt-image-2-6';
const errors = [];
const examples = new Set();
let guides = 0;

// Match IDs in inline code, configuration strings and CLI --model arguments.
// Only table rows describe supported options; availability notes also name retired IDs.
function modelIds(text) {
  const pattern = /(?:[\x60"']|--model\s+)([a-z][a-z0-9]*-(?=[a-z0-9.-]*\d)[a-z0-9]+(?:[.-][a-z0-9]+)*)(?=[\x60"'\s])/g;
  return new Set(Array.from(text.matchAll(pattern), (match) => match[1]));
}

// DOCS_PREVIEW_URL=http://127.0.0.1:3000 pnpm validate:integrations:live
// Never follow links from MDX or redirects. Only GET known paths on dev or loopback.
async function get(origin, path) {
  const url = new URL(origin);
  const local = /^https?:$/.test(url.protocol) && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  assert.ok((url.origin === dev || local) && !url.username && !url.password,
    'Use the dev site or a local preview');
  const response = await fetch(url.origin + path, {
    redirect: 'error',
    signal: AbortSignal.timeout(30000),
  });
  assert.equal(response.status, 200, `GET ${path} returned ${response.status}`);
  return response;
}

const app = process.env.APP_PREVIEW_URL || dev;
const docs = process.env.DOCS_PREVIEW_URL || 'http://127.0.0.1:3000';
const active = new Set();
if (live) {
  const { data } = await (await get(app, '/v1/models')).json();
  for (const { id, status, type } of data) {
    if (status === 'active' && type === 'chat') active.add(id);
  }
  assert.ok(active.size, 'No available chat models returned');
}

for (const { language, default: primary, navbar } of navigation.languages) {
  const prefix = primary ? '' : language + '/';
  const keyPath = `/${prefix}dashboard/apikeys`;
  const keyLink = 'https://apiany.ai' + keyPath;
  if (primary) {
    const readme = await read('README.md');
    if (!readme.includes(`href="${keyLink}"`) || readme.includes('/dashboard/api-keys')) {
      errors.push(`README.md: expected API key link ${keyLink}`);
    }
  }
  if (navbar.primary.href !== keyLink) errors.push(`${language} navbar: expected ${keyLink}`);

  const chat = await read(prefix + 'models/chat-models.mdx');
  const listed = modelIds(chat.split('\n').filter((line) => line.startsWith('|')).join('\n'));
  const directory = prefix + 'integrations';
  const files = (await readdir(directory, { recursive: true })).filter((f) => f.endsWith('.mdx'));
  assert.ok(files.length, `No guides under ${directory}`);
  for (const file of files) {
    const path = join(directory, file);
    const text = await read(path);
    if (!text.includes(`](${keyLink})`) || text.includes('/dashboard/api-keys')) {
      errors.push(`${path}: expected API key link ${keyLink}`);
    }
    if (path === prefix + 'integrations/dev-tool/gemini.mdx') {
      // Gemini CLI adds the API version itself. Supplying /v1 in the base
      // URL or setting an unknown variable can send requests to the wrong URL.
      for (const [name, value] of Object.entries({
        GOOGLE_GEMINI_BASE_URL: 'https://apiany.ai',
        GOOGLE_GENAI_API_VERSION: 'v1beta',
      })) {
        if (!text.includes(`export ${name}="${value}"`) || !text.includes(`$env:${name} = "${value}"`)) {
          errors.push(`${path}: check Bash and PowerShell values for ${name}`);
        }
      }
      if (/\bGEMINI_BASE_URL\b/.test(text) || !text.includes('gemini-api-key')) {
        errors.push(`${path}: check the Gemini API key configuration`);
      }
    }
    const ids = modelIds(text);
    if (!ids.size) errors.push(`${path}: missing model example`);
    for (const id of ids) {
      examples.add(id);
      if (!listed.has(id)) errors.push(`${path}: ${id} is not in the chat model tables`);
      if (live && !active.has(id)) errors.push(`${path}: ${id} is unavailable in /v1/models`);
    }
    guides++;
  }

  const source = `/${prefix}models/image-models`;
  const target = `/${prefix}reference/image-generation`;
  const link = target + '#' + fragment;
  const image = await read(source.slice(1) + '.mdx');
  if (!image.includes(`](${link})`) || image.includes('#gpt-image-26')) {
    errors.push(`${source}: expected ${link}`);
  }
  if (!/^## GPT Image 2\.6$/m.test(await read(target.slice(1) + '.mdx'))) {
    errors.push(`${target}: missing GPT Image 2.6 heading`);
  }

  if (live) {
    const keys = await (await get(app, keyPath)).text();
    const noindex = /<meta\b(?=[^>]*name=["']robots["'])(?=[^>]*content=["'][^"']*\bnoindex\b)[^>]*>/i;
    assert.ok(noindex.test(keys), `${keyPath}: missing noindex`);
    const from = await (await get(docs, source)).text();
    const to = await (await get(docs, target)).text();
    assert.ok(from.includes(`href="${link}"`), `${source} does not link to ${link}`);
    assert.ok(to.includes(` id="${fragment}"`), `Missing rendered target ${link}`);
  }
}

if (errors.length) {
  console.error(errors.join('\n'));
  process.exit(1);
}
console.log(
  `Integration checks passed (${live ? 'live' : 'offline'}): ` +
    `${guides} guides, ${examples.size} model IDs, ${navigation.languages.length} locales`
);
