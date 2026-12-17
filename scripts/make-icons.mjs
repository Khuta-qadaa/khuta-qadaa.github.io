import puppeteer from 'puppeteer-core';
import fs from 'fs';
const b = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const p = await b.newPage();
for (const [src, out, size] of [['icon.svg','icon-192.png',192],['icon.svg','icon-512.png',512],['icon.svg','apple-touch-icon.png',180],['maskable.svg','maskable-512.png',512]]) {
  await p.setViewport({ width: size, height: size });
  const svg = fs.readFileSync('/home/user/khuta/app/icons/'+src,'utf8');
  await p.setContent(`<html><body style="margin:0">${svg.replace('<svg ','<svg width="'+size+'" height="'+size+'" ')}</body></html>`);
  await p.screenshot({ path: '/home/user/khuta/app/icons/'+out, clip: {x:0,y:0,width:size,height:size} });
}
await b.close();
