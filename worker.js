/* MN Luxury: SSLCommerz payment server (Cloudflare Worker, free plan is enough)
   Environment variables to set in Cloudflare (Settings > Variables):
     STORE_ID      = mnlux6b294413f2642        (your SSLCommerz store id)
     STORE_PASSWD  = (your SSLCommerz store password, add it as an ENCRYPTED secret, never put it in the website)
     SECRET        = (any long random text, used to sign the payment result)
     SITE_URL      = https://mnluxury.shop     (no slash at the end)
     SSL_LIVE      = 0                         (0 = sandbox test, 1 = real live payments)
*/
const SIZES={30:699,50:999,100:1699};      // price per size, same for every product (keep in sync with the website)
const ok=(o,s=200,h={})=>new Response(JSON.stringify(o),{status:s,headers:{'Content-Type':'application/json',...h}});
const hex=b=>[...new Uint8Array(b)].map(x=>x.toString(16).padStart(2,'0')).join('');
async function sign(env,t,a){const k=await crypto.subtle.importKey('raw',new TextEncoder().encode(env.SECRET),{name:'HMAC',hash:'SHA-256'},false,['sign']);return hex(await crypto.subtle.sign('HMAC',k,new TextEncoder().encode(t+'|'+a)))}
const gw=env=>env.SSL_LIVE==='1'?'https://securepay.sslcommerz.com':'https://sandbox.sslcommerz.com';
const METHODS={bKash:'bkash',Nagad:'nagad',Upay:'upay',Card:'visacard,mastercard,amexcard'};

export default{async fetch(req,env){
  const u=new URL(req.url),cors={'Access-Control-Allow-Origin':env.SITE_URL,'Access-Control-Allow-Headers':'content-type','Access-Control-Allow-Methods':'GET,POST,OPTIONS'};
  if(req.method==='OPTIONS')return new Response(null,{headers:cors});
  try{
  /* 1. Website asks us to start a payment */
  if(u.pathname==='/init'&&req.method==='POST'){
    const b=await req.json();
    let sub=0;for(const i of (b.items||[])){const p=SIZES[i.ml];if(!p||!(i.qty>0)||i.qty>20)return ok({error:'Invalid cart'},400,cors);sub+=p*i.qty}
    const amount=Number(b.amount);
    // the website may apply the 10% first-order discount, nothing lower than that is accepted
    if(!(sub>0)||amount>sub||amount<Math.round(sub*0.9)-1)return ok({error:'Amount mismatch'},400,cors);
    const p=new URLSearchParams({store_id:env.STORE_ID,store_passwd:env.STORE_PASSWD,total_amount:amount.toFixed(2),currency:'BDT',tran_id:String(b.tran_id),
      success_url:u.origin+'/success',fail_url:u.origin+'/fail',cancel_url:u.origin+'/cancel',ipn_url:u.origin+'/ipn',
      cus_name:b.name||'Customer',cus_email:b.email||'customer@mnluxury.shop',cus_add1:b.address||'Dhaka',cus_city:'Dhaka',cus_country:'Bangladesh',cus_phone:b.phone||'01700000000',
      shipping_method:'NO',product_name:'MN Luxury Perfume',product_category:'Perfume',product_profile:'general'});
    if(METHODS[b.method])p.set('multi_card_name',METHODS[b.method]);
    const r=await fetch(gw(env)+'/gwprocess/v4/api.php',{method:'POST',body:p});const j=await r.json();
    if(j.status==='SUCCESS'&&j.GatewayPageURL)return ok({url:j.GatewayPageURL},200,cors);
    return ok({error:j.failedreason||'Could not start payment'},400,cors);
  }
  /* 2. SSLCommerz sends the customer back here after paying: we double-check with SSLCommerz */
  if(u.pathname==='/success'){
    const f=await req.formData(),val=f.get('val_id'),tran=f.get('tran_id');
    const v=await (await fetch(gw(env)+'/validator/api/validationserverAPI.php?val_id='+encodeURIComponent(val)+'&store_id='+env.STORE_ID+'&store_passwd='+env.STORE_PASSWD+'&format=json')).json();
    if((v.status==='VALID'||v.status==='VALIDATED')&&v.tran_id===tran&&v.currency_type==='BDT'){
      const amt=Math.round(Number(v.amount));return Response.redirect(env.SITE_URL+'/?pay=success&tran='+tran+'&amt='+amt+'&sig='+await sign(env,tran,amt),303)}
    return Response.redirect(env.SITE_URL+'/?pay=fail&tran='+tran,303);
  }
  if(u.pathname==='/fail')return Response.redirect(env.SITE_URL+'/?pay=fail',303);
  if(u.pathname==='/cancel')return Response.redirect(env.SITE_URL+'/?pay=cancel',303);
  if(u.pathname==='/ipn')return new Response('ok');
  /* 3. The website checks that the "success" link is genuine */
  if(u.pathname==='/verify'){
    const t=u.searchParams.get('tran'),a=u.searchParams.get('amt'),s=u.searchParams.get('sig');
    if(t&&a&&s&&s===await sign(env,t,a))return ok({ok:true,amount:Number(a),tran:t},200,cors);
    return ok({ok:false},200,cors);
  }
  return new Response('MN Luxury payment server',{headers:cors});
  }catch(e){return ok({error:'Server error'},500,cors)}
}}
