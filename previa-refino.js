/* Refino de fluidez da Feira On (prévia). Só é carregado por previa.html. */
(()=>{
 if(!window.__FEIRA_PREVIA)return;
 const tag=document.createElement('div');tag.className='previa-ribbon';tag.textContent='PRÉVIA';document.body.appendChild(tag);
 // A prévia usa o mesmo banco e o mesmo Pix da loja: o pedido final não sai daqui.
 document.addEventListener('click',e=>{
  const b=e.target.closest&&e.target.closest('#submitOrder');
  if(!b)return;
  e.preventDefault();e.stopImmediatePropagation();
  alert('Prévia: o pedido não é enviado daqui. Use a loja oficial para comprar.');
 },true);
})();
