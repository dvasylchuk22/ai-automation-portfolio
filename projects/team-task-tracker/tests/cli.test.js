// Тест помічника tools/thinklab.mjs проти локального фейкового API. Запуск: node tests/cli.test.js
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');
const { spawn } = require('child_process');

const script = path.join(__dirname, '..', 'tools', 'thinklab.mjs');
let n = 0;

function run(args, env, port) {
  return new Promise(resolve => {
    const p = spawn(process.execPath, [script, ...args], {
      env: Object.assign({}, process.env, { THINKLAB_API_URL: 'http://127.0.0.1:' + port + '/exec', THINKLAB_API_TOKEN: 'tok', THINKLAB_USER: 'Максим' }, env),
      cwd: os.tmpdir()
    });
    let out = '', err = '';
    p.stdout.on('data', d => (out += d));
    p.stderr.on('data', d => (err += d));
    p.on('close', code => resolve({ code, out, err }));
  });
}

async function main() {
  let last = null;
  const server = http.createServer((req, res) => {
    let b = '';
    req.on('data', d => (b += d));
    req.on('end', () => {
      if (req.url === '/exec') { res.writeHead(302, { Location: '/final' }); return res.end(); }
      last = JSON.parse(b || '{}');
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: last.action !== 'bad', echo: last.action }));
    });
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;

  // fetch слідує 302: POST -> GET /final, тому фейковий сервер має приймати і GET на /final з тілом порожнім.
  // Для перевірки тіла підміняємо URL одразу на /final.
  async function call(args, env) { return run(args, Object.assign({ THINKLAB_API_URL: 'http://127.0.0.1:' + port + '/final' }, env || {}), port); }

  let r = await call(['add', '--task', 'Зробити X', '--assignee', 'Марта', '--deadline', '13.10.2026 18:00']);
  assert.strictEqual(r.code, 0, r.err);
  assert.strictEqual(last.action, 'add');
  assert.strictEqual(last.task, 'Зробити X');
  assert.strictEqual(last.by, 'Максим'); // з THINKLAB_USER
  assert.strictEqual(last.token, 'tok');
  n++; console.log('ok  add: поля, by з середовища, токен, кирилиця');

  const file = path.join(os.tmpdir(), 'агенда день 1.docx');
  fs.writeFileSync(file, 'hello');
  r = await call(['complete', '--id', 'TL-0001', '--result', 'Готово', '--file', file, '--by', 'Марта']);
  assert.strictEqual(r.code, 0, r.err);
  assert.strictEqual(last.filename, 'агенда день 1.docx');
  assert.strictEqual(Buffer.from(last.contentBase64, 'base64').toString(), 'hello');
  assert.strictEqual(last.by, 'Марта');
  assert.ok(last.mimeType.indexOf('wordprocessingml') !== -1);
  n++; console.log('ok  complete з файлом: base64, ім\'я, mime');

  r = await call(['attach', '--id', 'TL-0001', '--file', file, '--toKnowledgeBase', 'true', '--category', 'Агенди']);
  assert.strictEqual(last.toKnowledgeBase, true);
  n++; console.log('ok  attach: булеві значення');

  r = await call(['bad']);
  assert.notStrictEqual(r.code, 0);
  n++; console.log('ok  невідома дія -> помилка');

  r = await call(['list'], { THINKLAB_API_TOKEN: '' });
  assert.notStrictEqual(r.code, 0);
  assert.ok(r.err.indexOf('THINKLAB_API_TOKEN') !== -1);
  n++; console.log('ok  без токена -> зрозуміла помилка');

  fs.unlinkSync(file);
  server.close();
  console.log('\n' + n + ' тестів CLI пройшло');
}

main().catch(e => { console.error(e); process.exit(1); });
