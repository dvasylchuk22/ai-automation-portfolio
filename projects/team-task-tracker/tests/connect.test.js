// Тест tools/connect.mjs: нічого реально не зберігає (--dry-run). Запуск: node tests/connect.test.js
const http = require('http');
const path = require('path');
const assert = require('assert');
const { spawn } = require('child_process');

const script = path.join(__dirname, '..', 'tools', 'connect.mjs');
let n = 0;

function run(args) {
  return new Promise(resolve => {
    const p = spawn(process.execPath, [script, ...args], { stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '', err = '';
    p.stdout.on('data', d => (out += d));
    p.stderr.on('data', d => (err += d));
    p.on('close', code => resolve({ code, out, err }));
  });
}

async function main() {
  const TOKEN = 'a'.repeat(40);
  const server = http.createServer((req, res) => {
    let b = '';
    req.on('data', d => (b += d));
    req.on('end', () => {
      const body = JSON.parse(b || '{}');
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(body.token === TOKEN ? { ok: true, tasks: [{}, {}] } : { ok: false, error: 'Невірний або відсутній token.' }));
    });
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const url = 'http://127.0.0.1:' + server.address().port + '/exec';
  const common = ['--allow-any-url', '--dry-run', '--url', url, '--user'];

  let r = await run([...common, 'тарас', '--token', TOKEN]);
  assert.strictEqual(r.code, 0, r.err);
  assert.ok(r.out.includes('працює'), r.out);
  assert.ok(r.out.includes('dry-run'), r.out);
  n++; console.log('ok  правильний токен: з\'єднання перевірено, dry-run нічого не зберігає');

  r = await run([...common, 'Тарас', '--token', 'b'.repeat(40)]);
  assert.notStrictEqual(r.code, 0);
  assert.ok(r.err.includes('token'), r.err);
  n++; console.log('ok  хибний токен: зрозуміла помилка');

  r = await run([...common, 'Василь', '--token', TOKEN]);
  assert.notStrictEqual(r.code, 0);
  assert.ok(r.err.includes('ім'), r.err);
  n++; console.log('ok  невідоме ім\'я відхиляється');

  r = await run(['--dry-run', '--url', 'https://example.com/x', '--token', TOKEN, '--user', 'Максим']);
  assert.notStrictEqual(r.code, 0);
  assert.ok(r.err.includes('script.google.com'), r.err);
  n++; console.log('ok  чужа адреса відхиляється');

  server.close();
  console.log('\n' + n + ' тестів connect пройшло');
}

main().catch(e => { console.error(e); process.exit(1); });
