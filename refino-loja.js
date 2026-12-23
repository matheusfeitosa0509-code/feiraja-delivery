/* Refino de fluidez da Feira On. Carregado pela loja.html (e pela previa.html, gerada dela).
   Usa a ponte window.__feiraPrevia que a loja cria no modo feira.
   Não mexe em preço, login, entrega nem pagamento. */
(()=>{
 const $=(s,r=document)=>r.querySelector(s),$$=(s,r=document)=>[...r.querySelectorAll(s)];
 const reduce=matchMedia('(prefers-reduced-motion: reduce)').matches;
 const fine=matchMedia('(hover:hover) and (pointer:fine)').matches;
 const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 const norm=s=>String(s||'').toLocaleLowerCase('pt-BR').normalize('NFD').replace(/[\u0300-\u036f]/g,'');
 const short=n=>String(n||'').replace(/\s*\([^)]*\)\s*$/,'');

 if(window.__FEIRA_PREVIA){
 const tag=document.createElement('div');tag.className='previa-ribbon';tag.textContent='PRÉVIA';document.body.appendChild(tag);
 // A prévia usa o mesmo banco e o mesmo Pix da loja: o pedido final não sai daqui.
 const block=e=>{const b=e.target.closest&&e.target.closest('#submitOrder');if(!b)return;e.preventDefault();e.stopImmediatePropagation();alert('Prévia: o pedido não é enviado daqui. Use a loja oficial para comprar.');};
 document.addEventListener('click',block,true);
 document.addEventListener('submit',e=>{if(e.target&&e.target.querySelector&&e.target.querySelector('#submitOrder')){e.preventDefault();e.stopImmediatePropagation();}},true);

 }
 const ready=fn=>{if(window.__feiraPrevia)fn();else document.addEventListener('feira-previa-ready',fn,{once:true});};
 ready(()=>{
  const F=window.__feiraPrevia;
  const byId=id=>F.products().find(p=>String(p.id)===String(id));
  const isCesta=p=>p&&(p.is_kit||String(p.category||'').trim()==='Cestas');

  /* ---------- abas com foto ---------- */
  const TAB_CAT={Cestas:null,Frutas:'Frutas',Verduras:'Verduras e legumes',Pescados:'Pescados e frutos do mar',Farinhas:'Farinhas e derivados',Polpas:'Polpas e Congelados',Temperos:'Temperos e ervas','Laticínios':'Ovos e laticínios',Mercearia:'Mercearia',Bebidas:'Bebidas',Frios:'Frios e Proteína',Limpeza:'Limpeza e Higiene'};
  // foto da aba: a miniatura do primeiro produto do setor; se não carregar, a foto original; se nada carregar, fica o desenho de hoje
  const tabPhoto={};
  const loadOk=src=>new Promise(r=>{if(!src)return r(false);const im=new Image();im.onload=()=>r(im.naturalWidth>0);im.onerror=()=>r(false);im.src=src;});
  const photoFor=label=>{if(label in tabPhoto)return tabPhoto[label];const list=F.products().filter(p=>p.image&&(label==='Cestas'?isCesta(p):String(p.category||'').trim()===TAB_CAT[label])).slice(0,3);
   return tabPhoto[label]=(async()=>{for(const p of list){for(const src of [F.thumb(p.image),p.image]){if(await loadOk(src))return src;}}return '';})();};
  const decorateTabs=()=>{$$('#bancaHome .banca-tabs button').forEach(b=>{const bi=$('.bi',b);if(!bi||bi.classList.contains('fo-photo')||bi.dataset.foTry)return;bi.dataset.foTry='1';const label=b.textContent.replace(bi.textContent,'').trim();if(ICON[label]){bi.innerHTML=svg(label);bi.classList.add('fo-line');}if(!(label in TAB_CAT))return;photoFor(label).then(src=>{if(!src||!bi.isConnected)return;bi.classList.add('fo-photo');bi.style.backgroundImage='url("'+src.replace(/"/g,'%22')+'")';});});};

  /* ---------- cartões: contador no lugar, entrada suave, relevo ---------- */
  let lastGrid=null;
  const decorateCrates=()=>{
   const grid=$('#bancaPanel .banca-crates');
   $$('#bancaPanel .banca-crate').forEach((c,i)=>{
    const id=c.dataset.bancaId,badge=$('.banca-badge',c);
    if(badge&&!$('.fo-plus',badge)){const plus=document.createElement('button');plus.type='button';plus.className='fo-plus';plus.dataset.bancaAdd=id;plus.setAttribute('aria-label','Pôr mais um');plus.textContent='+';badge.appendChild(plus);}
    if(grid&&grid!==lastGrid&&!reduce){c.style.setProperty('--i',i);c.classList.add('fo-in');}
   });
   if(grid&&grid!==lastGrid){lastGrid=grid;setupFlow(grid);}
   capCrates();decorateSearch();
  };

  /* ---------- vitrine das cestas em carrossel 3D ---------- */
  const setupFlow=grid=>{
   const title=$('#bancaPanel .banca-sign-t');const cestas=title&&/^Cestas/.test(title.textContent.trim());
   if(!cestas||$$('.banca-crate',grid).length<2)return;
   grid.classList.add('fo-flow');
   const word=document.createElement('div');word.className='fo-flow-word';word.setAttribute('aria-hidden','true');word.textContent='CESTAS';grid.before(word);
   const dots=document.createElement('div');dots.className='fo-flow-dots';dots.setAttribute('aria-hidden','true');dots.innerHTML=$$('.banca-crate',grid).map(()=>'<i></i>').join('');grid.after(dots);
   const paint=()=>{const r=grid.getBoundingClientRect(),mid=r.left+r.width/2;let best=0,bestD=1e9;$$('.banca-crate',grid).forEach((c,i)=>{const b=c.getBoundingClientRect();const d=(b.left+b.width/2-mid)/(r.width/2);const a=Math.max(-1,Math.min(1,d));if(Math.abs(d)<bestD){bestD=Math.abs(d);best=i;}c.style.setProperty('--ry',(a*-38).toFixed(1)+'deg');c.style.setProperty('--sc',(1-Math.abs(a)*.16).toFixed(3));c.style.setProperty('--op',(1-Math.abs(a)*.45).toFixed(3));c.style.setProperty('--z',String(10-Math.round(Math.abs(a)*9)));});$$('i',dots).forEach((d,i)=>d.classList.toggle('on',i===best));};
   let raf=0;grid.addEventListener('scroll',()=>{cancelAnimationFrame(raf);raf=requestAnimationFrame(paint);},{passive:true});
   // toque no cartão de lado traz ele pro centro antes de pôr na cesta
   grid.addEventListener('click',e=>{const c=e.target.closest('.banca-crate');if(!c)return;const r=grid.getBoundingClientRect(),b=c.getBoundingClientRect();if(Math.abs(b.left+b.width/2-(r.left+r.width/2))>b.width*.35&&!e.target.closest('.banca-badge,.banca-info')){e.preventDefault();e.stopImmediatePropagation();c.scrollIntoView({behavior:reduce?'auto':'smooth',inline:'center',block:'nearest'});}},true);
   // deslizar as cestas não troca de setor; só troca quando já está na primeira ou na última cesta
   let sl=0,sx=0;grid.addEventListener('touchstart',e=>{sl=grid.scrollLeft;sx=e.touches[0]?e.touches[0].clientX:0;},{passive:true});
   grid.addEventListener('touchend',e=>{const t=e.changedTouches[0];if(!t)return;const dx=t.clientX-sx,max=grid.scrollWidth-grid.clientWidth;const moved=Math.abs(grid.scrollLeft-sl)>4;const edge=(dx<0&&sl>=max-2)||(dx>0&&sl<=2);if(moved||!edge)e.stopPropagation();},{passive:true});
   requestAnimationFrame(paint);
  };

  /* ---------- inclinação 3D com o mouse ---------- */
  if(fine&&!reduce){
   document.addEventListener('pointermove',e=>{const c=e.target.closest&&e.target.closest('#bancaPanel .banca-crates:not(.fo-flow) .banca-crate');$$('#bancaPanel .banca-crate.fo-tilt').forEach(x=>{if(x!==c){x.classList.remove('fo-tilt');x.style.transform='';}});if(!c)return;const r=c.getBoundingClientRect();const x=(e.clientX-r.left)/r.width-.5,y=(e.clientY-r.top)/r.height-.5;c.classList.add('fo-tilt');c.style.transform='rotateX('+(y*-7).toFixed(2)+'deg) rotateY('+(x*9).toFixed(2)+'deg) translateY(-3px)';},{passive:true});
  }

  /* ---------- resposta na hora: vibração e contador pulando ---------- */
  document.addEventListener('click',e=>{const a=e.target.closest&&e.target.closest('[data-banca-add],[data-banca-minus],.fo-pair button');if(!a)return;try{if(!fine&&navigator.vibrate)navigator.vibrate(12);}catch{}},true);
  const bump=b=>{if(reduce)return;b.classList.remove('fo-bump');void b.offsetWidth;b.classList.add('fo-bump');};

  /* ---------- nota: fotos, título e nota fixa no computador ---------- */
  const decorateNote=()=>{
   const box=$('#bancaNote');if(!box)return;setTimeout(mascotSpots,0);
   const h=$('h3',box);if(h&&h.textContent!=='Sua nota')h.textContent='Sua nota';
   const sub=$('.sub',box);if(sub)sub.textContent='Confira antes de continuar';
   $$('.banca-note-lines .nl',box).forEach(nl=>{if($('.fo-th',nl))return;const id=$('[data-banca-note-plus]',nl)?.dataset.bancaNotePlus;const p=byId(id);if(!p)return;const im=document.createElement('img');im.className='fo-th';im.alt='';im.loading='lazy';im.src=F.thumb(p.image);im.onerror=()=>{im.onerror=null;im.src=p.image||'';};nl.prepend(im);});
   if(!$('.fo-dock-empty',box)){const e=document.createElement('div');e.className='fo-dock-empty';e.innerHTML='<img src="./imagens/onzinho.jpg?v=natal23" alt="Onzinho, mascote da Feira On">Sua cesta está vazia.<br>Toque no + pra começar.';$('.banca-note-paper',box)?.insertBefore(e,$('.banca-note-lines',box));}
  };
  const dockMQ=matchMedia('(min-width:1024px)');
  const refreshDock=()=>{
   const on=dockMQ.matches;document.body.classList.toggle('fo-dock',on);if(!on)return;
   const t=F.totals();document.body.classList.toggle('fo-empty',!t.items.length);
   if(t.items.length)F.openNote();
   decorateNote();
  };
  // saiu do tamanho de computador: a nota que estava fixa ao lado fecha, pra não cobrir a feira
  dockMQ.addEventListener?.('change',()=>{if(!dockMQ.matches){const n=$('#bancaNote');if(n)n.hidden=true;document.body.classList.remove('fo-dock','fo-empty');}refreshDock();});

  /* ---------- detalhe: zoom, o que vem na cesta, peso, combina com ---------- */
  const RULES=[
   {m:/camar|caranguej|piracu/,want:['limao','cheiro-verde','alho','coentro','cebola','tomate']},
   {m:/goma|tapioca/,want:['queijo coalho','coco']},
   {m:/queijo/,want:['goma de tapioca','banana']},
   {m:/acai/,want:['farinha de tapioca','banana']},
   {m:/alface|pepino|repolho/,want:['tomate','pepino','cebola roxa','limao']},
   {m:/tomate|cebola|pimentao/,want:['cheiro-verde','alho','pimentao','cebola']},
   {m:/mandioca|macaxeira|batata|abobora|quiabo|maxixe/,want:['cheiro-verde','cebola','alho']}
  ];
  const pairsFor=p=>{const n=norm(p.name);const r=RULES.find(x=>x.m.test(n));if(!r)return[];const all=F.products().filter(x=>String(x.id)!==String(p.id)&&!isCesta(x));const out=[];for(const w of r.want){const hit=all.find(x=>norm(x.name).startsWith(w)&&!out.includes(x)&&!r.m.test(norm(x.name)));if(hit)out.push(hit);if(out.length===3)break;}return out;};
  let infoBusy=false;
  const enhanceInfo=()=>{
   const box=$('#bancaInfo');if(!box||box.hidden)return;const body=$('.banca-info-body',box);if(!body||!body.firstElementChild||body.querySelector(':scope > .fo-mark'))return;
   infoBusy=true;const mark=document.createElement('i');mark.className='fo-mark';mark.hidden=true;body.appendChild(mark);
   const id=box.dataset.id,p=byId(id);if(!p){infoBusy=false;return;}
   // zoom na foto
   const img=$(':scope > img',body);
   if(img){const z=document.createElement('div');z.className='fo-zoom';img.before(z);z.appendChild(img);const hint=document.createElement('span');hint.className='fo-zoom-hint';hint.textContent='Toque pra ampliar';z.appendChild(hint);
    const at=e=>{const r=z.getBoundingClientRect();z.style.setProperty('--zx',((e.clientX-r.left)/r.width*100).toFixed(1)+'%');z.style.setProperty('--zy',((e.clientY-r.top)/r.height*100).toFixed(1)+'%');};
    z.addEventListener('click',e=>{at(e);z.classList.toggle('on');hint.textContent=z.classList.contains('on')?'Toque pra voltar':'Toque pra ampliar';});
    z.addEventListener('pointermove',e=>{if(z.classList.contains('on'))at(e);});if(isCestaImg(img)){img.classList.add('fo-cut');const c=document.createElement('span');c.className='fo-cap fo-cap-info';c.textContent='Imagem meramente ilustrativa';z.after(c);}}
   // o que vem na cesta (lista real cadastrada na cesta)
   const notes=$('.banca-info-notes',body);
   const lines=notes?$$('li',notes).map(li=>{const m=li.textContent.trim().match(/^•\s*([\d.,]+)\s*×\s*(.+)$/);return m?{li,q:Number(m[1].replace(',','.')),n:m[2]}:null;}).filter(Boolean):[];
   if(lines.length){const units=lines.reduce((t,x)=>t+(Number.isFinite(x.q)?x.q:0),0);const sec=document.createElement('div');sec.className='fo-sec fo-what';sec.innerHTML='<b>O que vem na cesta<small>'+lines.length+' produtos'+(Number.isInteger(units)?', '+units+' unidades':'')+'</small></b><div class="fo-pills">'+lines.map((x,i)=>'<span style="--i:'+i+'"><i>'+esc(String(x.q).replace('.',','))+'×</i>'+esc(x.n)+'</span>').join('')+'</div>';lines.forEach(x=>x.li.remove());if(!$('li',notes))notes.remove();(body.querySelector('.banca-info-desc')||body.querySelector('.banca-info-price')).after(sec);}
   // quanto você quer: pesos tirados da regra de venda cadastrada no painel
   const rule=F.rule(id);const actions=$('.banca-info-actions',body);
   if(rule&&rule.sale_unit==='kg'&&actions){const min=Number(rule.min_quantity)||0,step=Number(rule.quantity_step)||0;if(min>0&&step>0){const opts=[...new Set([min,min+step,min+step*2].map(v=>Math.round(v*1000)/1000))].filter(v=>v<=(Number(rule.max_quantity)||100));const cur=F.qty(id);const sec=document.createElement('div');sec.className='fo-sec';sec.innerHTML='<b>Quanto você quer?<small>peso aproximado</small></b><div class="fo-weights">'+opts.map(v=>'<button type="button" data-fo-w="'+v+'" class="'+(Math.abs(cur-v)<1e-9||(cur===0&&v===opts[0])?'on':'')+'">'+esc(F.label(id,v))+'<small>≈ '+esc(F.money(Math.round(v*Number(p.price)*100)/100))+'</small></button>').join('')+'</div>';actions.before(sec);
     sec.addEventListener('click',e=>{const b=e.target.closest('[data-fo-w]');if(!b)return;const want=Number(b.dataset.foW);let n=0;while(F.qty(id)<want-1e-9&&n++<80)F.add(id);n=0;while(F.qty(id)>want+1e-9&&n++<80)F.minus(id);F.openInfo(id);});}}
   // combina com (mesmas regras do balãozinho do robô, só produtos da loja)
   const pairs=pairsFor(p);
   if(pairs.length&&actions){const sec=document.createElement('div');sec.className='fo-sec';sec.innerHTML='<b>Combina com</b><div class="fo-pairs">'+pairs.map(x=>'<div class="fo-pair"><img alt="" loading="lazy" src="'+esc(F.thumb(x.image))+'"><b>'+esc(short(x.name))+'</b><span>'+esc(F.money(x.price))+' / '+esc(F.unit(x.id))+'</span><button type="button" data-fo-pair="'+esc(x.id)+'" class="'+(F.qty(x.id)>0?'ok':'')+'" aria-label="Pôr '+esc(x.name)+' na cesta">'+(F.qty(x.id)>0?'✓':'+')+'</button></div>').join('')+'</div>';actions.after(sec);
    sec.addEventListener('click',e=>{const b=e.target.closest('[data-fo-pair]');if(!b)return;F.add(b.dataset.foPair);b.classList.add('ok');b.textContent='✓';});}
   infoBusy=false;
  };

  /* ---------- pedidos sem conta: uma frase e um botão ---------- */
  const fixOrders=()=>{const msg=$('#ordersMessage');if(!msg)return;const list=$('#ordersList');const listTxt=list?list.textContent.trim():'';const signedOut=/^Entre na sua conta/.test(msg.textContent.trim())&&(!listTxt||/^Entre na sua conta/.test(listTxt));let box=$('#customerOrders .fo-orders-empty');
   if(signedOut){msg.hidden=true;if(list)list.hidden=true;if(!box){box=document.createElement('div');box.className='fo-orders-empty';box.innerHTML='<div class="ico"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 3h10a1 1 0 0 1 1 1v17l-3-2-3 2-3-2-3 2V4a1 1 0 0 1 1-1z"/><path d="M9 8h6M9 12h6"/></svg></div><p>Entre na sua conta pra acompanhar seus pedidos.</p><button type="button" data-fo-login>Entrar</button>';msg.after(box);box.querySelector('[data-fo-login]').addEventListener('click',()=>{const t=$('.mobile-nav .tab-button[data-page="Account"]')||$('[data-page="Account"]')||$('#accountButton');t?.click();});}}
   else{msg.hidden=false;if(list)list.hidden=false;box?.remove();}mascotSpots();};

  /* ---------- ícones de traço no lugar dos emojis ---------- */
  const ICON={Cestas:'<path d="M4 10h16l-1.6 9.2a1 1 0 0 1-1 .8H6.6a1 1 0 0 1-1-.8z"/><path d="M8 10l3-6M16 10l-3-6M9 14v3M12 14v3M15 14v3"/>',
   Frutas:'<path d="M12 7.5c-4-2.2-8.2.8-7.2 5.8.8 4.2 3.8 7.6 7.2 6.1 3.4 1.5 6.4-1.9 7.2-6.1 1-5-3.2-8-7.2-5.8z"/><path d="M12 7.5c0-2 1-3.6 3.2-4.3"/>',
   Verduras:'<path d="M5 19C5 10 11 5 19 5c0 8-5 14-14 14z"/><path d="M5 19l8-8"/>',
   Pescados:'<path d="M3 12c2.6-3.6 6.4-5 10.4-4 2.6.7 4.6 2.2 5.6 4-1 1.8-3 3.3-5.6 4-4 1-7.8-.4-10.4-4z"/><path d="M19 12l2.5-3v6z"/><path d="M7.5 11.2h.01"/>',
   Farinhas:'<path d="M12 21V7"/><path d="M12 8c-2-1-3-2.8-3-5 2 0 3 2 3 5zM12 8c2-1 3-2.8 3-5-2 0-3 2-3 5zM12 13c-2-.6-4-2-4-4.2 2 0 4 1.4 4 4.2zM12 13c2-.6 4-2 4-4.2-2 0-4 1.4-4 4.2zM12 18c-2-.6-4-2-4-4.2 2 0 4 1.4 4 4.2zM12 18c2-.6 4-2 4-4.2-2 0-4 1.4-4 4.2z"/>',
   Polpas:'<path d="M6 8h12l-1.4 12a1 1 0 0 1-1 .9H8.4a1 1 0 0 1-1-.9z"/><path d="M5 8h14M13 8l2-5h3"/>',
   Temperos:'<path d="M8 10h8v9a2 2 0 0 1-2 2h-4a2 2 0 0 1-2-2z"/><path d="M9 10V7a3 3 0 0 1 6 0v3"/><path d="M11 6.5h.01M13 6.5h.01M12 5h.01"/>',
   'Laticínios':'<path d="M3 14l11-8 7 3v9H3z"/><path d="M3 14h18"/><circle cx="8" cy="17" r="1"/><circle cx="15" cy="16.5" r="1.2"/>',
   Mercearia:'<path d="M5 8h14l-1 12H6z"/><path d="M9 8V6a3 3 0 0 1 6 0v2"/>',
   Bebidas:'<path d="M10 2h4v4l2 3v11a2 2 0 0 1-2 2h-4a2 2 0 0 1-2-2V9l2-3z"/><path d="M8 13h8"/>',
   Frios:'<path d="M14.5 4.5a5 5 0 0 1 3.5 8.5c-2 2-5 2.5-7 1.5l-3.2 3.2a1.8 1.8 0 1 1-2.5-2.5l3.2-3.2c-1-2-.5-5 1.5-7a5 5 0 0 1 4.5-.5z"/>',
   Limpeza:'<path d="M8 10h7v10a1 1 0 0 1-1 1H9a1 1 0 0 1-1-1z"/><path d="M9 10V6h4l1 4M13 6h3M18 4v1M19.5 6.5h1M18 8v1"/>',
   busca:'<circle cx="11" cy="11" r="6.5"/><path d="M20 20l-4.2-4.2"/>',
   relogio:'<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>',
   local:'<path d="M12 21s-6.5-5.6-6.5-11a6.5 6.5 0 0 1 13 0c0 5.4-6.5 11-6.5 11z"/><circle cx="12" cy="10" r="2.3"/>',
   moto:'<circle cx="6" cy="17" r="3"/><circle cx="18" cy="17" r="3"/><path d="M9 17h5l3-6h-4M6 14l3-5h3M15 7h3"/>',
   cesta:'<path d="M4 9h16l-1.6 9.4a1 1 0 0 1-1 .8H6.6a1 1 0 0 1-1-.8z"/><path d="M8.5 9l3-5M15.5 9l-3-5"/>',
   x:'<path d="M7 7l10 10M17 7L7 17"/>'};
  const svg=k=>'<svg class="fo-ico" viewBox="0 0 24 24" aria-hidden="true">'+(ICON[k]||'')+'</svg>';
  const robo=()=>{const r=$('#assistantNavButton svg.robo');if(!r)return null;const c=r.cloneNode(true);c.classList.add('fo-robo');c.removeAttribute('id');return c;};

  /* ---------- busca: ícone, botão de limpar, contagem e o que começa com o nome primeiro ---------- */
  const sInput=$('#bancaSearch');
  if(sInput){const lab=sInput.closest('.banca-search');const sp=lab&&$(':scope > span',lab);if(sp){sp.innerHTML=svg('busca');sp.classList.add('fo-sico');}
   if(lab&&!$('.fo-clear',lab)){const c=document.createElement('button');c.type='button';c.className='fo-clear';c.setAttribute('aria-label','Limpar busca');c.innerHTML=svg('x');c.hidden=true;lab.appendChild(c);
    c.addEventListener('click',e=>{e.preventDefault();sInput.value='';sInput.dispatchEvent(new Event('input',{bubbles:true}));sInput.focus();});
    const sync=()=>{c.hidden=!sInput.value;};sInput.addEventListener('input',sync);sync();}}
  const decorateSearch=()=>{
   const t=$('#bancaPanel .banca-sign-t');if(!t||t.dataset.fo)return;
   if(!/^🔎/.test(t.textContent.trim()))return;
   const q=(sInput&&sInput.value||'').trim();const nq=norm(q);
   const grid=$('#bancaPanel .banca-crates');const crates=grid?$$('.banca-crate',grid):[];
   t.dataset.fo='1';t.innerHTML=svg('busca')+'Busca<small>'+(crates.length?crates.length+(crates.length===1?' produto':' produtos'):'nada')+' com “'+esc(q)+'”</small>';
   if(grid&&nq){const starts=c=>{const n=norm($('.banca-tag',c)?.textContent||'');return n.startsWith(nq)?0:(n.split(/\s+/).some(w=>w.startsWith(nq))?1:2);};const sorted=crates.slice().sort((a,b)=>starts(a)-starts(b));if(sorted.some((c,i)=>c!==crates[i]))sorted.forEach(c=>grid.appendChild(c));}
   const empty=$('#bancaPanel .banca-empty');if(empty&&!empty.dataset.fo){empty.dataset.fo='1';const r=robo();empty.classList.add('fo-empty-search');if(r)empty.prepend(r);
    const req=$('#homeRequestProduct');if(req&&q){const b=document.createElement('button');b.type='button';b.className='fo-ask';b.textContent='Pedir “'+q+'” pra loja';b.addEventListener('click',()=>{const hs=$('#homeSearch');if(hs)hs.value=q;req.click();});empty.appendChild(b);}}
  };

  /* ---------- legenda "imagem ilustrativa" fora da foto das cestas ---------- */
  const isCestaImg=im=>/\/imagens\/cestas\//.test(im.getAttribute('src')||'');
  const capCrates=()=>{$$('#bancaPanel .banca-crate .banca-take > img').forEach(im=>{if(!isCestaImg(im)||im.classList.contains('fo-cut'))return;im.classList.add('fo-cut');const c=document.createElement('span');c.className='fo-cap';c.textContent='Imagem ilustrativa';im.after(c);});};

  /* ---------- faixa de confiança: só fatos que a própria loja publica nos termos ---------- */
  // Horário, retirada grátis, taxa antes de pagar e pedido mínimo estão nos Termos de Uso da loja.
  // Área de entrega não está publicada: só aparece na prévia, como [PREENCHER].
  const topBox=$('#bancaHome .banca-top');
  if(topBox&&!$('.fo-trust',topBox)){
   const facts=[['relogio','Seg a sáb, 6h às 13h'],['local','Retirada grátis na feira'],['moto','Taxa de entrega aparece antes de pagar'],['cesta','Pedido mínimo R$ 30']];
   if(window.__FEIRA_PREVIA)facts.push(['local','Área de entrega: [PREENCHER]']);
   const strip=document.createElement('div');strip.className='fo-trust';strip.setAttribute('role','list');strip.setAttribute('aria-label','Como a loja funciona');
   strip.innerHTML=facts.map((f,i)=>'<span role="listitem" class="'+(i===0?'on':'')+'">'+svg(f[0])+esc(f[1])+'</span>').join('');
   topBox.appendChild(strip);
   // no celular mostra um fato por vez, trocando devagar; no computador mostra todos
   if(!reduce){let i=0;const items=$$('span',strip);setInterval(()=>{if(document.hidden||matchMedia('(min-width:1024px)').matches)return;items[i].classList.remove('on');i=(i+1)%items.length;items[i].classList.add('on');},3800);}
  }

  /* ---------- mascote e a linha do assistente antes de entrar ---------- */
  let askedAssistant=0;
  document.addEventListener('click',e=>{if(e.target.closest&&e.target.closest('#assistantNavButton,[data-tip-ask]'))askedAssistant=Date.now();},true);
  const acc=$('#accountModal');
  const gate=()=>{if(!acc)return;const open=acc.classList.contains('open');const old=$('.fo-gate',acc);
   if(!open){if(old)old.parentNode.removeChild(old);return;}
   if(old||Date.now()-askedAssistant>4000||acc.classList.contains('session-logged-in'))return;
   const h=$('#accountTitle',acc);if(!h)return;const g=document.createElement('div');g.className='fo-gate';const r=robo();if(r)g.appendChild(r);const p=document.createElement('p');p.textContent='Entre na sua conta pra falar com o assistente.';g.appendChild(p);h.before(g);};
  if(acc)new MutationObserver(gate).observe(acc,{attributes:true,attributeFilter:['class']});
  const mascotSpots=()=>{
   const de=$('#bancaNote .fo-dock-empty');if(de&&!$('.fo-robo',de)){const r=robo();const old=$('svg',de);if(r&&old)old.replaceWith(r);}
   const oe=$('#customerOrders .fo-orders-empty .ico');if(oe&&!$('.fo-robo',oe)){const r=robo();if(r){oe.textContent='';oe.appendChild(r);}}
  };


  /* ---------- ajustes da auditoria 17/12/2026 ---------- */
  const ICO={
   scale:'<svg class="fo-ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4v3M6 7h12M6 7l-2.5 6a3.5 3.5 0 0 0 5 0L6 7zM18 7l-2.5 6a3.5 3.5 0 0 0 5 0L18 7zM12 7v10M8 20h8"/></svg>',
   tag:'<svg class="fo-ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 12V4a1 1 0 0 1 1-1h8l9 9-8 8-9-9z"/><circle cx="8" cy="8" r="1.6"/></svg>',
   trash:'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v6M14 11v6"/></svg>',
   star:'<svg class="fo-ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3l2.7 5.6 6.1.8-4.5 4.2 1.1 6L12 16.7 6.6 19.6l1.1-6L3.2 9.4l6.1-.8z"/></svg>'};
  const swapText=(root,from,to)=>{root.querySelectorAll('*').forEach(el=>{if(el.children.length)return;if(el.textContent.includes(from))el.textContent=el.textContent.split(from).join(to);});};
  const polish=()=>{
   // metáfora única: cesta (sem balcão/caixote nos textos visíveis)
   $$('.banca-info-add,.bc-add').forEach(b=>{if(/balcão/.test(b.textContent))b.textContent=b.textContent.replace('Pôr tudo no balcão','Pôr tudo na cesta').replace('Pôr no balcão','Pôr na cesta');});
   $$('.store-notice,#storeNotice,.toast,[role="status"]').forEach(el=>{if(/caixote|no balcão/.test(el.textContent)&&!el.children.length)el.textContent=el.textContent.replace('Toque num caixote pra pegar','Toque no + pra começar').replace('no balcão!','na cesta!');});
   // emojis viram ícones de linha
   $$('#bancaInfo .banca-info-notes li').forEach(li=>{if(li.dataset.foIco)return;const t=li.textContent.trim();
    if(t.startsWith('⚖')){li.dataset.foIco='1';li.innerHTML=ICO.scale+'<span>'+esc(t.replace(/^⚖️?\s*/,''))+'</span>';}
    else if(t.startsWith('🏷')){li.dataset.foIco='1';li.innerHTML=ICO.tag+'<span>'+esc(t.replace(/^🏷️?\s*/,'').replace(/(R\$ [\d.,]+) a partir de ([\d.,]+) (kg|un)\b/,'$1/$3 a partir de $2 $3'))+'</span>';}});
   $$('#bancaNote .nl-c .rm').forEach(b=>{if(!b.dataset.foIco){b.dataset.foIco='1';b.innerHTML=ICO.trash;}});
   $$('#bancaPanel .banca-vars-pills button').forEach(b=>{if(b.textContent.includes('⭐')&&!b.dataset.foIco){b.dataset.foIco='1';b.innerHTML=b.innerHTML.replace('⭐',ICO.star);}});
   const tipMsg=$('#bancaTip .tip-msg b');if(tipMsg&&tipMsg.textContent.includes('⭐'))tipMsg.textContent=tipMsg.textContent.replace(/\s*⭐\s*/,'');
   // Onzinho no Assistente
   const head=$('#assistantSheet .assistant-heading');
   if(head&&!$('.fo-onzinho',head)){const im=document.createElement('img');im.className='fo-onzinho';im.src='./imagens/onzinho.jpg?v=natal23';im.alt='Onzinho, mascote da Feira On';head.prepend(im);}
   // rodapé institucional (só fatos já publicados na loja)
   const home=$('#bancaHome');
   if(home&&!$('.fo-footer',home)){const f=document.createElement('footer');f.className='fo-footer';
    f.innerHTML='<b>Feira On Delivery · Manaus, AM</b><br>Retirada: Av. Lourenço da Silva Braga, 700 · Segunda a sábado, 6h às 13h<br>Pedido mínimo de R$ 30,00 em produtos<br><a href="#termos" data-legal-page="termos">Termos de uso</a> · <a href="#privacidade" data-legal-page="privacidade">Política de privacidade</a>';
    home.appendChild(f);}
  };
  // skeleton até os primeiros cartões chegarem
  const panel0=$('#bancaPanel');
  if(panel0&&!$('.banca-crate',panel0)){const sk=document.createElement('div');sk.className='fo-skel';sk.setAttribute('aria-hidden','true');sk.innerHTML='<i></i>'.repeat(6);panel0.appendChild(sk);
   const kill=()=>{if($('.banca-crate',panel0)){sk.remove();return true;}return false;};
   const so=new MutationObserver(()=>{if(kill())so.disconnect();});so.observe(panel0,{childList:true,subtree:true});setTimeout(()=>{sk.remove();so.disconnect();},20000);}
  let polishBusy=false;
  const runPolish=()=>{if(polishBusy)return;polishBusy=true;try{polish();}catch{}polishBusy=false;};
  new MutationObserver(runPolish).observe(document.body,{childList:true,subtree:true});
  runPolish();

  /* ---------- observadores ---------- */
  let lastCount=-1;
  const onBasket=()=>{const t=F.totals();const n=t.items.length;const btn=$('#bancaBasket [data-banca-note]');if(btn&&lastCount===0&&n>0&&!reduce){btn.classList.remove('fo-ready');void btn.offsetWidth;btn.classList.add('fo-ready');}lastCount=n;refreshDock();};
  const panel=$('#bancaPanel'),tabs=$('#bancaHome .banca-tabs');
  // o total do balcão pulsa quando muda, pra confirmar que o produto entrou ou saiu
  const tot=document.querySelector('#bancaBasket [data-banca-total]');
  if(tot){let last=tot.textContent;new MutationObserver(()=>{if(tot.textContent!==last){last=tot.textContent;bump(tot.closest('.banca-sum')||tot);}}).observe(tot,{childList:true,characterData:true,subtree:true});}
  if(panel)new MutationObserver(muts=>{decorateCrates();muts.forEach(m=>{const b=m.target.nodeType===3?m.target.parentElement:m.target;if(b&&b.matches&&b.matches('.banca-badge b'))bump(b.parentElement);});}).observe(panel,{childList:true,subtree:true,characterData:true});
  if(tabs)new MutationObserver(decorateTabs).observe(tabs,{childList:true});
  const total=$('#bancaBasket [data-banca-total]');if(total)new MutationObserver(onBasket).observe(total,{childList:true,characterData:true,subtree:true});
  const lines=$('#bancaNote .banca-note-lines');if(lines)new MutationObserver(decorateNote).observe(lines,{childList:true});
  const info=$('#bancaInfo');if(info)new MutationObserver(()=>{if(!infoBusy)enhanceInfo();}).observe(info,{childList:true,subtree:true,attributes:true,attributeFilter:['hidden']});
  const om=$('#customerOrders');if(om)new MutationObserver(()=>{if(!om.contains(document.activeElement)||true)fixOrders();}).observe(om,{childList:true,characterData:true,subtree:true});
  decorateTabs();decorateCrates();decorateNote();fixOrders();onBasket();mascotSpots();
 });
})();
