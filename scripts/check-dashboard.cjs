#!/usr/bin/env node
// Is the public carbon-market dashboard up to date? Runs in the cloud, so it still works when the publishing PC is off.
//   node scripts/check-dashboard.cjs [--now 2026-12-15T13:05] [--page saved.html]
// Prints one line per market. "ALERT: ..." (exit 2) only in the 12-16 KST run, so the owner hears about it once a day.
// Dates only: prices are never judged, filled in or guessed here.
'use strict';
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const PAGES = ['https://raw.githubusercontent.com/inng-ci/carbon-market-dashboard/main/index.html',
  'https://inng-ci.github.io/carbon-market-dashboard/'];
// Days after the session by which the page must show it (judged at noon KST).
const LAG = { KAU: 1, CEA: 1, EUA: 1, UKA: 1, NZU: 2, ACCU: 2 };
const CLOSED = {
  KAU: ['2026-12-25', '2026-12-31', '2027-01-01'], CEA: ['2027-01-01'],
  EUA: ['2026-12-24', '2026-12-25', '2026-12-31', '2027-01-01'], UKA: ['2026-12-25', '2026-12-28', '2027-01-01'],
  NZU: ['2026-12-25', '2026-12-28', '2027-01-01'], ACCU: ['2026-12-25', '2026-12-28', '2027-01-01'],
};
const CALENDAR_UNTIL = '2026-12-31'; // reviewed holiday dates end here
const DEC26_LAST = '2026-12-14';

const arg = (k) => { const i = process.argv.indexOf(k); return i < 0 ? null : process.argv[i + 1]; };
const kst = arg('--now') ? new Date(arg('--now') + ':00Z') : new Date(Date.now() + 9 * 3600e3); // UTC fields hold KST
const iso = (d) => d.toISOString().slice(0, 10);
const back = (day, n) => iso(new Date(Date.parse(day) - n * 864e5));

function expected(market) {
  let day = back(iso(kst), LAG[market] + (kst.getUTCHours() < 12 ? 1 : 0));
  while ([0, 6].includes(new Date(day).getUTCDay()) || CLOSED[market].includes(day)) day = back(day, 1);
  return day;
}

function readPage() {
  if (arg('--page')) return fs.readFileSync(arg('--page'), 'utf8');
  let last;
  for (const url of PAGES) {
    try { return execFileSync('curl', ['-sSL', '--fail', '-m', '60', url], { encoding: 'utf8', maxBuffer: 30e6 }); } catch (e) { last = e; }
  }
  throw last;
}

// Latest good capture date per market in this repository, to tell "not collected" from "collected but not published".
function captured() {
  const out = {};
  const dir = path.join(ROOT, 'market-captures');
  for (const d of fs.readdirSync(dir).filter((x) => /^\d{4}-\d\d-\d\d$/.test(x)).sort().slice(-10)) {
    for (const f of fs.readdirSync(path.join(dir, d)).filter((x) => /^capture_.*\.json$/.test(x))) {
      let doc; try { doc = JSON.parse(fs.readFileSync(path.join(dir, d, f), 'utf8')); } catch { continue; }
      for (const [k, m] of Object.entries(doc.markets || {})) {
        if (m.status === 'OK' && m.trade_date) (out[k] = out[k] || new Set()).add(m.trade_date);
      }
    }
  }
  return out;
}

function main() {
  const problems = [];
  let html;
  try { html = readPage(); } catch (e) {
    console.log(`WARN page not reachable from here: ${String(e.message).slice(0, 160)}`);
    html = null;
  }
  if (html) {
    const tag = '<script id="feed" type="application/json">';
    const a = html.indexOf(tag);
    const feed = a < 0 ? null : JSON.parse(html.slice(a + tag.length, html.indexOf('</script>', a)).trim());
    if (!feed) problems.push('dashboard data block not found');
    else {
      const built = (html.match(/const BUILT = "([^"]*)"/) || [])[1];
      const have = { KAU: new Set(feed.kau.map((r) => r[0])) };
      for (const [m, v] of Object.entries(feed.ovs)) have[m] = new Set(v.daily.map((r) => r[0]));
      const cap = captured();
      const rolled = feed.ledger.some((r) => /Dec-27/.test(r[2]));
      console.log(`page built ${built}`);
      for (const m of Object.keys(LAG)) {
        const want = expected(m);
        const last = [...(have[m] || [])].sort().pop() || 'none';
        const ok = last >= want;
        let note = '';
        if (!ok) {
          if ((m === 'EUA' || m === 'UKA') && want > DEC26_LAST && !rolled) note = ' - Dec-27 contract waits for the owner\'s approval';
          else {
            note = cap[m] && cap[m].has(want) ? ' - collected in the cloud, not published' : ' - not on the page';
            problems.push(`${m} ${want}${cap[m] && cap[m].has(want) ? '(수집됨, 미게시)' : ''} 마지막 ${last}`);
          }
        }
        console.log(`${ok ? 'OK  ' : 'MISS'} ${m}: expected ${want}, page ${last}${note}`);
      }
    }
  }
  if (iso(kst) > CALENDAR_UNTIL) console.log(`NOTE holiday list ends ${CALENDAR_UNTIL}; a miss may be a market holiday`);
  const hour = kst.getUTCHours();
  if (problems.length && hour >= 12 && hour < 17) {
    console.log(`ALERT: 탄소시장 대시보드 미반영: ${problems.join(', ')}. PC가 켜져 있는지 확인`.slice(0, 190));
    process.exitCode = 2;
  } else console.log(problems.length ? 'BEHIND (no alert outside the 13:05 run)' : 'DASHBOARD OK');
}

main();
