// Development only. Run with Playwright available via node_modules or NODE_PATH.
import { createRequire } from 'node:module';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import assert from 'node:assert/strict';

const engine = process.env.JVM_BROWSER || 'chromium';
const playwright = createRequire(import.meta.url)('playwright');
const base = process.env.JVM_URL || new URL('../index.html', import.meta.url).href;
const dir = resolve(process.env.JVM_REPORT || 'output/playwright');
const args = process.argv.slice(2);
const steps = args.filter(a => !a.startsWith('--')).map(Number);
for (const arg of args) assert.ok(['--links','--layout','--flows'].includes(arg) ||
  (/^\d+$/.test(arg) && +arg < 352), 'Unknown option or step: ' + arg);
const all = !args.length;
const links = all || steps.length || args.includes('--links');
assert.ok(['chromium','firefox','webkit'].includes(engine));
const browser = await playwright[engine].launch();
const failures = [];
const desktop = { width: 1440, height: 900 };
const page = await browser.newPage({ viewport: desktop, reducedMotion: 'reduce' });
page.on('pageerror', e => failures.push({ error: e.message, url: page.url() }));
async function check(label, body) {
  try {
    await body();
  } catch (e) {
    const info = await page.evaluate(() => ({
      step: window.JVM?.state?.no, width: innerWidth, height: innerHeight,
      panels: [...document.querySelectorAll('#view .panel')].map(p => [p.id, p.clientWidth, p.clientHeight])
    }));
    const failure = { label, ...info, error: e.message.slice(0, 450) };
    if (failures.length < 8) {
      mkdirSync(dir, { recursive: true });
      failure.image = resolve(dir, label + '.png');
      await page.screenshot({ path: failure.image });
    }
    failures.push(failure);
  }
}
async function load(n) {
  // Navigation between two hashes on the same document would miss boot bugs.
  await page.goto('about:blank');
  await page.goto(base + '#step=' + n);
}
function inspect() {
  const s = JVM.state, tabs = JVM.ui.tabs;
  const visible = Object.keys(tabs.views).filter(id => tabs.views[id].getClientRects().length);
  const selected = document.querySelector('[data-view].on')?.dataset.view;
  return {
    no: s.no, visible, selected, target: s.focus || tabs.fallback(s),
    error: document.querySelector('#code .err')?.textContent || '',
    state: JSON.stringify([s.pc, s.threads, s.heap, s.mt, s.term, s.evidence, s.what, s.next]),
  };
}
function panel(s, n) {
  assert.equal(s.no, n);
  assert.deepEqual(s.visible, [s.target]);
  assert.equal(s.selected, s.target);
  assert.equal(s.error, '');
}
const go = n => page.evaluate(n => JVM.player.goto(n), n);

const sizes = [[900,500], [1152,720], [1024,576], [1280,720], [1366,768], [1440,900], [1920,1080], [1200,800], [1024,768]];
async function layout() {
  await load(0);
  for (const [width,height] of sizes) {
    await page.setViewportSize({ width, height });
    const result = await page.evaluate(() => {
      const bad = { next: [], controls: [], view: [], phase: [], hint: [], code: [], row: [], thread: [] };
      const q = sel => document.querySelector(sel);
      const rect = el => el.getBoundingClientRect();
      const seen = (el,box) => {
        const r = rect(el), b = rect(box);
        return r.height && r.width && r.top >= b.top - 1 && r.bottom <= b.bottom + 1 &&
          r.left >= b.left - 1 && r.right <= b.right + 1;
      };
      const metrics = {};
      for (let n=0; n<JVM.STEPS.length; n++) {
        JVM.player.goto(n);
        const note = q('#note'), next = q('#note .next');
        if (!next || !seen(next, note) || next.scrollWidth > note.clientWidth) bad.next.push(n);
        if ([...document.querySelectorAll('#controls > *, .colswitch button, [data-view]')]
            .some(el => !seen(el, document.body))) bad.controls.push(n);
        if (!seen(q('#phase-tabs .on'), q('#phase-tabs'))) bad.phase.push(n);
        if (q('#view').clientHeight < 120 || q('#code').clientHeight < 100) bad.view.push(n);
        const hint = q('#statusbar .view');
        if (!hint || hint.scrollWidth > hint.clientWidth + 1 || !seen(hint, document.body)) bad.hint.push(n);
        if (q('#code .err')) bad.code.push(n);
        if (JVM.state.src.kind === 'byte' &&
            q('#code .byte .row.cur .ln')?.textContent !== String(JVM.state.src.bci)) bad.code.push(n);
        for (const row of document.querySelectorAll('#code .row.cur')) {
          const col = row.closest('.col'), header = col.querySelector('.colhead');
          if (rect(row).top < rect(header).bottom - 1 || rect(row).bottom > rect(col).bottom + 1)
            bad.row.push(n);
        }
        if (n===247) {
          const cols = [...document.querySelectorAll('.jcols.side .jcol')];
          metrics.widths = cols.map(c => c.clientWidth);
          for (const c of cols) {
            for(const sel of ['.jthead','.jpc','.frame.cur .fh']) {
              const el = c.querySelector(sel);
              if (!el || el.scrollWidth > el.clientWidth+1 || el.scrollHeight > el.clientHeight+1 ||
                  !seen(el,q('.jpriv'))) bad.thread.push(sel);
            }
          }
          if (cols.length !== 3) bad.thread.push('count');
        }
        if (n===26) {
          const box = q('.maps-scroll');
          metrics.maps = [box.clientHeight, box.scrollHeight];
        }
      }
      return { bad, metrics };
    });
    const counts = Object.fromEntries(Object.entries(result.bad).map(([k,v]) => [k,v.length]));
    console.log(width + 'x' + height, JSON.stringify(counts), JSON.stringify(result.metrics));
    for (const [key,values] of Object.entries(result.bad)) {
      if (!values.length) continue;
      await go(key==='thread' ? 247 : values[0]);
      await check(key+'-'+width+'x'+height, () => assert.fail(JSON.stringify(values.slice(0,24))));
    }
  }
  await page.setViewportSize(desktop);
}

async function flows() {
  await page.setViewportSize(desktop);
  await load(0);
  await check('phase-anchors', async () => {
    const targets = await page.evaluate(() => JVM.STEPS.filter(f=>f.anchor).map(f=>[f.scene,f.no]));
    assert.equal(targets.length,18);
    for (const [scene,n] of targets) {
      await page.evaluate(({scene,n}) => {
        if (JVM.state.scene !== scene) JVM.player.gotoScene(scene);
        const i = JVM.scenePhases(scene).findIndex(p => p.key === JVM.STEPS[n].phase);
        document.getElementById('phase-tabs').children[i].click();
      }, {scene,n});
      panel(await page.evaluate(inspect),n);
      assert.ok(await page.evaluate(() =>
        JSON.stringify(JVM.state) === JSON.stringify(JVM.snapshot(JVM.STEPS[JVM.state.no]))));
    }
  });
  await load(92);
  await check('note-and-navigation', async () => {
    await page.locator('#note summary').click();
    await page.evaluate(() => { document.querySelector('#note').scrollTop = 40; });
    await page.locator('[data-mode=byte]').click();
    assert.ok(await page.evaluate(() => document.querySelector('#note').scrollTop > 0));
    await go(93);
    assert.equal(await page.evaluate(() => document.querySelector('#note').scrollTop),0);
    await page.locator('[data-mode=side]').click();
    await page.goBack();
    await page.waitForFunction(() => JVM.state.no === 92, null, {timeout:2000});
    panel(await page.evaluate(inspect),92);
    await page.goForward();
    await page.waitForFunction(() => JVM.state.no === 93, null, {timeout:2000});
    panel(await page.evaluate(inspect),93);
  });
  await load(101);
  await check('motion-preference', async () => {
    await go(102);
    assert.equal(await page.evaluate(() => JVM.ui.term.timer), null);
    assert.equal(await page.locator('.term-grid .cur').count(),1);
    await page.emulateMedia({reducedMotion:'no-preference'});
    await go(89);
    await go(92);
    assert.equal(await page.locator('.orow.push, .orow.pop').count(),0);
    await go(91);
    assert.equal(await page.locator('.orow.push, .orow.pop').count(),0);
    await page.evaluate(() => {
      JVM.player.els.speed.click();
      JVM.player.els.speed.click();
    });
    await go(92);
    assert.equal(await page.locator('.orow.push, .orow.pop').count(),0);
    await go(101);
    await go(102);
    assert.equal(await page.evaluate(() => JVM.ui.term.timer),null);
    await page.emulateMedia({reducedMotion:'reduce'});
  });
  for (const n of [23,26,34,30,316,290]) {
    await page.setViewportSize(desktop);
    await load(n-1);
    await check('arc-' + n, async () => {
      await go(n);
      if ([30,316].includes(n)) await page.locator('[data-view=maps]').click();
      const measure = () => page.evaluate(() => {
        const box = document.querySelector('.maps-scroll'), svg = box.querySelector('svg');
        return [box.clientWidth,box.scrollHeight,svg?.clientWidth,svg?.clientHeight,
          svg?.querySelector('path').getAttribute('d'),svg?.textContent];
      });
      const [width,height,w,h,d,label] = await measure();
      assert.ok(width > 100 && height < 5000 && width === w && h > 0 && /^M \d/.test(d),
        JSON.stringify([width,height,w,h,d]));
      if (n===290) assert.match(label,/尚未映射/);
      if (n===26) assert.match(label,/窗口外/);
      await page.setViewportSize({width:1366,height:768});
      await page.waitForFunction(() => document.querySelector('.maps-scroll').clientWidth ===
        document.querySelector('.maps-scroll svg')?.clientWidth, null, {timeout:1200});
      assert.notEqual((await measure())[0], width);
      await page.setViewportSize(desktop);
    });
  }
  await load(92);
  await check('evidence', async () => {
    for (const entry of ['e','#controls .btn:last-of-type','.evjump']) {
      if (entry==='e') await page.keyboard.press('e');
      else if (entry.startsWith('#controls')) await page.evaluate(() => JVM.player.els.ev.click());
      else await page.locator(entry).click();
      assert.ok(await page.locator('#view-term .evidence.open .ev-body').isVisible());
      await go(93);
      assert.equal(await page.evaluate(() => JVM.ui.tabs.current), 'term');
      await page.keyboard.press('e');
      assert.equal(await page.evaluate(() => JVM.ui.tabs.current), 'jvm');
      await go(92);
    }
  });
  await check('pin', async () => {
    await page.evaluate(() => JVM.player.els.follow.click());
    await go(102);
    assert.equal(await page.evaluate(() => JVM.ui.tabs.current), 'jvm');
    assert.equal(await page.locator('[data-view=term].unread').count(), 1);
    await page.locator('[data-view=term]').click();
    assert.equal(await page.locator('[data-view=term].unread').count(), 0);
    await page.evaluate(() => JVM.player.els.follow.click());
    await page.locator('[data-view=maps]').click();
    for (let i=0; i<8; i++) await go(103+i);
    assert.equal(await page.evaluate(() => JVM.ui.tabs.current), 'maps');
    await go(111);
    assert.equal(await page.evaluate(() => JVM.ui.tabs.current), 'jvm');
  });
  await check('resize-code', async () => {
    for (const [n, width, height] of [[247,390,844], [165,1920,1080]]) {
      await page.setViewportSize({width,height});
      await load(n);
      await page.setViewportSize({width:1024,height:576});
      await page.waitForFunction(n => {
        const col = document.querySelector('#code .byte');
        const row = col.querySelector('.row.cur').getBoundingClientRect();
        return JVM.state.no === n && row.top >= col.querySelector('.colhead').getBoundingClientRect().bottom - 1 &&
          row.bottom <= col.getBoundingClientRect().bottom + 1;
      }, n, {timeout:1500});
    }
    const col = page.locator('#code .byte');
    assert.ok(await col.evaluate(el => el.scrollTop > 0));
    await col.evaluate(el => { el.scrollTop = 0; });
    await page.setViewportSize({width:1024,height:550});
    await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(() => done()))));
    assert.equal(await col.evaluate(el => el.scrollTop),0);
    assert.equal(await page.evaluate(() => JVM.state.no),165);
  });
  await check('mobile', async () => {
    await page.setViewportSize({width:390,height:844});
    assert.ok(await page.locator('#small-screen').isVisible());
    assert.equal(await page.locator('#step-link').inputValue(), page.url());
    await page.setViewportSize(desktop);
  });
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await load(89);
  for (const [n, cls, count] of [[90,'pop',1], [92,'push',1], [247,'push',1]]) {
    await check('stack-' + n, async () => {
      const result = await page.evaluate(({n,cls}) => {
        JVM.player.goto(n-1);
        JVM.player.goto(n);
        return [...document.querySelectorAll('.orow.'+cls+', .topv.'+cls)].map(el => el.textContent);
      }, {n,cls});
      assert.equal(result.length,count, JSON.stringify(result));
      if (n===92) assert.match(result[0],/String/);
      if (n===247) {
        const top = page.locator('.frame.cur .fh .topv.push');
        // The entering value starts 6 px below its final position.
        const fits = await top.evaluate(async el => {
          await Promise.all(el.getAnimations().map(animation => animation.finished));
          const header = el.closest('.fh');
          return header.scrollHeight <= header.clientHeight + 1 && header.scrollWidth <= header.clientWidth + 1;
        });
        assert.ok(fits, 'thread header clips the new operand after the push animation');
      }
    });
  }
  for (const n of [102,350]) {
    await check('cursor-' + n, async () => {
      await go(n-1);
      await go(n);
      await page.waitForFunction(() => !JVM.ui.term.timer);
      assert.equal(await page.locator('.term-grid .cur').count(),1);
    });
  }
  await page.emulateMedia({reducedMotion:'reduce'});
  await load(92);
  await check('keyboard', async () => {
    await page.keyboard.press('ArrowLeft');
    assert.equal(await page.evaluate(() => JVM.state.no),91);
    await page.keyboard.press('ArrowRight');
    await page.reload();
    panel(await page.evaluate(inspect),92);
    await page.keyboard.press('[');
    assert.equal(await page.evaluate(() => JVM.state.no),46);
    await page.keyboard.press(']');
    assert.equal(await page.evaluate(() => JVM.state.no),68);
    await page.evaluate(() => JVM.player.els.speed.focus());
    await page.keyboard.press('Space');
    assert.equal(await page.evaluate(() => JVM.player.speed),2);
    assert.equal(await page.evaluate(() => JVM.player.playing),false);
    await page.keyboard.press('Space');
    assert.equal(await page.evaluate(() => JVM.player.speed),4);
    await page.evaluate(() => {document.activeElement.blur(); JVM.player.els.play.click();});
    await page.keyboard.press('Space');
    assert.equal(await page.evaluate(() => JVM.player.playing),false);
  });
  for (const n of [109,197,279,351]) {
    await check('end-' + n, async () => {
      await go(n-1);
      await page.evaluate(() => JVM.player.els.play.click());
      await page.waitForFunction(() => !JVM.player.playing, null, { timeout:3000 });
      assert.equal(await page.evaluate(() => JVM.state.no), n);
      assert.match(await page.evaluate(() => JVM.player.els.play.textContent), /重播/);
      assert.match(await page.locator('.term-meta').textContent(), /已退出|演示结束/);
      await page.evaluate(() => JVM.player.els.play.click());
      assert.equal(await page.evaluate(() => JVM.state.no === JVM.sceneRange(JVM.state.scene).from),true);
      await page.evaluate(() => JVM.player.pause());
    });
  }
}

try {
  page.setDefaultTimeout(5000);
  page.setDefaultNavigationTimeout(60000);
  console.log(engine, browser.version(), base.split(':')[0], desktop);
  await load(0);
  const count = await page.evaluate(() => JVM.STEPS.length);
  assert.equal(count, 352);
  const list = !links ? [] : steps.length ? steps : Array.from({ length: count }, (_, i) => i);
  for (const n of list) {
    await load(n);
    const direct = await page.evaluate(inspect);
    await check('direct-' + n, () => panel(direct, n));
    await go(0);
    await go(n);
    await check('jump-' + n, async () => {
      const jumped = await page.evaluate(inspect);
      panel(jumped, n);
      assert.equal(jumped.state, direct.state);
    });
    await go(n ? n - 1 : 1);
    await go(n);
    await check('return-' + n, async () => {
      const back = await page.evaluate(inspect);
      panel(back, n);
      assert.equal(back.state, direct.state);
    });
  }
  if (links) console.log('direct / jump / return', list.length, 'each');
  if (all || args.includes('--layout')) await layout();
  if (all || args.includes('--flows')) await flows();
  if (process.env.JVM_SHOTS) {
    const out = resolve(process.env.JVM_SHOTS);
    mkdirSync(out, { recursive:true });
    await page.setViewportSize(desktop);
    await page.emulateMedia({reducedMotion:'reduce'});
    for (const n of [26,244,247]) {
      await load(n);
      panel(await page.evaluate(inspect), n);
      await page.screenshot({path:resolve(out, 'step-'+n+'-fixed.png')});
    }
  }
} catch (error) {
  failures.push({ label: 'browser', url: page.url(), error: error.message });
} finally {
  await browser.close();
  if (failures.length) {
    mkdirSync(dir, { recursive: true });
    writeFileSync(resolve(dir, 'failures.json'), JSON.stringify(failures, null, 2));
    console.error(failures.length, 'failures', failures.slice(0, 3));
    process.exitCode = 1;
  } else console.log('0 failures');
}
