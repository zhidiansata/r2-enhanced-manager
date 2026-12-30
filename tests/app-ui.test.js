'use strict';
/**
 * app-ui.test.js - 对 public/js/app.js 主界面流程的最小 jsdom 冒烟测试
 *
 * 之前所有测试都只加载 sigv4/s3/config，没有执行 app.js；这里用真实 index.html +
 * mock S3 覆盖：新建目录、保留目录拦截、上传/覆盖容量调账、移动/重命名含空子目录的文件夹、
 * 目标同名拒绝覆盖、删除源失败提示。
 */
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { File } = require('node:buffer');
const { JSDOM } = require('jsdom');
const { createMockS3 } = require('./mock-s3');

const ROOT = path.resolve(__dirname, '..');
const HTML = fs.readFileSync(path.join(ROOT, 'public/index.html'), 'utf8');
const SCRIPTS = ['sigv4.js', 's3.js', 'config.js', 'app.js'];
const CFG_ID = 'cfg-ui-test';

function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

async function waitFor(fn, label, timeout = 5000) {
  const start = Date.now();
  let lastErr = null;
  while (Date.now() - start < timeout) {
    try {
      if (await fn()) return;
    } catch (e) { lastErr = e; }
    await sleep(20);
  }
  throw new Error('waitFor 超时：' + label + (lastErr ? '（' + lastErr.message + '）' : ''));
}

function seedUsage(mock, totalBytes, objectCount) {
  mock.seed('_meta/usage.json', JSON.stringify({
    v: 1, totalBytes: totalBytes || 0, objectCount: objectCount || 0, updatedAt: Date.now()
  }));
}

/** 启动真实 index.html + app.js，连接 mock S3（配置写入 localStorage） */
function bootApp(mock) {
  const dom = new JSDOM(HTML, {
    runScripts: 'outside-only',
    pretendToBeVisual: true,
    url: 'https://example.pages.dev'
  });
  const w = dom.window;
  w.fetch = (url, init) => fetch(url, init);
  w.Headers = Headers;
  w.Request = Request;
  w.Response = Response;
  w.Blob = Blob;
  if (!w.TextEncoder) w.TextEncoder = TextEncoder;
  if (!w.TextDecoder) w.TextDecoder = TextDecoder;
  Object.defineProperty(w, 'crypto', { value: crypto, configurable: true, writable: true });
  if (!w.URL) w.URL = URL;
  if (!w.URLSearchParams) w.URLSearchParams = URLSearchParams;
  w.console = console;
  w.confirm = () => true;

  w.localStorage.setItem('r2em.configs.v1', JSON.stringify([{
    id: CFG_ID,
    name: 'UI 测试桶',
    accessKeyId: 'AKIAIOSFODNN7EXAMPLE',
    secretAccessKey: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY',
    endpoint: mock.endpoint,
    bucket: mock.bucket,
    publicUrl: '',
    customDomain: '',
    capacityGB: ''
  }]));
  w.localStorage.setItem('r2em.activeId.v1', CFG_ID);

  for (const f of SCRIPTS) {
    if (f === 'app.js') {
      // jsdom 没有可用的 XHR 上传实现：小文件上传改走 S3Client.put（fetch），
      // 仍由 app.js 的 uploadEntries / 容量调账 / 目录刷新逻辑完整驱动
      w.S3Client.prototype.putWithProgress = function (key, body, extra, onProgress) {
        if (onProgress) onProgress({ loaded: 0, total: body && body.size || 0, percent: 100 });
        return this.put(key, body, extra);
      };
    }
    w.eval(fs.readFileSync(path.join(ROOT, 'public/js', f), 'utf8'));
  }
  return { dom, w };
}

async function bootReady(mock) {
  const ctx = bootApp(mock);
  await waitFor(() => ctx.w.document.getElementById('viewFiles').hidden === false &&
    ctx.w.document.getElementById('capText').textContent.indexOf('已用') !== -1, '应用启动完成');
  return ctx;
}

function click(w, el) {
  el.dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
}

function act(w, name, action) {
  const row = w.document.querySelector('tr[data-name="' + name + '"]');
  assert.ok(row, '应存在行 ' + name);
  const btn = row.querySelector('[data-act="' + action + '"]');
  assert.ok(btn, '行 ' + name + ' 应有操作 ' + action);
  click(w, btn);
}

function uploadFile(w, name, content) {
  const file = new File([content], name, { type: 'text/plain' });
  const input = w.document.getElementById('fileInput');
  Object.defineProperty(input, 'files', { value: [file], configurable: true });
  input.dispatchEvent(new w.Event('change', { bubbles: true }));
}

function stopCtx(ctx, mock) {
  try { ctx.dom.window.close(); } catch (e) { /* ignore */ }
  return mock.stop();
}

test('UI 冒烟：新建目录成功，根目录 _meta 被拒绝；CORS 示例由统一常量渲染', async () => {
  const mock = createMockS3();
  await mock.start();
  seedUsage(mock, 0, 0);
  const ctx = await bootReady(mock);
  const { w } = ctx;
  try {
    assert.match(w.document.getElementById('corsExample').textContent, /"AllowedOrigins": \["\*"\]/);

    w.prompt = () => 'newdir';
    click(w, w.document.getElementById('btnMkdir'));
    await waitFor(() => mock.store.has('newdir/'), '新建文件夹 newdir/');

    w.prompt = () => '_meta';
    click(w, w.document.getElementById('btnMkdir'));
    await waitFor(() => w.document.getElementById('toast').textContent.indexOf('保留目录') !== -1, '_meta 被拒绝提示');
    assert.strictEqual(mock.store.has('_meta/'), false, '根目录不得创建保留目录 _meta');
  } finally {
    await stopCtx(ctx, mock);
  }
});

test('UI 冒烟：上传文件，并把含空子目录的文件夹移动到目标目录', async () => {
  const mock = createMockS3();
  await mock.start();
  seedUsage(mock, 0, 0);
  await mock.client.mkdir('src');
  await mock.client.mkdir('src/empty');
  await mock.client.mkdir('dest');
  const ctx = await bootReady(mock);
  const { w } = ctx;
  try {
    await waitFor(() => w.document.querySelector('tr[data-name="src/"]'), '列出 src/ 目录');

    uploadFile(w, 'up.txt', 'hello world');
    await waitFor(() => mock.store.has('up.txt'), '上传 up.txt');
    assert.strictEqual(Buffer.from(mock.store.get('up.txt').data).toString('utf8'), 'hello world');

    // 通过移动选择器把 src/ 移到 dest/
    act(w, 'src/', 'move');
    await waitFor(() => w.document.querySelector('#moveFolders .move-folder[data-dir="dest/"]'), '移动选择器列出 dest/');
    click(w, w.document.querySelector('#moveFolders .move-folder[data-dir="dest/"]'));
    await waitFor(() => w.document.getElementById('moveGo').disabled === false, '移到此处按钮可用');
    click(w, w.document.getElementById('moveGo'));

    await waitFor(() => !mock.store.has('src/') && mock.store.has('dest/src/') &&
      mock.store.has('dest/src/empty/') && mock.store.has('up.txt'), '整棵子树（含空子目录）移动完成');
    assert.strictEqual(mock.store.has('src/empty/'), false, '旧空子目录标记已删除');
  } finally {
    await stopCtx(ctx, mock);
  }
});

test('UI 冒烟：重命名文件夹时复制空子目录，删除源失败会明确提示（不静默）', async () => {
  const mock = createMockS3();
  await mock.start();
  seedUsage(mock, 1, 1);
  await mock.client.mkdir('old');
  await mock.client.mkdir('old/empty');
  await mock.client.put('old/a.txt', 'A');
  const ctx = await bootReady(mock);
  const { w } = ctx;
  try {
    await waitFor(() => w.document.querySelector('tr[data-name="old/"]'), '列出 old/');
    const origRemove = w.S3Client.prototype.remove;
    w.S3Client.prototype.remove = async function (keys, onProgress) {
      const failKeys = keys.filter((k) => String(k).indexOf('old/') === 0);
      const doneKeys = keys.filter((k) => String(k).indexOf('old/') !== 0);
      const res = doneKeys.length
        ? await origRemove.call(this, doneKeys, onProgress)
        : { deleted: [], failed: [] };
      return {
        deleted: res.deleted || [],
        failed: (res.failed || []).concat(failKeys.map((k) => ({ key: k, code: 'AccessDenied', message: 'mock deny' })))
      };
    };
    w.prompt = () => 'renamed';
    act(w, 'old/', 'rename');
    await waitFor(() => w.document.getElementById('toast').textContent.indexOf('删除旧文件夹失败') !== -1, '删除源失败提示');
    assert.ok(mock.store.has('renamed/'), '新文件夹标记存在');
    assert.ok(mock.store.has('renamed/empty/'), '空子目录标记被复制到新名字');
    assert.ok(mock.store.has('renamed/a.txt'), '文件被复制到新名字');
    assert.ok(mock.store.has('old/a.txt'), '删除源失败时旧文件仍保留，未被误报为成功');
  } finally {
    await stopCtx(ctx, mock);
  }
});

test('UI 冒烟：重命名目标已存在时拒绝覆盖，两个文件内容都不变', async () => {
  const mock = createMockS3();
  await mock.start();
  seedUsage(mock, 2, 2);
  await mock.client.put('a.txt', 'AAA');
  await mock.client.put('b.txt', 'BBB');
  const ctx = await bootReady(mock);
  const { w } = ctx;
  try {
    await waitFor(() => w.document.querySelector('tr[data-name="a.txt"]'), '列出 a.txt');
    w.prompt = () => 'b.txt';
    act(w, 'a.txt', 'rename');
    await waitFor(() => w.document.getElementById('toast').textContent.indexOf('已存在同名文件') !== -1, '拒绝覆盖提示');
    assert.strictEqual(Buffer.from(mock.store.get('a.txt').data).toString('utf8'), 'AAA');
    assert.strictEqual(Buffer.from(mock.store.get('b.txt').data).toString('utf8'), 'BBB');
  } finally {
    await stopCtx(ctx, mock);
  }
});

test('UI 冒烟：覆盖上传按「新大小 - 旧大小」调整容量，对象数不增加', async () => {
  const mock = createMockS3();
  await mock.start();
  await mock.client.put('ow.txt', 'x'.repeat(100));
  seedUsage(mock, 100, 1);
  const ctx = await bootReady(mock);
  const { w } = ctx;
  try {
    await waitFor(() => w.document.querySelector('tr[data-name="ow.txt"]'), '列出 ow.txt');
    uploadFile(w, 'ow.txt', 'hello');
    await waitFor(() => {
      const o = mock.store.get('_meta/usage.json');
      if (!o) return false;
      const rec = JSON.parse(Buffer.from(o.data).toString('utf8'));
      return rec.totalBytes === 5 && rec.objectCount === 1;
    }, '容量记录更新为 totalBytes=5 objectCount=1');
    assert.strictEqual(Buffer.from(mock.store.get('ow.txt').data).toString('utf8'), 'hello');
  } finally {
    await stopCtx(ctx, mock);
  }
});
