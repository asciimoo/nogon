import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import vm from 'node:vm';

const bundle = new URL('../../build/userscript/nogon.user.js', import.meta.url);
const save = 'Save this page to Nogon';
const configure = 'Configure Nogon';

function tab(script, { answers = [], storage = new Map(), status = 201 } = {}) {
  const commands = new Map();
  const requests = [];
  const messages = [];
  const location = new URL('https://example.com/article?tracking=1#heading');

  vm.runInNewContext(script, {
    URL,
    window: { location },
    document: {
      baseURI: location.href,
      contentType: 'text/html',
      title: 'Article',
      body: { innerText: 'An example article.' },
      documentElement: { innerHTML: '<body>An example article.</body>' },
      querySelector: (selector) =>
        selector.includes('canonical') ? { getAttribute: () => '/article' } : null,
      querySelectorAll: () => [],
    },
    prompt: () => {
      assert.ok(answers.length, 'unexpected setup prompt');
      return answers.shift();
    },
    alert: (message) => messages.push(message),
    GM_getValue: (key) => storage.get(key),
    GM_setValue: (key, value) => storage.set(key, value),
    GM_registerMenuCommand: (label, callback) => commands.set(label, callback),
    GM: {
      xmlHttpRequest: async (request) => {
        requests.push(structuredClone(request));
        return { status };
      },
    },
  });

  return {
    requests,
    messages,
    async choose(label) {
      assert.ok(commands.has(label), `missing menu command: ${label}`);
      await commands.get(label)();
    },
  };
}

test('the installed script saves the rendered page only on request and remembers the connection', async () => {
  const script = await readFile(bundle, 'utf8');
  assert.match(script, /^\/\/ ==UserScript==\n/);
  assert.match(script, /^\/\/ @version\s+\d+\.\d+\.\d+$/m);
  const storage = new Map();
  const firstTab = tab(script, {
    answers: ['  https://nogon.example/search  ', '  example-token  '],
    storage,
  });
  assert.deepEqual(firstTab.requests, []);
  await firstTab.choose(save);
  assert.equal(firstTab.requests.length, 1);
  const [request] = firstTab.requests;
  assert.equal(request.url, 'https://nogon.example/search/api/add');
  assert.equal(request.method, 'POST');
  assert.equal(request.headers['Content-Type'], 'application/json');
  assert.equal(request.headers.Authorization, 'Bearer example-token');
  assert.equal(request.anonymous, true);
  assert.equal(request.redirect, 'error');
  assert.deepEqual(JSON.parse(request.data), {
    url: 'https://example.com/article',
    title: 'Article',
    text: 'An example article.',
    html: '<body>An example article.</body>',
  });
  assert.match(firstTab.messages.at(-1), /saved/i);

  const nextTab = tab(script, { storage });
  assert.deepEqual(nextTab.requests, []);
  await nextTab.choose(save);
  assert.equal(nextTab.requests[0].url, request.url);
  assert.equal(nextTab.requests[0].headers.Authorization, request.headers.Authorization);
});

test('a tokenless local server can decline a page under its indexing rules', async () => {
  const script = await readFile(bundle, 'utf8');
  const currentTab = tab(script, { answers: ['http://127.0.0.1:4433', ''], status: 406 });

  await currentTab.choose(save);

  const [request] = currentTab.requests;
  assert.equal(request.url, 'http://127.0.0.1:4433/api/add');
  assert.equal(request.headers.Authorization, undefined);
  assert.deepEqual(currentTab.messages, ['Nogon skipped this page under its indexing rules.']);
});

test('cancelling a server change keeps the saved connection and its token together', async () => {
  const script = await readFile(bundle, 'utf8');
  const currentTab = tab(script, {
    answers: ['https://nogon.example', 'first-token', 'https://other.example', null],
  });

  await currentTab.choose(configure);
  await currentTab.choose(configure);
  assert.deepEqual(currentTab.requests, []);
  await currentTab.choose(save);

  const [request] = currentTab.requests;
  assert.equal(request.url, 'https://nogon.example/api/add');
  assert.equal(request.headers.Authorization, 'Bearer first-token');
});

test('an address with embedded credentials is rejected before making a request', async () => {
  const script = await readFile(bundle, 'utf8');
  const currentTab = tab(script, { answers: ['https://user:password@nogon.example'] });

  await currentTab.choose(save);

  assert.deepEqual(currentTab.requests, []);
  assert.match(currentTab.messages.at(-1), /address without credentials/i);
});
