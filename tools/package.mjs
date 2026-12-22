// 產生可以直接給別人玩的資料夾與壓縮檔：release/台灣山路/、release/台灣山路.zip
import { execSync, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

process.chdir(path.join(import.meta.dirname, '..'));
execSync('npm run build', { stdio: 'inherit' });

const out = path.join('release', '台灣山路');
fs.rmSync(out, { recursive: true, force: true });
fs.cpSync('dist', path.join(out, 'game', 'web'), { recursive: true });
const text = (name) => fs.readFileSync(path.join('tools/release', name), 'utf8').replace(/\r?\n/g, '\r\n');
// PowerShell 5.1 與舊版記事本要有 BOM 才會以 UTF-8 讀中文；.bat 則不能有
fs.writeFileSync(path.join(out, 'game', 'server.ps1'), '\ufeff' + text('server.ps1'));
fs.writeFileSync(path.join(out, '說明.txt'), '\ufeff' + text('readme.txt'));
fs.writeFileSync(path.join(out, '開始遊戲.bat'), text('start.bat'));

// 會打包進遊戲的套件（含間接相依）的授權
const lock = JSON.parse(fs.readFileSync('package-lock.json', 'utf8')).packages;
const licences = Object.entries(lock)
  .filter(([dir, p]) => dir && !p.dev && !p.optional)
  .map(([dir, p]) => {
    const file = fs.existsSync(dir) && fs.readdirSync(dir).find((f) => /^licen[cs]e/i.test(f));
    if (!file) console.warn(`找不到授權檔：${dir}（${p.license}）`);
    return `${'='.repeat(60)}\n${dir.replace(/^.*node_modules\//, '')} ${p.version}（${p.license ?? '未標示'}）\n\n${file ? fs.readFileSync(path.join(dir, file), 'utf8') : ''}`;
  });
fs.writeFileSync(path.join(out, 'game', '第三方授權.txt'), '\ufeff' + licences.join('\n\n').replace(/\r?\n/g, '\r\n'));

const zip = path.join('release', '台灣山路.zip');
fs.rmSync(zip, { force: true });
execFileSync('powershell.exe', ['-NoProfile', '-Command', `Compress-Archive -LiteralPath '${out}' -DestinationPath '${zip}'`], { stdio: 'inherit' });
console.log(`完成：${out}、${zip}（${(fs.statSync(zip).size / 1048576).toFixed(1)} MB）`);
