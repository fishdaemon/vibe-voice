#!/usr/bin/env node
// vibe-voice CLI
//
//   vibe-voice start --target http://localhost:5173   proxy your dev server and record it
//   vibe-voice start --dir ./dist                      or serve a folder of static files
//   vibe-voice start --tailscale ...                    + an https link on your tailnet for your phone
//   vibe-voice url                                      print the link to open
//   vibe-voice wait                                     block until the user sends feedback, print it
//   vibe-voice fixed "Made the button blue"             tell the browser it's fixed; it reloads
//   vibe-voice working "Looking at the layout…"         show a status in the browser
//   vibe-voice stop                                     tell the browser the session is over
//   vibe-voice install-skill                            install the "vibe test" Claude Code skill

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';

const here = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_PORT = 4400;

const BOOLEAN = new Set(['tailscale', 'project', 'screen', 'mobile', 'headed']);

function parseArgs(argv) {
  const args = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const [k, v] = a.slice(2).split('=', 2);
      if (v !== undefined) args[k] = v;
      else if (BOOLEAN.has(k)) args[k] = true;
      else if (i + 1 < argv.length && !argv[i + 1].startsWith('--')) args[k] = argv[++i];
      else args[k] = true;
    } else args._.push(a);
  }
  return args;
}

function dataDir(args) {
  return path.resolve(args['data-dir'] || process.env.VIBE_VOICE_DIR || '.vibe-voice');
}

function serverInfo(args) {
  if (args.port) return { port: Number(args.port) };
  if (process.env.VIBE_VOICE_PORT) return { port: Number(process.env.VIBE_VOICE_PORT) };
  try {
    return JSON.parse(fs.readFileSync(path.join(dataDir(args), 'server.json'), 'utf8'));
  } catch {
    return { port: DEFAULT_PORT };
  }
}

function base(args) {
  return `http://127.0.0.1:${serverInfo(args).port}/__vibe`;
}

// Put the server on the tailnet over https (needed for the phone's mic).
function tailscaleServe(port) {
  const bin = process.env.VIBE_VOICE_TAILSCALE || 'tailscale';
  const run = (a) => execFileSync(bin, a, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 20000 });
  try {
    const status = JSON.parse(run(['status', '--json']));
    const dns = String(status?.Self?.DNSName || '').replace(/\.$/, '');
    if (!dns) return { error: 'not logged in to a tailnet (no DNS name).' };
    run(['serve', '--bg', '--https=443', String(port)]);
    return {
      url: `https://${dns}/`,
      off: () => {
        try {
          run(['serve', '--bg', '--https=443', String(port), 'off']);
        } catch {}
      },
    };
  } catch (e) {
    if (e.code === 'ENOENT') return { error: 'the tailscale command is not on this machine.' };
    const msg = String(e.stderr || e.message).trim().split('\n').slice(0, 3).join(' ');
    if (/access denied|operator/i.test(msg)) {
      return { error: `${msg}\n  Fix, once: sudo tailscale set --operator=$USER   (lets your user run tailscale serve)` };
    }
    return { error: msg + ' (HTTPS certificates must be enabled for your tailnet in the Tailscale admin console.)' };
  }
}

function lanAddresses() {
  const out = [];
  for (const list of Object.values(os.networkInterfaces())) {
    for (const ni of list || []) {
      if (ni.family === 'IPv4' && !ni.internal) out.push(ni.address);
    }
  }
  return out;
}

async function cmdStart(args) {
  const { startServer } = await import('./server.js');
  const target = args.target || args._[1];
  const dir = args.dir;
  const screen = !!args.screen;
  const video = args.video || null;
  if (!target && !dir && !screen && !video) {
    console.error('Usage: vibe-voice start --target http://localhost:5173   (or --dir ./public, or --screen)');
    process.exit(1);
  }
  if (screen) {
    const { findCaptureCommand, captureHelp } = await import('./screen.js');
    const cmd = findCaptureCommand();
    if (!cmd) {
      console.error(`Can't record the screen here. ${captureHelp()}`);
      process.exit(1);
    }
    if (process.platform === 'linux' && !process.env.DISPLAY && !process.env.WAYLAND_DISPLAY) {
      console.error('  Note: DISPLAY / WAYLAND_DISPLAY are not set, so the screenshot tool may not find the desktop.');
    }
    console.log(`  Screen capture with: ${cmd[0]}`);
  }
  const port = Number(args.port || process.env.VIBE_VOICE_PORT || DEFAULT_PORT);
  const dd = dataDir(args);
  fs.mkdirSync(dd, { recursive: true });
  // Keep screenshots and transcripts out of git.
  const gi = path.join(dd, '.gitignore');
  if (!fs.existsSync(gi)) fs.writeFileSync(gi, '*\n');

  const server = await startServer({
    target: target && !/^https?:\/\//.test(target) ? `http://${target}` : target,
    dir,
    screen,
    video,
    port,
    host: args.host || '0.0.0.0',
    dataDir: dd,
    interval: args.interval ? Number(args.interval) * 1000 : undefined,
    keep: args.keep ? Number(args.keep) : undefined,
    send: args.send ? Number(args.send) : undefined,
    key: args.key,
  });
  const actualPort = server.address().port;
  let phoneUrl = args['public-url'] ? String(args['public-url']).replace(/\/?$/, '/') : null;
  let tailscaleOff = null;
  if (args.tailscale) {
    const ts = tailscaleServe(actualPort);
    if (ts.url) {
      phoneUrl = phoneUrl || ts.url;
      tailscaleOff = ts.off;
    } else {
      console.log('');
      console.log(`  Tailscale: ${ts.error}`);
      console.log(`  If this runs in a container, run this on the computer that has Tailscale:`);
      console.log(`      tailscale serve --bg --https=443 ${actualPort}`);
      console.log(`  (with port ${actualPort} published from the container), then open https://<your-computer>.<tailnet>.ts.net/`);
      console.log(`  Pass --public-url https://<your-computer>.<tailnet>.ts.net to have it printed here.`);
    }
  }
  fs.writeFileSync(
    path.join(dd, 'server.json'),
    JSON.stringify({ port: actualPort, pid: process.pid, target: target || null, dir: dir || null, phoneUrl }, null, 2),
  );

  console.log('');
  console.log('  vibe-voice is ' + (video ? 'showing the latest recording' : screen ? "recording this computer's screen" : target ? 'recording ' + target : 'recording ' + path.resolve(dir)));
  console.log('');
  console.log(`  Open:   http://localhost:${actualPort}/`);
  if (phoneUrl) console.log(`  Phone:  ${phoneUrl}   (https, the mic works)`);
  for (const ip of lanAddresses()) console.log(`  ${phoneUrl ? '       ' : 'Phone: '} http://${ip}:${actualPort}/   (plain http: type or use keyboard dictation)`);
  console.log('');
  console.log(`  Press ${args.key || 'Space'} (or tap 🎤 on a phone) to pause and say what's wrong.`);
  console.log(`  Feedback lands in ${path.join(dd, 'rounds')}`);
  console.log('');

  const shutdown = () => {
    if (tailscaleOff) tailscaleOff();
    try {
      fs.unlinkSync(path.join(dd, 'server.json'));
    } catch {}
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

async function cmdWait(args) {
  const total = Number(args.timeout || 540) * 1000; // stays under Claude Code's 10 min Bash cap
  const deadline = Date.now() + total;
  const url = base(args);
  let warned = false;
  while (Date.now() < deadline) {
    const slice = Math.min(60000, Math.max(1000, deadline - Date.now()));
    try {
      const r = await fetch(`${url}/next?timeout=${slice}`);
      const j = await r.json();
      if (j.round) {
        process.stdout.write(j.markdown);
        process.stdout.write(
          '\nWhen you have fixed it, run: vibe-voice fixed "<one short line about what changed>"\n' +
            'Then run vibe-voice wait again for the next round.\n',
        );
        return;
      }
    } catch (e) {
      if (!warned) {
        console.error(`[vibe-voice] can't reach the server at ${url} (${e.cause?.code || e.message}). Is "vibe-voice start" running? Retrying…`);
        warned = true;
      }
      await new Promise((r) => setTimeout(r, 2000));
    }
  }
  console.log('No feedback yet. The user is still testing. Run `vibe-voice wait` again to keep listening.');
  process.exit(2);
}

async function cmdStatus(args, state) {
  const message = args._.slice(1).join(' ');
  try {
    const r = await fetch(`${base(args)}/status`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ state, message }),
    });
    const j = await r.json();
    console.log(`[vibe-voice] browser told: ${j.state}${j.message ? ` (${j.message})` : ''}`);
  } catch (e) {
    console.error(`[vibe-voice] can't reach the server: ${e.cause?.code || e.message}`);
    process.exit(1);
  }
}

function hasFfmpeg() {
  try {
    execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

// Turn any recording into an mp4 phones can play and scrub. Returns the path written.
function toMp4(input, dd) {
  const out = path.join(dd, 'video.mp4');
  const tmp = path.join(dd, 'video.tmp.mp4');
  execFileSync(
    'ffmpeg',
    ['-loglevel', 'error', '-y', '-i', input, '-vf', 'scale=trunc(iw/2)*2:trunc(ih/2)*2', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '26', '-pix_fmt', 'yuv420p', '-g', '15', '-c:a', 'aac', '-b:a', '128k', '-movflags', '+faststart', tmp],
    { stdio: ['ignore', 'ignore', 'inherit'] },
  );
  fs.renameSync(tmp, out);
  for (const old of ['video.webm']) fs.rmSync(path.join(dd, old), { force: true });
  return out;
}

function findGodot() {
  const names = process.env.VIBE_VOICE_GODOT ? [process.env.VIBE_VOICE_GODOT] : ['godot', 'godot4', 'godot-mono', 'Godot'];
  for (const n of names) {
    try {
      execFileSync(n, ['--version'], { stdio: 'ignore', timeout: 15000 });
      return n;
    } catch (e) {
      if (e.code !== 'ENOENT' && e.status != null) return n; // exists; odd exit code
    }
  }
  try {
    execFileSync('flatpak', ['info', 'org.godotengine.Godot'], { stdio: 'ignore' });
    return 'flatpak run org.godotengine.Godot';
  } catch {}
  return null;
}

// Record a Godot game with the engine's own Movie Maker mode: every frame is
// rendered and written, so the video is smooth even on a slow machine.
async function cmdRecordGodot(args) {
  const project = path.resolve(args._[1] || '.');
  if (!fs.existsSync(path.join(project, 'project.godot'))) {
    console.error(`No project.godot in ${project}. Usage: vibe-voice record-godot [project dir] [--seconds 20] [--scene res://x.tscn]`);
    process.exit(1);
  }
  const godot = findGodot();
  if (!godot) {
    console.error('Godot is not on PATH. Install Godot 4, or set VIBE_VOICE_GODOT=/path/to/godot.');
    process.exit(1);
  }
  if (!hasFfmpeg()) {
    console.error('Recording Godot needs ffmpeg to make a video a phone can play. Install ffmpeg.');
    process.exit(1);
  }
  const fps = Number(args.fps || 30);
  const seconds = Number(args.seconds || 20);
  const dd = dataDir(args);
  fs.mkdirSync(dd, { recursive: true });
  const raw = path.join(dd, 'godot-raw.avi');
  fs.rmSync(raw, { force: true });
  const [bin, ...pre] = godot.split(' ');
  // --disable-vsync: with vsync on, a window that is behind others or on another screen is
  // throttled to about a frame a second, so a recording took ~30x as long as the game.
  const gargs = [...pre, '--path', project, '--disable-vsync', '--write-movie', raw, '--fixed-fps', String(fps), '--quit-after', String(Math.round(fps * seconds))];
  if (args.resolution) gargs.push('--resolution', String(args.resolution));
  if (args.scene) gargs.push(String(args.scene));
  console.log(`Running: ${bin} ${gargs.join(' ')}`);
  let log = '';
  try {
    log = execFileSync(bin, gargs, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: (seconds * 20 + 120) * 1000, maxBuffer: 64 * 1024 * 1024 });
  } catch (e) {
    log = String(e.stdout || '') + String(e.stderr || '');
    if (!fs.existsSync(raw)) {
      console.error('Godot did not produce a recording. Its output:\n' + log.split('\n').slice(-40).join('\n'));
      process.exit(1);
    }
  }
  const out = toMp4(raw, dd);
  fs.rmSync(raw, { force: true });
  fs.rmSync(raw.replace(/\.avi$/, '.wav'), { force: true });
  console.log(`Recorded ${out} (${seconds}s at ${fps} fps)`);
  const problems = log.split('\n').filter((l) => /ERROR|SCRIPT ERROR|WARNING|Parse Error/.test(l));
  if (problems.length) console.log('Godot errors and warnings during the run:\n' + problems.slice(0, 30).map((l) => '  ' + l).join('\n'));
}

function videoPath(args) {
  return path.join(dataDir(args), 'video.webm');
}

function resolvePlaywright() {
  const tries = [path.resolve('package.json'), path.join(here, 'x.js')];
  for (const from of tries) {
    try {
      return createRequire(from).resolve('playwright');
    } catch {}
  }
  try {
    const root = execFileSync('npm', ['root', '-g'], { encoding: 'utf8' }).trim();
    return createRequire(path.join(root, 'x.js')).resolve('playwright');
  } catch {}
  return null;
}

// Record a video of a web app while a script (or nothing) drives it.
async function cmdRecord(args) {
  const url = args._[1];
  if (!url) {
    console.error('Usage: vibe-voice record <url> [--script steps.mjs] [--seconds 10] [--mobile]');
    process.exit(1);
  }
  const pw = resolvePlaywright();
  if (!pw) {
    console.error('Recording needs Playwright. Install it once:\n  npm install -g playwright && npx playwright install chromium');
    process.exit(1);
  }
  const { chromium } = await import(pathToFileURL(pw).href).then((m) => m.default || m);
  const size = args.mobile ? { width: 390, height: 844 } : { width: 1280, height: 720 };
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vibe-voice-rec-'));
  const launch = { headless: !args.headed };
  if (process.env.VIBE_VOICE_CHROME) launch.executablePath = process.env.VIBE_VOICE_CHROME;
  const browser = await chromium.launch(launch);
  const context = await browser.newContext({
    viewport: size,
    recordVideo: { dir: tmp, size },
    ...(args.mobile ? { isMobile: true, hasTouch: true, deviceScaleFactor: 2 } : {}),
  });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push('uncaught: ' + e.message));
  page.on('console', (m) => m.type() === 'error' && errors.push('console.error: ' + m.text()));
  let failed = null;
  try {
    await page.goto(url.startsWith('http') ? url : `http://${url}`);
    if (args.script) {
      const mod = await import(pathToFileURL(path.resolve(args.script)).href);
      await (mod.default || mod.run)(page, context);
    } else {
      await page.waitForTimeout(Number(args.seconds || 10) * 1000);
    }
    await page.waitForTimeout(700); // let the last frame land
  } catch (e) {
    failed = e;
  }
  const vid = page.video();
  await context.close();
  await browser.close();
  const raw = await vid.path();
  let out;
  if (args.out) {
    out = path.resolve(args.out);
    fs.mkdirSync(path.dirname(out), { recursive: true });
    fs.copyFileSync(raw, out);
  } else {
    const dd = dataDir(args);
    fs.mkdirSync(dd, { recursive: true });
    if (hasFfmpeg()) out = toMp4(raw, dd);
    else {
      out = videoPath(args);
      fs.copyFileSync(raw, out);
      fs.rmSync(path.join(dd, 'video.mp4'), { force: true });
      console.log('(ffmpeg not found: going back in the video may be rough, and iPhones may not play it)');
    }
  }
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log(`Recorded ${out}`);
  if (errors.length) console.log('Errors in the page while recording:\n' + errors.slice(0, 20).map((e) => '  ' + e).join('\n'));
  if (failed) {
    console.error(`The script stopped early: ${failed.message}`);
    process.exit(1);
  }
}

// What the user was looking at when they last paused, for feedback given in chat.
async function cmdContext(args) {
  try {
    const j = await (await fetch(`${base(args)}/context`)).json();
    if (!j.markdown) return console.log('The user has not paused the video yet.');
    process.stdout.write(j.markdown);
  } catch (e) {
    console.error(`[vibe-voice] can't reach the server: ${e.cause?.code || e.message}`);
    process.exit(1);
  }
}

function cmdUrl(args) {
  const info = serverInfo(args);
  if (!info.pid) {
    console.error('vibe-voice is not running here (no .vibe-voice/server.json).');
    process.exit(1);
  }
  console.log(info.phoneUrl || `http://localhost:${info.port}/`);
}

// Checks the setup and says, in plain words, what is missing and who has to do it.
function cmdDoctor() {
  const ok = (m) => console.log(`  ✓ ${m}`);
  const bad = (m) => console.log(`  ✗ ${m}`);
  let problems = 0;
  const major = Number(process.versions.node.split('.')[0]);
  if (major >= 18) ok(`Node ${process.versions.node}`);
  else (problems++, bad(`Node ${process.versions.node} is too old; install Node 18 or newer.`));

  const skill = path.join(os.homedir(), '.claude', 'skills', 'vibe-test', 'SKILL.md');
  if (fs.existsSync(skill)) ok('The "vibe test" skill is installed');
  else (problems++, bad('The skill is missing. Fix: vibe-voice install-skill'));

  const bin = process.env.VIBE_VOICE_TAILSCALE || 'tailscale';
  const run = (a) => execFileSync(bin, a, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 20000 });
  let status = null;
  try {
    status = JSON.parse(run(['status', '--json']));
  } catch (e) {
    problems++;
    if (e.code === 'ENOENT') {
      bad('Tailscale is not installed on this machine (needed to open the app on your phone).');
      console.log('      Claude can install it on Linux: curl -fsSL https://tailscale.com/install.sh | sh  (needs sudo)');
      console.log('      Mac/Windows: install it from https://tailscale.com/download');
      console.log('      Then YOU log in once: sudo tailscale up   (opens a login link)');
      console.log('      In a container? Skip this: run Tailscale on the host instead, see the README.');
    } else {
      bad('Tailscale is installed but not running or not logged in. YOU run once: sudo tailscale up');
    }
  }
  if (status) {
    const dns = String(status?.Self?.DNSName || '').replace(/\.$/, '');
    if (status.BackendState && status.BackendState !== 'Running') {
      problems++;
      bad(`Tailscale is ${status.BackendState}. YOU run once: sudo tailscale up`);
    } else if (!dns) {
      problems++;
      bad('Tailscale has no name for this machine yet. YOU run once: sudo tailscale up');
    } else {
      ok(`Tailscale is up as ${dns}`);
      if (status.CertDomains && status.CertDomains.length) ok('HTTPS is enabled for your tailnet (the phone mic will work)');
      else {
        problems++;
        bad('HTTPS is off for your tailnet, so the phone mic won\'t work.');
        console.log('      YOU turn it on: https://login.tailscale.com/admin/dns  →  HTTPS Certificates  →  Enable');
      }
      // tailscale serve needs root or the operator user.
      const me = os.userInfo().username;
      let operator = null;
      try {
        operator = JSON.parse(run(['debug', 'prefs'])).OperatorUser || '';
      } catch {}
      const isRoot = typeof process.getuid === 'function' && process.getuid() === 0;
      if (process.platform !== 'linux' || isRoot || operator === me) ok('Allowed to run tailscale serve');
      else if (operator === null) console.log('  ? Could not check if you may run tailscale serve. If it says "Access denied": sudo tailscale set --operator=$USER');
      else {
        problems++;
        bad(`Your user (${me}) may not run tailscale serve, so there's no https link.`);
        console.log('      YOU run once: sudo tailscale set --operator=$USER');
      }
      console.log('      On your phone: install the Tailscale app and log in with the same account.');
    }
  }
  // Recording tools: only needed for some kinds of project, so not counted as problems.
  const has = (cmd, a = ['--version']) => {
    try {
      execFileSync(cmd, a, { stdio: 'ignore', timeout: 15000 });
      return true;
    } catch (e) {
      return e.code !== 'ENOENT' && e.status != null;
    }
  };
  console.log('  Recording tools:');
  console.log(has('ffmpeg', ['-version']) ? '    ✓ ffmpeg' : '    – ffmpeg missing (needed to record Godot games; makes web recordings phone-friendly). Install: sudo apt install ffmpeg');
  console.log(findGodot() ? '    ✓ Godot' : '    – Godot not on PATH (only needed for Godot games; or set VIBE_VOICE_GODOT=/path/to/godot)');
  console.log(resolvePlaywright() ? '    ✓ Playwright' : '    – Playwright missing (only needed to record web apps). Install: npm install -g playwright && npx playwright install chromium');
  console.log(problems ? `\n  ${problems} thing(s) to fix.` : '\n  All set. Say "vibe test" in Claude Code.');
  process.exit(problems ? 1 : 0);
}

function cmdInstallSkill(args) {
  const src = path.join(here, '..', 'skills', 'vibe-test');
  const destRoot = args.project ? path.resolve('.claude', 'skills') : path.join(os.homedir(), '.claude', 'skills');
  const dest = path.join(destRoot, 'vibe-test');
  fs.mkdirSync(dest, { recursive: true });
  for (const f of fs.readdirSync(src)) fs.copyFileSync(path.join(src, f), path.join(dest, f));
  console.log(`Skill: ${dest}`);
}

function help() {
  console.log(`vibe-voice: say "vibe test", use your app, press space, say what's wrong.

  vibe-voice start --target <url>   Record your running dev server (e.g. http://localhost:5173)
  vibe-voice start --dir <folder>   Or serve and record a folder of static files
  vibe-voice start --screen         Or record this computer's desktop; the link shows it as video
      --tailscale   also serve it on your tailnet over https (the phone's mic needs https)
      --public-url  the https address your phone uses, if you set that up yourself
      --port 4400   --key Space   --interval 5 (seconds)   --keep 12   --send 6
  vibe-voice url                    Print the link to open on your phone
  vibe-voice record <url>           Record a video of the app (--script steps.mjs drives it, --mobile)
  vibe-voice record-godot [dir]     Record a Godot game with its Movie Maker mode (--seconds 20, --scene res://x.tscn)
  vibe-voice show [video]           Serve the recording; pausing it opens the feedback panel
  vibe-voice context                Print the frames from where the user last paused
  vibe-voice wait                   Wait for the next piece of feedback and print it
  vibe-voice fixed "<what changed>" Tell the browser it's fixed; it reloads
  vibe-voice working "<message>"    Show a status message in the browser
  vibe-voice stop                   End the session in the browser
  vibe-voice doctor                 Check the setup and say what's missing
  vibe-voice install-skill          Install the Claude Code skill (add --project for ./.claude)
`);
}

const args = parseArgs(process.argv.slice(2));
const cmd = args._[0];
switch (cmd) {
  case 'start':
    await cmdStart(args);
    break;
  case 'show':
    args.video = args._[1] || 'auto';
    await cmdStart(args);
    break;
  case 'record':
    await cmdRecord(args);
    break;
  case 'record-godot':
    await cmdRecordGodot(args);
    break;
  case 'context':
    await cmdContext(args);
    break;
  case 'wait':
    await cmdWait(args);
    break;
  case 'fixed':
    await cmdStatus(args, 'fixed');
    break;
  case 'working':
    await cmdStatus(args, 'working');
    break;
  case 'stop':
    await cmdStatus(args, 'stopped');
    break;
  case 'doctor':
    cmdDoctor();
    break;
  case 'url':
    cmdUrl(args);
    break;
  case 'install-skill':
    cmdInstallSkill(args);
    break;
  default:
    help();
    process.exit(cmd ? 1 : 0);
}
