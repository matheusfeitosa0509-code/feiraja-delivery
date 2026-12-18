// Gera previa.html a partir de loja.html, com o refino visual por cima.
// A loja oficial (loja.html) não muda. Uso: node scripts/gerar-previa.mjs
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

// 4) Ponte só de leitura e de quantidade pro refino (sem mudar regra de preço, login ou pagamento).
swap("try{setupBanca();}catch(error){console.error('Loja modo feira indisponível:',error);document.body.classList.remove('banca-home');}",
  "try{setupBanca();}catch(error){console.error('Loja modo feira indisponível:',error);document.body.classList.remove('banca-home');}\n"+
  "if(window.__FEIRA_PREVIA){const __find=id=>products.find(x=>String(x.id)===String(id));window.__feiraPrevia={"+
  "products:()=>products.filter(p=>p&&p.available!==false),qty:id=>Number(cart[id]||0),rule:id=>salesRuleFor(__find(id)),"+
  "unit:id=>{const p=__find(id);return p?bancaUnit(p):'un';},label:(id,q)=>{const p=__find(id);return p?bancaQtyLabel(p,q):'';},"+
  "money:v=>money(v),thumb:v=>productThumbUrl(v||''),comp:key=>bancaComp[key]||null,"+
  "add:id=>{increaseCart(id);try{bancaRenderCrate(id);bancaRenderBasket();}catch{}},"+
  "minus:id=>{change(id,-1);try{bancaRenderCrate(id);bancaRenderBasket();}catch{}},"+
  "totals:()=>{const t=totals();return{sub:t.sub,items:t.items.filter(x=>x.p).map(x=>({id:x.p.id,name:x.p.name,image:x.p.image,q:x.q,line:x.lineTotalCents}))};},"+
  "openNote:()=>bancaOpenNote(),openInfo:id=>bancaOpenInfo(id)};document.dispatchEvent(new Event('feira-previa-ready'));}",
  'ponte');

// 5) Refino visual e de fluidez, em arquivos separados, por último.
{
  const at = html.lastIndexOf('</body>');
  if (at < 0) throw new Error('Trecho não encontrado: body');
  html = html.slice(0, at) + '<link rel="stylesheet" href="./previa-refino.css?v=1">\n<script src="./previa-refino.js?v=1" defer></script>\n' + html.slice(at);
}

writeFileSync(new URL('../previa.html', import.meta.url), html);
console.log('previa.html gerada');
