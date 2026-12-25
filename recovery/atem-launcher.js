(() => {
  let nav = null, authorized = false, checking = false, retryAt = 0, opened = false, bundle = null;
  function close() {
    if (!opened) return;
    opened = false; document.body.classList.remove('iac-atem-open');
    document.querySelector('[data-iac-atem]')?.classList.remove('active');
    window.iacAtemUnmount?.(); document.getElementById('iac-atem-content')?.remove(); document.getElementById('iac-atem-breadcrumb')?.remove();
  }
  function load() {
    if (bundle) return bundle;
    const css = document.createElement('link'); css.rel = 'stylesheet'; css.href = '/iac-atem/atem.css'; document.head.append(css);
    bundle = new Promise((resolve, reject) => { const script=document.createElement('script'); script.src='/iac-atem/atem.js'; script.onload=resolve; script.onerror=()=>{bundle=null;reject(Error('Could not load ATEM'));};document.head.append(script); });
    return bundle;
  }
  async function open() {
    const main=document.querySelector('main.main-content'); if(!main||opened)return;
    opened=true;document.body.classList.add('iac-atem-open');document.querySelector('[data-iac-atem]')?.classList.add('active');
    const breadcrumb=document.querySelector('.topbar-left .breadcrumb');if(breadcrumb){const replacement=document.createElement('span');replacement.id='iac-atem-breadcrumb';replacement.className='breadcrumb';replacement.innerHTML='IAC <span>/</span> ATEM Switcher';breadcrumb.after(replacement);}
    const content=document.createElement('main');content.id='iac-atem-content';content.innerHTML='<p>Connecting to the ATEM…</p>';main.after(content);
    try{await load();if(opened&&content.isConnected)window.iacAtemMount(content);}catch{content.textContent='Could not load the ATEM. Please try again.';}
    if(document.getElementById('app-sidebar')&&innerWidth<=1000)document.querySelector('.sidebar-toggle')?.click();
    window.scrollTo(0,0);
  }
  function addLink() {
    if(!authorized||!nav||nav.querySelector('[data-iac-atem]'))return;
    const link=document.createElement('a');link.href='#atem';link.className='nav-link';link.title='ATEM Switcher';link.setAttribute('aria-label','ATEM Switcher');link.setAttribute('data-iac-atem','');link.style.textDecoration='none';
    link.innerHTML='<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="13" rx="2"/><path d="M8 21h8M12 17v4M7 9h3M14 9h3"/></svg><span>ATEM Switcher</span>';
    link.addEventListener('click',event=>{event.preventDefault();void open();});nav.append(link);
  }
  document.addEventListener('click',event=>{const el=event.target instanceof Element?event.target:null;if(opened&&el?.closest('nav.primary-nav')&&!el.closest('[data-iac-atem]'))close();},true);
  function update(){
    const current=document.querySelector('nav.primary-nav[aria-label="Main navigation"]');if(!current){close();nav=null;authorized=false;return;}
    if(current!==nav){nav=current;authorized=false;retryAt=0;}
    if(authorized){addLink();return;}if(checking||Date.now()<retryAt)return;checking=true;
    fetch('/api/atem',{method:'POST',credentials:'same-origin',headers:{'content-type':'application/json'},body:'{}',cache:'no-store'}).then(response=>{authorized=response.ok&&nav===current&&current.isConnected;retryAt=Date.now()+30000;}).catch(()=>{retryAt=Date.now()+30000;}).finally(()=>{checking=false;if(authorized)addLink();});
  }
  const style=document.createElement('style');style.textContent='body.iac-atem-open main.main-content,body.iac-atem-open .topbar-left .breadcrumb:not(#iac-atem-breadcrumb){display:none}#iac-atem-content{min-width:0;padding:24px}@media(max-width:680px){#iac-atem-content{padding:12px}}';document.head.append(style);
  new MutationObserver(update).observe(document.documentElement,{childList:true,subtree:true});window.setInterval(update,10000);update();
})();
