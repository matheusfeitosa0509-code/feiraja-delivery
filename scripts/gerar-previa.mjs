// Gera previa.html a partir de loja.html: mesma loja, fora das buscas e das métricas e sem enviar pedido. Uso: node scripts/gerar-previa.mjs
import { readFileSync, writeFileSync } from 'node:fs';

const src = readFileSync(new URL('../loja.html', import.meta.url), 'utf8');
let html = src;
const swap = (from, to, label) => {
  if (!html.includes(from)) throw new Error('Trecho não encontrado: ' + label);
  html = html.replace(from, to);
};

// 1) Marca a página como prévia antes de tudo e tira das buscas.
swap('<meta charset="utf-8">',
  '<meta charset="utf-8"><meta name="robots" content="noindex,nofollow,noarchive"><script>window.__FEIRA_PREVIA=true;</script>',
  'charset');

// 2) Prévia fora das métricas: visita, funil, Clarity e Meta Pixel.
swap('<script id="storefrontEarlyVisit">\n(()=>{try{',
  '<script id="storefrontEarlyVisit">\n(()=>{try{if(window.__FEIRA_PREVIA)return;',
  'visita');
swap('  const record = event => {\n',
  '  const record = event => {\n    if (window.__FEIRA_PREVIA) return;\n',
  'funil');
swap("if(choice==='accepted'){hide();loadClarity();loadMetaPixel();}",
  "if(window.__FEIRA_PREVIA){hide();}else if(choice==='accepted'){hide();loadClarity();loadMetaPixel();}",
  'consentimento');
swap("document.getElementById('cookieAccept').addEventListener('click',()=>{try{localStorage.setItem(key,'accepted');}catch(_){}hide();loadClarity();loadMetaPixel();});",
  "document.getElementById('cookieAccept').addEventListener('click',()=>{try{localStorage.setItem(key,'accepted');}catch(_){}hide();if(!window.__FEIRA_PREVIA){loadClarity();loadMetaPixel();}});",
  'aceitar');

// 3) Sem service worker na prévia (não mexe no cache da loja oficial).
swap("if ('serviceWorker' in navigator) {", "if (!window.__FEIRA_PREVIA && 'serviceWorker' in navigator) {", 'sw');

// A ponte do refino e os arquivos refino-loja.css/js já vêm da loja.html.

writeFileSync(new URL('../previa.html', import.meta.url), html);
console.log('previa.html gerada');
