'use strict';
/* One-time move of the PC window's own browser storage to a new port (Dashboard Cuaca 4.6.6 / OceanWATCH 1.4.2 /
   Monsoon EYE 1.1.8: ports 30040 -> 30080, 30060 -> 30090, 30050 -> 30100).
   Chromium keeps localStorage per origin (http://127.0.0.1:<port>), so after a port change the window would start with
   its open tabs, wall layout, theme, sidebar... back at the defaults. Settings, profiles, history and alerts live in the
   data folder and are not touched by this.
   How: for a moment the old port answers with an empty page; a hidden window reads that origin's localStorage, then
   writes the keys the new origin does not have yet. Once per data folder (port-move.json). If the old port is in use
   by another program, or anything fails, it is skipped quietly - the app then simply starts with the defaults. */
const http = require('http');
const fs = require('fs');
const path = require('path');

const MARK = 'port-move.json';
const TIMEOUT = 8000;

function done(dataDir) {
  try { return JSON.parse(fs.readFileSync(path.join(dataDir, MARK), 'utf8')); } catch (e) { return null; }
}
function mark(dataDir, info) {
  try { fs.writeFileSync(path.join(dataDir, MARK), JSON.stringify(Object.assign({ at: new Date().toISOString() }, info), null, 1)); } catch (e) { /* read-only: try again next start */ }
}

/* a tiny server on the old port: any path -> an empty page (only so the hidden window has that origin) */
function blankServer(port) {
  return new Promise(resolve => {
    const srv = http.createServer((req, res) => { res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' }); res.end('<!DOCTYPE html><title>.</title>'); });
    srv.once('error', () => resolve(null));                   /* EADDRINUSE etc.: skip */
    srv.listen(port, '127.0.0.1', () => resolve(srv));
  });
}

function withTimeout(p, ms) {
  let t;
  return Promise.race([p, new Promise((_, rej) => { t = setTimeout(() => rej(new Error('timeout')), ms); })]).finally(() => clearTimeout(t));
}

/* opt: { BrowserWindow, dataDir, oldPorts: [30040], newOrigin: 'http://127.0.0.1:30080', log }
   -> Promise({ moved: n, from: port } | { skipped: reason }) - never rejects */
async function move(opt) {
  const log = opt.log || (() => {});
  const prev = done(opt.dataDir);
  if (prev && prev.to === opt.newOrigin) return { skipped: 'done' };
  const BW = opt.BrowserWindow;
  let total = 0, from = null;
  for (const port of opt.oldPorts || []) {
    if ('http://127.0.0.1:' + port === opt.newOrigin) continue;
    const srv = await blankServer(port);
    if (!srv) { log('port-move: port ' + port + ' in use, skipped'); continue; }
    let w = null;
    try {
      const winOpts = { show: false, width: 200, height: 200, webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true, javascript: true } };
      w = new BW(winOpts);
      await withTimeout(w.loadURL('http://127.0.0.1:' + port + '/__port-move'), TIMEOUT);
      const json = await withTimeout(w.webContents.executeJavaScript('(function(){var o={};for(var i=0;i<localStorage.length;i++){var k=localStorage.key(i);o[k]=localStorage.getItem(k);}return JSON.stringify(o);})()'), TIMEOUT);
      const data = JSON.parse(json || '{}');
      if (!Object.keys(data).length) continue;
      await withTimeout(w.loadURL(opt.newOrigin + '/version.json'), TIMEOUT);   /* any plain file of the app: only its origin matters */
      const n = await withTimeout(w.webContents.executeJavaScript('(function(d){var n=0;for(var k in d){if(localStorage.getItem(k)===null){localStorage.setItem(k,d[k]);n++;}}return n;})(' + JSON.stringify(data) + ')'), TIMEOUT);
      total += n; from = port;
      log('port-move: ' + n + ' of ' + Object.keys(data).length + ' keys from port ' + port);
    } catch (e) {
      log('port-move: ' + (e && e.message));
    } finally {
      try { if (w && !w.isDestroyed()) w.destroy(); } catch (e) { /* */ }
      await new Promise(r => { try { srv.close(() => r()); if (srv.closeAllConnections) srv.closeAllConnections(); } catch (e) { r(); } });
    }
  }
  mark(opt.dataDir, { to: opt.newOrigin, from, keys: total });
  return from ? { moved: total, from } : { skipped: 'nothing' };
}

module.exports = { move, MARK };
