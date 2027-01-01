// lumencalc.html의 주요 흐름을 화면 없는 크롬에서 눌러 보는 검사 (build-apk.ps1이 빌드 전에 실행)
//   실행: node app/selfcheck.mjs   (Node 22 이상, 크롬 필요. 크롬 위치가 다르면 환경 변수 CHROME)
//   임시 프로필을 쓰므로 평소 쓰는 크롬 · 저장된 기록과는 상관없음
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

const HTML = path.join(import.meta.dirname, '..', 'lumencalc.html');
const CHROME = process.env.CHROME || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const server = http.createServer((q, r) => {
  if (q.url.startsWith('/lumencalc.html')) { r.writeHead(200, { 'content-type': 'text/html' }); r.end(fs.readFileSync(HTML)); return; }
  // 그림은 '울프 2nd 전용 1번만 새로 넣은' 상황의 것만 있고 나머지 그림 · 글꼴은 없음(대체 그림)
  const art = /\/(wolf_body|wolf_body2|wolf2_body)\.webp$/.test(q.url);
  r.writeHead(art ? 200 : 404, { 'content-type': 'image/svg+xml' });
  r.end(art ? '<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"/>' : '');
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const URL_ = `http://127.0.0.1:${server.address().port}/lumencalc.html`;
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'lumen-selfcheck-'));
const chrome = spawn(CHROME, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--no-first-run', 'about:blank'], { stdio: 'ignore' });
chrome.on('error', (e) => { console.error(`selfcheck: 크롬을 열 수 없음 (${e.message})`); process.exit(1); });

let port;
for (let k = 0; k < 80 && !port; k++) {
  await sleep(250);
  try { port = fs.readFileSync(path.join(profile, 'DevToolsActivePort'), 'utf8').split('\n')[0]; } catch { /* 아직 켜지는 중 */ }
}

async function openPage() {
  const target = await (await fetch(`http://127.0.0.1:${port}/json/new?about:blank`, { method: 'PUT' })).json();
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((r) => { ws.onopen = r; });
  const waiting = new Map(), errors = [];
  let id = 0;
  ws.onmessage = ({ data }) => {
    const m = JSON.parse(data);
    if (m.id) waiting.get(m.id)?.(m);
    else if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description);
  };
  const send = (method, params = {}) => new Promise((r) => { waiting.set(++id, r); ws.send(JSON.stringify({ id, method, params })); });
  const run = async (expression) => {
    const { result } = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description);
    return result.result.value;
  };
  await send('Runtime.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 800, height: 370, deviceScaleFactor: 1, mobile: true });
  await send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
  await send('Page.navigate', { url: URL_ });
  await sleep(800);
  await run(`Object.assign(window, {
    sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
    tap: (s) => { const e = document.querySelector(s); if (!e) throw new Error('없음: ' + s); e.click(); },
    text: (s) => document.querySelector(s).textContent,
    hold: async (s) => {
      document.querySelector(s).dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
      await sleep(1100);
      document.dispatchEvent(new PointerEvent('pointerup', { bubbles: true }));
      document.body.click(); // 손을 뗄 때 따라오는 클릭
    },
    play: (a, b) => { [a, b].forEach((c) => tap('#select .roster [data-v=' + c + ']')); tap('[data-a=start]'); },
    newGame: () => { tap('#tb-reselect'); tap('#tb-reselect'); },
    hp: () => text('#hp0') + '/' + text('#hp1'),
    // 전적 TXT를 고른 것처럼 → 확인 창이 열림
    pickFile: (rows) => pickText('#record', 'LUMENCOUNTER-DATA ' + JSON.stringify({ v: 2, type: 'record', rows, base: {} })),
    pickText: async (panel, txt) => {
      const open = HTMLInputElement.prototype.click;
      HTMLInputElement.prototype.click = () => {};
      tap(panel + ' [data-a=logimport]');
      HTMLInputElement.prototype.click = open;
      const inp = document.querySelector('input[type=file]'), d = new DataTransfer();
      d.items.add(new File([txt], 'a.txt'));
      inp.files = d.files;
      inp.dispatchEvent(new Event('change'));
      await sleep(150);
    },
    archived: () => JSON.parse(localStorage['lumencalc.v6']).logArchive.length,
    record: (me, opp) => {
      [['me', me], ['opp', opp]].forEach(([k, c]) => { tap('[data-a=recpick][data-v=' + k + ']'); tap('#recpick [data-v=' + c + ']'); });
      tap('[data-a=recadd][data-v=W]');
    },
  }); 0`);
  return { send, run, errors };
}

let failed = 0;
async function check(name, got, want) {
  try { assert.deepEqual(await got, want); console.log(`  ok   ${name}`); } catch (e) { failed++; console.log(`  FAIL ${name}\n${e.message}`); }
}

const guard = setTimeout(() => { console.error('selfcheck: 60초 안에 끝나지 않음'); chrome.kill(); process.exit(1); }, 60000);
try {
  const p = await openPage();
  await check('이어 누른 체력은 한 줄 · 되돌리기 한 번', p.run(`(async () => {
    play('nia', 'root');
    tap('[data-a=hp][data-p="0"][data-v="-500"]'); tap('[data-a=hp][data-p="0"][data-v="100"]');
    const after = hp();
    tap('#tb-undo');
    return [after, hp()];
  })()`), ['4600/5000', '5000/5000']);
  await check('FP + / − 와 되돌리기', p.run(`(() => {
    tap('[data-a=fp][data-p="0"][data-v="1"]'); tap('[data-a=fp][data-p="0"][data-v="1"]'); tap('[data-a=fp][data-p="1"][data-v="-1"]');
    const after = text('#fp0') + '/' + text('#fp1');
    tap('#tb-undo');
    return [after, text('#fp0') + '/' + text('#fp1')];
  })()`), ['+2/−1', '0/0']);
  await check('RECORD는 방금 한 게임으로 채움', p.run(`(async () => {
    tap('[data-a=hp][data-v="-500"]'); newGame();
    play('kiss', 'tao'); tap('[data-a=hp][data-v="-500"]'); newGame();
    tap('[data-a=record]');
    return [...document.querySelectorAll('#rvs .rchar b')].map((b) => b.textContent);
  })()`), ['키스', '타오']);
  await check('전적 합치기는 같은 판을 두 번 세지 않음 (정리한 뒤에도)', p.run(`(async () => {
    const rows = [1, 2, 3].map((d) => [1000 + d, '2026-12-0' + d, 'nia', 'root', 'W']);
    const load = async (r, last) => {
      await pickFile(r);
      const btns = [...document.querySelectorAll('[data-a=cfok]')];
      btns[last ? btns.length - 1 : 0].click();
      return text('#rtotal .tw');
    };
    const out = [await load(rows, false), await load(rows, true)];
    await hold('[data-hold=recclear]');
    out.push(await load(rows, true), await load([...rows, [1009, '2026-12-09', 'nia', 'root', 'L']], true));
    return out;
  })()`), ['3전 3승 0패', '3전 3승 0패', '3전 3승 0패', '4전 3승 1패']);

  await check('불러올 수 없는 전적 줄은 확인 창에서 알림', p.run(`(async () => {
    await pickFile([[1, '2026-12-20', 'newchar', 'root', 'W'], [2, '2026-12-20', 'nia', 'root', 'W']]);
    const t = text('#confirm p');
    tap('#confirm [data-a=cfno]');
    return [t.includes('파일: 기록 1개'), t.includes('기록 1개는 이 버전에서 읽을 수 없어')];
  })()`), [true, true]);

  const q = await openPage(); // 같은 저장소를 쓰는 두 번째 탭
  await check('두 탭에서 저장한 전적이 모두 남음', (async () => {
    await q.run(`tap('[data-a=record]'); record('nia', 'root'); 0`);
    await sleep(200);
    await p.run(`record('kiss', 'tao'); 0`);
    return p.run(`JSON.parse(localStorage['lumencalc.records.v1']).list.length`);
  })(), 3); // 합치기 검사에서 남은 1줄 + 2줄

  const at = (s) => q.run(`(() => { const r = document.querySelector('${s}').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
  // touchEnd의 목록 = 이번에 뗀 손가락 (비우면 남은 손가락 모두)
  const touch = async (type, touchPoints, ms = 60) => { await Promise.all([q.send('Input.dispatchTouchEvent', { type, touchPoints }), sleep(ms)]); }; // 화면이 처리할 때까지 기다림
  const HP1 = '[data-a=hp][data-p="0"][data-v="-500"]', HP2 = '[data-a=hp][data-p="1"][data-v="-500"]';
  await check('두 손가락 입력', (async () => {
    await q.send('Page.bringToFront');
    await q.run(`tap('[data-a=record]'); play('nia', 'root'); 0`);
    const a = { ...await at(HP1), id: 0 }, b = { ...await at(HP2), id: 1 };
    const rest = { ...await at('#side0 .plate'), id: 0 }, turn = { ...await at('#turnBtn'), id: 0 };
    const out = [];
    const next = async () => { await sleep(850); out.push(await q.run('hp()')); };
    await touch('touchStart', [a]); await touch('touchEnd', []); await next();                                     // 한 손가락: 한 번만
    await touch('touchStart', [a]); await touch('touchStart', [a, b]); await touch('touchEnd', [b]); await touch('touchEnd', []); await next(); // 동시에
    await touch('touchStart', [rest], 700); await touch('touchStart', [rest, b]); await touch('touchEnd', [rest]); await touch('touchEnd', []); await next(); // 1P 손가락이 놓인 채
    await touch('touchStart', [turn], 700); await touch('touchStart', [turn, b]); await touch('touchEnd', [turn]); await touch('touchEnd', []); await next(); // 길게 누른 뒤 떼는 건 탭이 아님
    return [...out, await q.run(`text('#turnNum')`)];
  })(), ['4500/5000', '4000/4500', '4000/4000', '4000/3500', '1']);
  await check('상대가 버튼을 눌러도 길게 누르기 · 1초 누르기는 이어짐', (async () => {
    await q.run(`tap('#turnBtn'); tap('#turnBtn'); 0`);
    const b = { ...await at(HP2), id: 1 }, out = [];
    for (const [s, ms] of [['#turnBtn', 600], ['#tb-reselect', 1100]]) {
      const x = { ...await at(s), id: 0 };
      await touch('touchStart', [x], 150); await touch('touchStart', [x, b]); await touch('touchEnd', [b], ms); await touch('touchEnd', [], 200);
      out.push(await q.run(`text('#turnNum') + ' ' + hp()`));
    }
    return out;
  })(), ['2 4000/3000', '1 5000/5000']);
  await check('아래 로그를 끌고 바로 누른 데미지', (async () => {
    await q.send('Emulation.setDeviceMetricsOverride', { width: 706, height: 661, deviceScaleFactor: 1, mobile: true });
    await sleep(500);
    const l = await at('#logdock .llist'), a = { ...await at(HP1), id: 0 }, b = { ...await at(HP2), id: 1 };
    const l0 = (k) => ({ x: l.x, y: l.y - k * 15, id: 0 });
    const drag = async () => { for (let k = 1; k <= 4; k++) await touch('touchMove', [l0(k)], 15); };
    const out = [];
    for (const gap of [40, 500]) {                                                                                 // 튕긴 직후 · 0.5초 뒤
      await touch('touchStart', [l0(0)], 20); await drag(); await touch('touchEnd', [], gap);
      await touch('touchStart', [a]); await touch('touchEnd', [], 900);
      out.push(await q.run('hp()'));
    }
    await touch('touchStart', [l0(0)], 20); await drag(); await touch('touchStart', [l0(4), b], 30);
    await touch('touchEnd', [l0(4)], 30); await touch('touchEnd', [], 900);                                       // 상대가 끄는 동안 누르기 시작
    out.push(await q.run('hp()'));
    await q.send('Emulation.setDeviceMetricsOverride', { width: 800, height: 370, deviceScaleFactor: 1, mobile: true });
    await sleep(500);
    return out;
  })(), ['4500/5000', '4000/5000', '4000/4500']);
  await check('두 사람이 동시에 캐릭터 고르기', (async () => {
    await q.run('newGame(); 0');
    const a = { ...await at('#select .roster [data-v=nia]'), id: 0 }, b = { ...await at('#select .roster [data-v=root]'), id: 1 };
    await touch('touchStart', [a], 30); await touch('touchStart', [a, b]); await touch('touchEnd', [a]); await touch('touchEnd', [], 200);
    const names = await q.run(`[...document.querySelectorAll('#select .fighter:not(.empty) .name')].map((e) => e.textContent)`);
    await q.run(`tap('[data-a=start]'); 0`);
    return names;
  })(), ['니아', '루트']);
  await check('두 탭에서 지난 게임 로그가 지워지거나 두 번 남지 않음', (async () => {
    await q.run(`tap('${HP1}'); sleep(600)`);
    const n = await q.run('archived()');
    const r = await openPage(); // 게임 도중 세 번째 탭을 열면 그 탭이 진행 중인 게임을 보관함
    await q.send('Page.bringToFront'); // 뒤에 있는 탭은 타이머가 느려짐
    await sleep(300);
    await q.run(`hold('#tb-reselect')`);
    await sleep(600);
    const m = await q.run('archived()');
    for (const t of [p, r]) await t.run(`dispatchEvent(new Event('pagehide')); 0`); // 옛 탭들이 닫히며 저장
    return [m - n, await q.run('archived()') - n];
  })(), [1, 1]);

  await check('다시 시작할 때 남은 경기 시간을 그대로 보관', q.run(`(async () => {
    tap('#clock'); await sleep(2200); tap('[data-a=hp][data-v="-500"]'); // 입력이 없는 게임은 보관하지 않음
    await hold('#tb-reselect'); await sleep(500);
    const left = JSON.parse(localStorage['lumencalc.v6']).logArchive.at(-1).snap.timerLeft;
    return left < 1797.5 && left > 1790;
  })()`), true);
  await check('2nd 그림: 제 것이 있으면 제 것, 없는 번호는 1st의 같은 번호', q.run(`(async () => {
    newGame();
    const src = () => document.querySelector('#select img[data-id=wolf2][data-kind=body]').getAttribute('src').split('/').pop();
    tap('#select .roster [data-v=wolf]'); tap('#select [data-a=variant]'); await sleep(300);
    const out = [src()];
    tap('[data-a=settings]'); tap('[data-a=stab][data-v=chars]'); tap('[data-a=artpop][data-id=wolf2][data-kind=body]'); tap('[data-a=artpick][data-set="2"]');
    await sleep(300);
    return [...out, src()];
  })()`), ['wolf2_body.webp', 'wolf_body2.webp']);
  await check('로그 11게임 내보내기 → 불러오기 → 이어하기 (턴이 깨진 파일은 이어하기 안 됨)', q.run(`(async () => {
    let txt = '';
    window.LumenNative = { saveText: (_, t) => { txt = t; } };
    for (let g = 1; g <= 11; g++) { newGame(); play('nia', 'root'); for (let k = 0; k < g; k++) tap('${HP1}'); }
    tap('[data-a=turn]');
    const was = hp();
    tap('#game [data-a=log]'); tap('#log [data-a=logexport]');
    delete window.LumenNative;
    const load = async (t) => { await pickText('#log', t); tap('#confirm [data-a=cfok]'); await hold('#log .ltab[data-v="9"]'); return !document.querySelector('#game').hidden; };
    const ok = [await load(txt), hp() === was, text('#game [data-a=turn]').trim()];
    tap('#game [data-a=log]');
    return [txt.includes('게임 11개'), JSON.parse(txt.split('LUMENCOUNTER-DATA ')[1]).games.length, ...ok, await load(txt.replaceAll('"turn":2', '"turn":"2"'))];
  })()`), [true, 11, true, true, 'TURN2', false]);
  await check('아래 로그: 폴드폰 · 태블릿은 늘, 일반 폰은 돌렸을 때만 · 보이면 비율 설정도 있음', (async () => {
    const out = {};
    for (const [name, width, height] of [['갤럭시 탭 16:10', 1280, 800], ['갤럭시 탭 5:3', 1007, 601], ['아이패드 미니', 1133, 744], ['아이패드 미니 사파리', 1133, 650], ['폴드', 749, 674],
      ['폰', 780, 360], ['폰 16:9', 640, 360], ['아이폰 SE 사파리 세로', 375, 553], ['폰 세로 + 키보드', 412, 500]]) {
      await q.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: true });
      await sleep(150);
      out[name] = await q.run(`(() => {
        if (document.querySelector('#settings').hidden) { tap('[data-a=settings]'); tap('[data-a=stab][data-v=settings]'); }
        const at = (r) => { tap('#settings [data-a=rot][data-set="' + r + '"]'); return +('split' in document.querySelector('.app').dataset) + '' + +!!document.querySelector('#settings [data-a=dock]'); };
        const r = at(90); return at(0) + ' ' + r;
      })()`);
    }
    await q.send('Emulation.setDeviceMetricsOverride', { width: 800, height: 370, deviceScaleFactor: 1, mobile: true });
    await sleep(150);
    return out; // [기본] [90°], 각각 아래 로그 · 설정
  })(), { '갤럭시 탭 16:10': '11 11', '갤럭시 탭 5:3': '11 11', '아이패드 미니': '11 11', '아이패드 미니 사파리': '11 11', '폴드': '11 11', '폰': '00 11', '폰 16:9': '00 11', '아이폰 SE 사파리 세로': '00 11', '폰 세로 + 키보드': '00 11' });
  await check('접기 · 펴기에 바로 반응 (신호를 놓쳐도) · 아래 로그 없음은 설정에서만', (async () => {
    const size = async (width, height) => { await q.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: true }); await sleep(300); };
    const dock = () => q.run(`!document.querySelector('#logdock').hidden`);
    await q.run(`tap('#settings [data-a=settings]'); newGame(); play('nia', 'root'); 0`);
    const out = [];
    await size(749, 674); out.push(await dock());
    await size(840, 360); out.push(await dock());
    await size(749, 674); out.push(await dock());
    await q.run(`delete document.querySelector('.app').dataset.split; document.querySelector('#logdock').hidden = true; dispatchEvent(new Event('resize')); sleep(200)`);
    out.push(await q.run(`document.querySelector('.app').dataset.split`));
    const taps = await q.run(`[1, 2, 3, 4].map(() => { tap('#logdock .llist'); return document.querySelector('.app').dataset.dock; }).join('')`);
    await q.run(`tap('[data-a=settings]'); tap('#settings [data-a=dock][data-set="3"]'); 0`);
    const off = [await dock(), await q.run(`document.querySelector('#game').clientHeight === document.querySelector('.app').clientHeight && [...document.querySelectorAll('#settings [data-a=dock]')].at(-1).textContent`)];
    await q.run(`tap('#settings [data-a=dock][data-set="0"]'); 0`);
    const on = await dock();
    await size(800, 370);
    return [...out, taps, ...off, on];
  })(), [true, false, true, 'sq', '1201', false, '없음', true]);
  await check('업데이트 노트 맨 위 = 지금 버전', q.run(`(() => {
    tap('[data-a=stab][data-v=about]'); tap('[data-a=notes]');
    return document.querySelector('.vnotes h4').firstChild.data === text('.about dd');
  })()`), true);
  await check('안드로이드 versionName = 업데이트 노트 맨 위', q.run(`text('.about dd')`),
    fs.readFileSync(path.join(import.meta.dirname, 'android', 'app', 'build.gradle'), 'utf8').match(/versionName\s*=?\s*"([^"]+)"/)[1]);
  await check('콘솔 오류 없음', [...p.errors, ...q.errors], []);
} catch (e) {
  failed++;
  console.error(e);
}
clearTimeout(guard);
chrome.kill();
server.close();
await sleep(500);
fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
console.log(failed ? `selfcheck: ${failed}개 실패` : 'selfcheck: 통과');
process.exit(failed ? 1 : 0);
