const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');

const cestaProduct = { id:'m-5', name:'Cesta Básica com 14 itens', price:79.9, category:'Cestas', cesta_comp:'comp1', image:'', available:true, resale_enabled:false, resale_price:null, resale_min_qty:null, resale_unit:'un' };
const products = [
  { id:'m-1', name:'Café Maratá 250 g', price:13.46, old_price:null, category:'Mercearia', image:'', available:true, resale_enabled:false, resale_price:null, resale_min_qty:null, resale_unit:'un', variant_group:'cafe', variant_label:'Econômico', variant_rank:1 },
  { id:'m-2', name:'Café Pilão 250 g', price:19.99, old_price:null, category:'Mercearia', image:'', available:true, resale_enabled:false, resale_price:null, resale_min_qty:null, resale_unit:'un', variant_group:'cafe', variant_label:'Mais vendido', variant_rank:2 },
  { id:'m-3', name:'Café Santa Clara 250 g', price:23.79, old_price:null, category:'Mercearia', image:'', available:true, resale_enabled:false, resale_price:null, resale_min_qty:null, resale_unit:'un', variant_group:'cafe', variant_label:'Premium', variant_rank:3 },
  { id:'m-4', name:'Sal refinado Lebre 1 kg', price:4.09, old_price:5.09, category:'Mercearia', image:'', available:true, resale_enabled:false, resale_price:null, resale_min_qty:null, resale_unit:'un' },
  { id:'f-01', name:'Banana prata (palma)', price:7.99, old_price:null, category:'Frutas', image:'', available:true, resale_enabled:false, resale_price:null, resale_min_qty:null, resale_unit:'un' },
  { id:'f-02', name:'Mamão (kg)', price:11.99, old_price:null, category:'Frutas', image:'', available:true, resale_enabled:false, resale_price:null, resale_min_qty:null, resale_unit:'kg' },
  { id:'f-03', name:'Uva (500g)', price:11.99, old_price:null, category:'Frutas', image:'', available:true, resale_enabled:false, resale_price:null, resale_min_qty:null, resale_unit:'un' },
  { id:'v-01', name:'Cebola (kg)', price:13.99, old_price:null, category:'Verduras e legumes', image:'', available:true, resale_enabled:false, resale_price:null, resale_min_qty:null, resale_unit:'kg' },
  { id:'v-02', name:'Cheiro-verde (maço)', price:2.99, old_price:null, category:'Verduras e legumes', image:'', available:true, resale_enabled:false, resale_price:null, resale_min_qty:null, resale_unit:'un' },
  { id:'p-01', name:'Camarão 10g (kg)', price:59.99, old_price:null, category:'Pescados e frutos do mar', image:'', available:true, resale_enabled:false, resale_price:null, resale_min_qty:null, resale_unit:'kg' },
];
const rules = [];

(async () => {
  const root = process.cwd();
  const source = fs.readFileSync(path.join(root, 'loja.html'), 'utf8');
  const helper = fs.readFileSync(path.join(root, 'loja-delivery-ui.js'), 'utf8').replace(/\bexport\s+/g, '');
  const calendar = fs.readFileSync(path.join(root, 'supabase/functions/_shared/commercial-calendar.js'), 'utf8').replace(/\bexport\s+/g, '');
  const schedule = fs.readFileSync(path.join(root, 'supabase/functions/_shared/store-schedule.js'), 'utf8').replace(/^import .*commercial-calendar\.js.*;\s*/m, '').replace(/\bexport\s+/g, '');
  const bannerSchedule = fs.readFileSync(path.join(root, 'supabase/functions/_shared/store-banner-schedule.js'), 'utf8').replace(/\bexport\s+/g, '');
  const bootstrap = '<script>' +
    'window.__testSupabase={' +
    'auth:{getSession:async()=>({data:{session:null},error:null}),onAuthStateChange:()=>({data:{subscription:{unsubscribe(){}}}}),signOut:async()=>({error:null})},' +
    'from:table=>{const q={select(){return q},eq(){return q},neq(){return q},in(){return q},order(){return q},limit(){return q},range(){return q},gte(){return q},lte(){return q},or(){return q},not(){return q},is(){return q},insert(){return q},update(){return q},delete(){return q},upsert(){return q},maybeSingle:async()=>({data:null,error:null}),single:async()=>({data:null,error:null}),then(ok,fail){const data=table==="cesta_itens"?[{"cesta_id":"comp1","product_id":"x","quantidade":2,"sort_order":1,"products":{"name":"Arroz Granbon 1 kg"}},{"cesta_id":"comp1","product_id":"y","quantidade":1,"sort_order":2,"products":{"name":"Feijão carioca 1 kg"}}]:table==="cestas"?[{"id":"hortifruti","nome":"Cesta Hortifrúti da semana","descricao":"O básico da feira.","emoji":"🥬","sort_order":1,"cesta_itens":[{"product_id":"f-01","quantidade":1,"sort_order":1},{"product_id":"v-01","quantidade":1,"sort_order":2},{"product_id":"v-02","quantidade":2,"sort_order":3},{"product_id":"nao-existe","quantidade":1,"sort_order":4}]}]:table==="product_sales_rules"?[{"product_id":"f-02","sale_unit":"kg","quantity_step":0.5,"min_quantity":0.5,"max_quantity":100,"allow_value_sale":true,"value_min_kg":0.5},{"product_id":"v-01","sale_unit":"kg","quantity_step":0.5,"min_quantity":0.5,"max_quantity":100,"allow_value_sale":false,"value_min_kg":0.5},{"product_id":"p-01","sale_unit":"kg","quantity_step":0.5,"min_quantity":0.5,"max_quantity":100,"allow_value_sale":false,"value_min_kg":0.5}]:[];return Promise.resolve({data,error:null}).then(ok,fail)}};return q;},' +
    'rpc:async()=>({data:false,error:null}),functions:{invoke:async()=>({data:{},error:null})},' +
    'storage:{from:()=>({upload:async()=>({data:{},error:null}),remove:async()=>({data:[],error:null}),getPublicUrl:()=>({data:{publicUrl:""}})})},' +
    'channel:()=>({on(){return this},subscribe(){return this}}),removeChannel:async()=>({})' +
    '};window.FeiraTurnstile={create:()=>({init(){},getToken:()=>"",reset(){},setRequired(){},isRequired:()=>false,fail(){},ready:async()=>true})};' +
    'window.FeiraLalamoveMap={mountAll(){}};' +
    '</script>';
  let html = source
    .replace(/<script>[\s\S]*?serviceWorker\.register[\s\S]*?<\/script>/i, '')
    .replace(/<link rel="manifest"[^>]*>/gi, '')
    .replace(/<link rel="preconnect"[^>]*>/gi, '')
    .replace(/<link href="https:\/\/fonts\.googleapis\.com[^>]*>/gi, '')
    .replace(/<script src="\.\/turnstile\.js" defer><\/script>/i, '')
    .replace(/<script src="\.\/lalamove-map\.js"><\/script>/i, '');
  html = html.replace(/<script type="module">([\s\S]*?)<\/script>/i, (_all, code) => {
    code = code.replace(/^\s*import\s*\{\s*createClient\s*\}\s*from\s*['"]https:\/\/esm\.sh\/@supabase\/supabase-js@2\.117\.1['"];\s*/m, '');
    code = code.replace(/^\s*import\s*\{[^}]+\}\s*from\s*['"]\.\/loja-delivery-ui\.js[^'"]*['"];\s*/m, '');
    code = code.replace(/^\s*import\s*\{\s*getStoreSchedule\s*\}\s*from\s*['"]\.\/supabase\/functions\/_shared\/store-schedule\.js[^'"]*['"];\s*/m, '');
    code = code.replace(/^\s*import\s*\{\s*getCommercialSchedule\s*\}\s*from\s*['"]\.\/supabase\/functions\/_shared\/commercial-calendar\.js[^'"]*['"];\s*/m, '');
    code = code.replace(/^\s*import\s*\{\s*isStoreBannerScheduleActive\s*\}\s*from\s*['"]\.\/supabase\/functions\/_shared\/store-banner-schedule\.js[^'"]*['"];\s*/m, '');
    code = code.replace(/const supabase=createClient\([\s\S]*?\);\s*/, 'const supabase=window.__testSupabase;\n');
    return '<script>' + code + '</script>';
  });
  html = html.replace('<body', bootstrap + '<script>' + calendar + '</script><script>' + schedule + '</script><script>' + helper + '</script><script>' + bannerSchedule + '</script><body');

  const browser = await chromium.launch({ headless:true });
  try {
    const open = async (url, extra=[]) => {
      const list = products.concat(extra);
      const page = await browser.newPage({ viewport:{width:390,height:844}, deviceScaleFactor:1 });
      const errors = [];
      await page.addInitScript(() => { try { localStorage.setItem('feira_cookie_consent_v1','accepted'); } catch (_) {} });
      page.on('pageerror', e => errors.push('pageerror: '+e.message));
      page.on('console', m => { if(m.type()==='error') errors.push('console.error: '+m.text()); });
      await page.route('**/*', route => route.fulfill({status:200,body:''}));
      await page.route(u => u.hostname==='juhwdevvwstmyxyyagzh.supabase.co' && u.pathname==='/rest/v1/products',
        route => route.fulfill({status:200,contentType:'application/json',body:JSON.stringify(list)}));
      await page.route(u => u.hostname==='127.0.0.1' && u.pathname==='/loja.html', route => route.fulfill({status:200,contentType:'text/html',body:html}));
      await page.goto(url,{waitUntil:'domcontentloaded'});
      await page.waitForFunction(() => n => document.querySelectorAll('#homeProductSections .product').length===n, list.length, {timeout:15000});
      return {page,errors};
    };
    // sem a flag: loja de sempre
    { const {page,errors} = await open('http://127.0.0.1/loja.html');
      assert.equal(await page.locator('#bancaHome').isVisible(), false, 'modo feira escondido sem flag');
      assert.equal(await page.locator('#homeProductSections').isVisible(), true, 'loja de sempre visível');
      assert.deepEqual(errors, [], errors.join('\n')); await page.close(); }
    // com a flag: a loja vira a feira por setores
    const {page,errors} = await open('http://127.0.0.1/loja.html?banca=1');
    await page.waitForSelector('#bancaHome .banca-crate');
    assert.equal(await page.locator('#homeProductSections').isVisible(), false, 'lista antiga escondida');
    assert.equal(await page.locator('.mobile-nav').isVisible(), true, 'menu de baixo continua');
    assert.match(await page.locator('.mobile-nav .tab-button[data-page="Home"]').textContent(), /Feira/);
    assert.match(await page.locator('.mobile-nav .tab-button[data-page="Cart"]').textContent(), /Cesta/);
    await page.locator('.banca-tabs button',{hasText:'Cestas'}).waitFor({timeout:5000});
    assert.deepEqual((await page.locator('.banca-tabs button').allTextContents()).map(t=>t.replace(/^[^A-Za-zÀ-ú]+/,'')), ['Cestas','Frutas','Verduras','Pescados','Mercearia']);
    assert.match(await page.locator('.banca-sign').textContent(), /Setor das Frutas/);
    assert.equal(await page.locator('#bancaBasket').isVisible(), true, 'balcão visível');
    assert.equal(await page.locator('[data-banca-note]').isDisabled(), true, 'nota desabilitada com cesta vazia');
    // detalhes (i): descrição, como quer e pedir por valor
    assert.equal(await page.locator('.banca-rs').count(), 0, 'sem R$ no caixote');
    await page.locator('[data-banca-info="f-02"]').click();
    await page.waitForSelector('#bancaInfo:not([hidden])');
    assert.equal(await page.locator('#bancaInfo [data-value-open]').count(), 1, 'pedir por valor no i');
    await page.locator('#bancaInfo [data-banca-pref-chip]').first().click();
    const chipVal = await page.locator('#bancaInfo [data-banca-pref-chip]').first().getAttribute('data-value');
    assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('feiraja_cart_preferences_v1')||'{}')['f-02']?.note), chipVal, 'resposta rápida salva');
    await page.locator('#bancaInfo [data-banca-pref-note]').fill('sem manchas');
    assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('feiraja_cart_preferences_v1')||'{}')['f-02']?.note), 'sem manchas', 'texto livre salvo');
    await page.locator('#bancaInfo [data-banca-pref-sub][data-value="remove"]').click();
    assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('feiraja_cart_preferences_v1')||'{}')['f-02']?.substitution), 'remove');
    await page.locator('#bancaInfo [data-value-open]').click();
    await page.waitForSelector('#valueSaleSheet.open');
    await page.locator('#valueSaleClose').click();
    await page.locator('[data-banca-add="f-01"]').click();
    await page.locator('[data-banca-add="f-01"]').click();
    await page.locator('[data-banca-add="f-02"]').click();
    await page.waitForTimeout(700);
    const cart = await page.evaluate(() => JSON.parse(localStorage.getItem('feiraja_cart_v1')||'{}'));
    assert.deepEqual(cart, {'f-01':2,'f-02':0.5}, 'carrinho real atualizado: '+JSON.stringify(cart));
    assert.equal((await page.locator('[data-banca-count]').textContent()).trim(), '2 itens');
    assert.match((await page.locator('[data-banca-total]').textContent()).replace(/\u00a0/g,' '), /R\$ 21,98/);
    assert.equal(await page.locator('[data-banca-id="f-01"] .banca-badge').isVisible(), true);
    assert.equal(await page.locator('.legal-footer').isVisible(), false, 'rodapé escondido na feira');
    await page.screenshot({path:'/tmp/banca-1.png'});
    // detalhes do produto (i)
    await page.locator('[data-banca-info="f-03"]').click();
    await page.waitForSelector('#bancaInfo:not([hidden])');
    assert.match(await page.locator('#bancaInfo h3').textContent(), /Uva/);
    await page.locator('[data-banca-info-close]').click();
    assert.equal(await page.locator('#bancaInfo').isVisible(), false);
    await page.locator('[data-banca-minus="f-01"]').click();
    assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('feiraja_cart_v1'))['f-01']), 1);
    // trocar de setor pela aba
    await page.locator('#bancaHome .banca-tabs button',{hasText:'Pescados'}).click();
    assert.match(await page.locator('.banca-sign').textContent(), /Setor dos Pescados/);
    assert.match(await page.locator('.banca-tabs button.on').textContent(), /Pescados/);
    // busca
    await page.locator('#bancaSearch').fill('cebo');
    assert.equal(await page.locator('#bancaPanel .banca-crate').count(), 1);
    await page.locator('#bancaSearch').fill('');
    await page.screenshot({path:'/tmp/banca-2.png'});
    // nota da feira (janelinha) com − / + / remover
    await page.locator('[data-banca-note]').click();
    await page.waitForSelector('#bancaNote:not([hidden])');
    assert.equal(await page.locator('.banca-note-lines > div').count(), 2);
    assert.match(await page.locator('.banca-note-msg').textContent(), /Produtos de qualidade/);
    await page.locator('[data-banca-note-plus="f-01"]').click();
    assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('feiraja_cart_v1'))['f-01']), 2);
    await page.locator('[data-banca-note-minus="f-01"]').click();
    assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('feiraja_cart_v1'))['f-01']), 1);
    await page.screenshot({path:'/tmp/banca-3.png'});
    await page.locator('[data-banca-note-remove="f-02"]').click();
    await page.waitForTimeout(300);
    assert.equal(await page.locator('.banca-note-lines > div').count(), 1, 'remover tira da nota');
    // abaixo do mínimo: botão avisa e fica travado
    assert.equal(await page.locator('[data-banca-checkout]').isDisabled(), true, 'abaixo do mínimo trava');
    assert.match(await page.locator('[data-banca-checkout]').textContent(), /Faltam/);
    await page.locator('[data-banca-note-close]').click();
    // aba Cesta abre a nota
    await page.locator('.mobile-nav .tab-button[data-page="Cart"]').click();
    await page.waitForSelector('#bancaNote:not([hidden])');
    assert.equal(await page.locator('#pageHome').evaluate(e=>e.classList.contains('active')), true, 'continua na feira');
    // acima do mínimo: Continuar abre o checkout
    for (let i=0;i<3;i++) await page.locator('[data-banca-note-plus="f-01"]').click();
    assert.equal(await page.locator('[data-banca-checkout]').isDisabled(), false);
    assert.match(await page.locator('[data-banca-checkout]').textContent(), /Continuar/);
    await page.locator('[data-banca-checkout]').click();
    await page.waitForFunction(() => document.querySelector('#modal.open,#accountModal.open'), null, {timeout:5000});
    assert.deepEqual(errors, [], errors.join('\n'));
    // balãozinho do robô: sugere o que combina, + põe na cesta, ✕ fecha
    { const {page:tp,errors:te} = await open('http://127.0.0.1/loja.html?banca=1&balao=1');
      await tp.waitForSelector('#bancaHome .banca-crate');
      await tp.locator('#bancaHome .banca-tabs button',{hasText:'Pescados'}).click();
      await tp.locator('[data-banca-add="p-01"]').click();
      await tp.waitForSelector('#bancaTip.show', {timeout:5000});
      const msg = await tp.locator('#bancaTip .tip-msg b').textContent();
      assert.match(msg, /cheiro-verde/i, 'sugere cheiro-verde: '+msg);
      assert.match(msg, /camarão/i, 'fala do camarão: '+msg);
      assert.doesNotMatch(await tp.locator('#bancaTip').textContent(), /frete|entrega|prazo|taxa/i, 'sem frete/prazo/taxa no balão');
      const tip = await tp.locator('#bancaTip .tip-card').boundingBox(), basket = await tp.locator('#bancaBasket').boundingBox();
      assert.ok(tip.y + tip.height <= basket.y, 'balão acima do balcão');
      await tp.screenshot({path:'/tmp/banca-tip.png'});
      await tp.locator('#bancaTip [data-tip-add="v-02"]').click();
      assert.ok(await tp.evaluate(() => JSON.parse(localStorage.getItem('feiraja_cart_v1'))['v-02'] > 0), '+ do balão põe na cesta');
      await tp.locator('#bancaTip [data-tip-close]').click();
      await tp.waitForTimeout(300);
      assert.equal(await tp.locator('#bancaTip').isVisible(), false, '✕ fecha o balão');
      assert.deepEqual(te, [], te.join('\n')); await tp.close(); }
    // marcas: um cartão com 3 opções, troca a marca e põe a escolhida na cesta
    { const {page:mp,errors:me} = await open('http://127.0.0.1/loja.html?banca=1', [cestaProduct]);
      await mp.waitForSelector('#bancaHome .banca-crate');
      await mp.locator('#bancaHome .banca-tabs button', {hasText:'Mercearia'}).click();
      assert.equal(await mp.locator('#bancaPanel .banca-crate').count(), 2, 'café vira 1 cartão + sal');
      assert.match(await mp.locator('[data-banca-id="m-2"] .banca-tag').textContent(), /Pilão/, 'padrão é o mais vendido');
      assert.equal(await mp.locator('[data-banca-id="m-2"] .banca-vars-pills button').count(), 3);
      await mp.locator('[data-banca-id="m-2"] [data-banca-variant="m-1"]').click();
      await mp.waitForSelector('[data-banca-id="m-1"]');
      assert.match(await mp.locator('[data-banca-id="m-1"] .banca-vars small').textContent(), /Econômico/);
      await mp.locator('[data-banca-add="m-1"]').click();
      assert.ok(await mp.evaluate(() => JSON.parse(localStorage.getItem('feiraja_cart_v1'))['m-1'] > 0), 'marca escolhida vai pra cesta');
      assert.equal((await mp.locator('[data-banca-id="m-4"] .banca-pct').textContent()).trim(), '-20%', 'promoção mostra % verde');
      assert.match(await mp.locator('[data-banca-id="m-4"] .banca-price s').textContent(), /5,09/, 'preço antigo riscado');
      assert.equal(await mp.locator('[data-banca-id="m-1"] .banca-pct').count(), 0, 'sem promoção, sem %');
      await mp.screenshot({path:'/tmp/banca-marcas.png'});
      // cestas prontas: aba própria, item inexistente some, botão põe tudo no balcão
      await mp.locator('#bancaHome .banca-tabs button', {hasText:'Cestas'}).click();
      await mp.waitForSelector('#bancaPanel .banca-cesta');
      assert.equal(await mp.locator('#bancaPanel .banca-cesta li').count(), 3, 'só itens que existem');
      await mp.locator('[data-banca-cesta="hortifruti"]').click();
      const cartC = await mp.evaluate(() => JSON.parse(localStorage.getItem('feiraja_cart_v1')));
      assert.ok(cartC['f-01']>0 && cartC['v-01']>0 && cartC['v-02']>=2, 'cesta inteira no balcão: '+JSON.stringify(cartC));
      await mp.screenshot({path:'/tmp/banca-cestas.png'});
      // toda cesta mostra a lista de itens e o "Como você quer?" (mesmo padrão dos kits)
      await mp.locator('#bancaPanel [data-banca-info="m-5"]').first().click();
      await mp.waitForSelector('#bancaInfo:not([hidden])');
      const infoTxt = await mp.locator('#bancaInfo').textContent();
      assert.match(infoTxt, /2 × Arroz Granbon 1 kg/, 'lista de itens da cesta');
      assert.match(infoTxt, /Feijão carioca/, 'lista completa');
      assert.ok(await mp.locator('#bancaInfo .banca-pref').count() > 0, 'cesta tem Como você quer');
      await mp.screenshot({path:'/tmp/banca-cesta-info.png'});
      assert.deepEqual(me, [], me.join('\n')); await mp.close(); }
    console.log('modo-feira ok');
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exit(1); });
