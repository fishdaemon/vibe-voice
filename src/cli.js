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
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

const here = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_PORT = 4400;

const BOOLEAN = new Set(['tailscale', 'project', 'screen']);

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
  if (!target && !dir && !screen) {
    console.error('Usage: vibe-voice start --target http://localhost:5173   (or --dir ./public, or --screen)');
    process.exit(1);
  }
  if (screen) {
    const { findCaptureCommand } = await import('./screen.js');
    const cmd = findCaptureCommand();
    if (!cmd) {
      console.error('No screenshot tool found. Install one: grim (Wayland), or maim / scrot / imagemagick (X11).');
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
  console.log('  vibe-voice is recording ' + (screen ? "this computer's screen" : target ? target : path.resolve(dir)));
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
  console.log(problems ? `\n  ${problems} thing(s) to fix.` : '\n  All set. Say "vibe test" in Claude Code.');
  process.exit(problems ? 1 : 0);
}

function cmdInstallSkill(args) {
  const src = path.join(here, '..', 'skills', 'vibe-test');
  const destRoot = args.project ? path.resolve('.claude', 'skills') : path.join(os.homedir(), '.claude', 'skills');
  const dest = path.join(destRoot, 'vibe-test');
  fs.mkdirSync(dest, { recursive: true });
  for (const f of fs.readdirSync(src)) fs.copyFileSync(path.join(src, f), path.join(dest, f));
  console.log(`Installed the vibe-test skill to ${dest}`);
  console.log('In Claude Code, just say "vibe test".');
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
