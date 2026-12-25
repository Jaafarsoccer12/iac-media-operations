import React, { useEffect, useRef, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import './atem.css';

type Input = { id: number; name: string; short: string };
type Audio = { input: number; source: string; fader: number; mix: number; supported: number[] };
type Status = { model: string; inputs: Input[]; program: number; preview: number; transition: {style:number; position:number; running:boolean; mixRate:number}; upstream: Array<{onAir:boolean; fill:number; cut:number}>; downstream: Array<{onAir:boolean; tie:boolean; fill:number; cut:number}>; boxes:Array<{enabled:boolean;source:number}>; aux:number[]; media:Array<{still:number;playing:boolean}>; stills:Array<{index:number;name:string}>; audio:Audio[]; audioMaster:number; recording:number; streaming:number; macros:Array<{index:number;name:string}> };
type Profile = { id:string; fullName:string; active:boolean; role:string; accessRoles?:string[] };
type Command = { action:string; [key:string]:string | number | boolean };
const roleLabels: Record<string,string> = { view:'View status', switch:'Switch sources', transition:'Transitions and fade to black', keys:'Keyers and SuperSource', media:'Media players and outputs', audio:'Fairlight audio', record:'Recording', stream:'Streaming', macros:'Macros' };
async function api(body:object) { const response = await fetch('/api/atem',{method:'POST',headers:{'content-type':'application/json'},credentials:'same-origin',cache:'no-store',body:JSON.stringify(body)}); const value = await response.json(); if(!response.ok) throw Error(value.error || 'ATEM access unavailable'); return value; }
function useAtem() {
  const [data,setData] = useState<Status|null>(null), [rights,setRights]=useState<string[]>([]), [notice,setNotice]=useState('Connecting…'), [result,setResult]=useState('');
  const socket=useRef<WebSocket|null>(null);
  useEffect(()=>{
    let disposed=false, retry=0, renew=0;
    async function connect(){
      try {
        const info=await api({}); if(disposed)return; const ws=socket.current=new WebSocket(info.url);
        const authenticate=async(nonce:string)=>{ try {const value=await api({nonce}); if(!disposed&&ws.readyState===1)ws.send(JSON.stringify({type:'auth',ticket:value.ticket}));}catch{ws.close();} };
        ws.onmessage=event=>{if(disposed||socket.current!==ws)return; const m=JSON.parse(event.data);
          if(m.type==='challenge')void authenticate(m.nonce);
          if(m.type==='ready'){setRights(m.rights);setNotice('Connected to IAC');window.clearTimeout(renew);renew=window.setTimeout(()=>void authenticate(m.nonce),45000);}
          if(m.type==='status'){setData(m.ready?m.state:null);setNotice(m.ready?'ATEM connected':'Waiting for ATEM');}
          if(m.type==='offline'){setData(null);setNotice('ATEM bridge offline');}
          if(m.type==='result')setResult((m.ok?'':'Stopped · ')+(m.message||''));
        };
        ws.onclose=()=>{if(disposed||socket.current!==ws)return;socket.current=null;setData(null);setNotice('Reconnecting…');window.clearTimeout(renew);retry=window.setTimeout(connect,2000);};
        ws.onerror=()=>ws.close();
      } catch(error) {if(!disposed){setNotice(error instanceof Error?error.message:'ATEM unavailable');retry=window.setTimeout(connect,10000);}}
    }
    void connect();return()=>{disposed=true;window.clearTimeout(retry);window.clearTimeout(renew);socket.current?.close();socket.current=null;};
  },[]);
  const command=(r:Command)=>{const ws=socket.current;if(!data||ws?.readyState!==WebSocket.OPEN){setResult('ATEM is not connected');return;}ws.send(JSON.stringify({type:'request',request:{...r,sent:Date.now()}}));setResult('Sending…');};
  return {data,rights,notice,result,command};
}
function Level({value,commit,label,disabled=false}:{value:number;commit:(n:number)=>void;label:string;disabled?:boolean}) {
  const [draft,setDraft]=useState(value);const dragging=useRef(false);useEffect(()=>{if(!dragging.current)setDraft(value);},[value]);
  const apply=()=>{if(dragging.current&&draft!==value)commit(draft);dragging.current=false;};
  return <label className="atem-level"><span>{label} <strong>{(draft/100).toFixed(1)} dB</strong></span><input type="range" min="-6000" max="1000" step="50" value={draft} disabled={disabled} onChange={e=>{dragging.current=true;setDraft(Number(e.target.value));}} onPointerUp={apply} onKeyUp={apply} onBlur={apply}/></label>;
}
function TransitionBar({value,disabled,commit}:{value:number;disabled:boolean;commit:(n:number)=>void}) {
  const [draft,setDraft]=useState(value||0);const dragging=useRef(false),last=useRef(0),sent=useRef(-1);
  useEffect(()=>{if(!dragging.current)setDraft(value||0);},[value]);
  const update=(n:number,force=false)=>{setDraft(n);const now=Date.now();if((force||now-last.current>=100)&&n!==sent.current){last.current=now;sent.current=n;commit(n);}};
  return <label className="atem-tbar">Transition position <strong>{Math.round(draft/100)}%</strong><input type="range" min="0" max="10000" step="100" value={draft} disabled={disabled} onPointerDown={()=>{dragging.current=true;sent.current=-1;}} onChange={e=>{dragging.current=true;update(Number(e.target.value));}} onPointerUp={()=>{update(draft,true);dragging.current=false;}} onKeyUp={()=>{update(draft,true);dragging.current=false;}} onBlur={()=>{dragging.current=false;}}/></label>;
}
function SelectSource({label,value,inputs,disabled,onChange}:{label:string;value:number;inputs:Input[];disabled:boolean;onChange:(v:number)=>void}) {
  return <label className="atem-field">{label}<select aria-label={label} value={value??0} disabled={disabled} onChange={e=>onChange(Number(e.target.value))}>{inputs.map(i=><option key={i.id} value={i.id}>{i.name || i.short || `Source ${i.id}`}</option>)}</select></label>;
}
function Access({people,userId}:{people:Profile[];userId:string}) {
  const [grants,setGrants]=useState<Record<string,string[]>>({}),[error,setError]=useState('');
  useEffect(()=>{void api({action:'access'}).then(x=>setGrants(x.grants)).catch(e=>setError(e.message));},[]);
  async function toggle(person:Profile,right:string,enabled:boolean){let next=new Set(grants[person.id]||[]);enabled?next.add(right):next.delete(right);if(right!=='view'&&enabled)next.add('view');if(right==='view'&&!enabled)next.clear();try{const value=await api({action:'grant',target:person.id,grant:[...next]});setGrants(value.grants);setError('');}catch(e){setError(e instanceof Error?e.message:'Could not save');}}
  return <section className="atem-panel"><h2>People and permissions</h2><p>Choose what each person may do on the ATEM.</p>{error&&<p role="alert">{error}</p>}{people.filter(p=>p.active&&p.id!==userId&&p.role!=='Administrator'&&!p.accessRoles?.includes('Administrator')).map(p=><details className="atem-access" key={p.id}><summary>{p.fullName}</summary><div className="atem-checks">{Object.entries(roleLabels).map(([right,label])=><label key={right}><input type="checkbox" checked={(grants[p.id]||[]).includes(right)} onChange={e=>void toggle(p,right,e.target.checked)}/>{label}</label>)}</div></details>)}</section>;
}
function AtemPage(){
  const {data:d,rights,notice,result,command}=useAtem(),[tab,setTab]=useState('Switcher'),[people,setPeople]=useState<Profile[]>([]),[userId,setUserId]=useState(''),[admin,setAdmin]=useState(false);
  useEffect(()=>{fetch('/api/bootstrap',{cache:'no-store'}).then(r=>r.ok?r.json():null).then(x=>{const u=x?.context?.user;if(u){setPeople(x.data?.profiles||[]);setUserId(u.id);setAdmin(u.role==='Administrator'||u.accessRoles?.includes('Administrator'));}}).catch(()=>{});},[]);
  const can=(r:string)=>rights.includes(r), sourceName=(n:number)=>d?.inputs.find(i=>i.id===n)?.name || `Source ${n}`;
  const sources=d?.inputs||[], cams=sources.filter(x=>x.id>=1&&x.id<=8), otherSources=sources.filter(x=>[0,1000,2001,2002,3010,3011,3020,3021,6000].includes(x.id));
  const nav=['Switcher','Keyers & media','Audio','Streaming & recording',...(admin?['Access']:[])];
  return <div className="atem-page"><div className="atem-heading"><div><p className="atem-kicker">VIDEO PRODUCTION</p><h1>ATEM Switcher</h1><p>ATEM Mini Extreme</p></div><span className={'atem-status '+(d?'online':'')}>{notice}</span></div>
    <nav className="atem-tabs" aria-label="ATEM controls">{nav.map(n=><button key={n} aria-current={n===tab?'page':undefined} onClick={()=>setTab(n)}>{n}</button>)}</nav>
    {result&&<p className="atem-result" role="status">{result}</p>}
    {!d?<section className="atem-panel"><h2>Waiting for the switcher</h2><p>The bridge connects to the ATEM on the IAC network.</p></section>:<>
    {tab==='Switcher'&&<><div className="atem-live"><div><span>PROGRAM</span><strong>{sourceName(d.program)}</strong><small>Live output</small></div><div><span>PREVIEW</span><strong>{sourceName(d.preview)}</strong><small>Next source</small></div></div>
      <section className="atem-panel"><div className="atem-panel-title"><div><h2>Sources</h2><p>Choose a source for preview or program.</p></div></div><div className="atem-source-grid">{[...cams,...otherSources].map(i=><div className="atem-source" key={i.id}><div><b>{i.short||i.id}</b><span>{i.name}</span></div><button disabled={!can('switch')} className={d.preview===i.id?'preview':''} onClick={()=>command({action:'preview',source:i.id})} aria-label={'Preview '+i.name}>PVW</button><button disabled={!can('switch')} className={d.program===i.id?'program':''} onClick={()=>command({action:'program',source:i.id})} aria-label={'Program '+i.name}>PGM</button></div>)}</div></section>
      <section className="atem-panel"><h2>Transition</h2><div className="atem-controls"><button className="atem-action" disabled={!can('switch')} onClick={()=>command({action:'cut'})}>CUT</button><button className="atem-action" disabled={!can('switch')} onClick={()=>command({action:'auto'})}>AUTO</button><label>Style<select value={d.transition?.style??0} disabled={!can('transition')} onChange={e=>command({action:'transitionStyle',value:Number(e.target.value)})}>{['Mix','Dip','Wipe','DVE','Stinger'].map((s,i)=><option key={s} value={i}>{s}</option>)}</select></label><label>Mix rate (frames)<input type="number" min="1" max="250" defaultValue={d.transition?.mixRate} disabled={!can('transition')} onBlur={e=>{const n=Number(e.target.value);if(Number.isInteger(n)&&n>=1&&n<=250&&n!==d.transition?.mixRate)command({action:'transitionRate',value:n});}}/></label><button disabled={!can('transition')} onClick={()=>command({action:'fadeBlack'})}>Fade to black</button></div><TransitionBar value={d.transition?.position??0} disabled={!can('transition')} commit={value=>command({action:'transitionPosition',value})}/></section></>}
    {tab==='Keyers & media'&&<div className="atem-grid"><section className="atem-panel"><h2>Upstream keyers</h2>{d.upstream.map((k,index)=>k&&<div className="atem-keyer" key={index}><div className="atem-keyer-title"><b>Key {index+1}</b><button className={k.onAir?'program':''} disabled={!can('keys')} onClick={()=>command({action:'upstreamOnAir',index,value:!k.onAir})}>{k.onAir?'ON AIR':'OFF AIR'}</button></div><SelectSource label="Fill" value={k.fill} inputs={sources} disabled={!can('keys')} onChange={source=>command({action:'upstreamFill',index,source})}/><SelectSource label="Key" value={k.cut} inputs={sources} disabled={!can('keys')} onChange={source=>command({action:'upstreamCut',index,source})}/></div>)}</section>
      <section className="atem-panel"><h2>Downstream keyers</h2>{d.downstream.map((k,index)=>k&&<div className="atem-keyer" key={index}><div className="atem-keyer-title"><b>DSK {index+1}</b><button className={k.onAir?'program':''} disabled={!can('keys')} onClick={()=>command({action:'downstreamOnAir',index,value:!k.onAir})}>{k.onAir?'ON AIR':'OFF AIR'}</button><button disabled={!can('keys')} aria-pressed={k.tie} onClick={()=>command({action:'downstreamTie',index,value:!k.tie})}>Tie</button><button disabled={!can('keys')} onClick={()=>command({action:'downstreamAuto',index})}>Auto</button></div><SelectSource label="Fill" value={k.fill} inputs={sources} disabled={!can('keys')} onChange={source=>command({action:'downstreamFill',index,source})}/><SelectSource label="Key" value={k.cut} inputs={sources} disabled={!can('keys')} onChange={source=>command({action:'downstreamCut',index,source})}/></div>)}</section>
      <section className="atem-panel"><h2>SuperSource</h2><div className="atem-controls">{d.boxes.map((b,index)=>b&&<button key={index} disabled={!can('keys')} aria-pressed={b.enabled} onClick={()=>command({action:'superBox',index,value:!b.enabled})}>Box {index+1} · {b.enabled?'On':'Off'}</button>)}</div></section>
      <section className="atem-panel"><h2>Outputs and media</h2>{d.aux.map((v,index)=><SelectSource key={index} label={'Output '+(index+1)} value={v} inputs={sources} disabled={!can('media')} onChange={source=>command({action:'auxSource',index,source})}/>)}{d.media.map((p,index)=>p&&<div key={index} className="atem-media"><b>Media player {index+1}</b><label>Still<select value={p.still} disabled={!can('media')||!d.stills.length} onChange={e=>command({action:'mediaSource',index,still:Number(e.target.value)})}>{d.stills.length?d.stills.map(s=><option key={s.index} value={s.index}>{s.name||`Still ${s.index+1}`}</option>):<option value={p.still}>No stills loaded</option>}</select></label><button disabled={!can('media')} onClick={()=>command({action:'mediaPlayback',index,value:!p.playing})}>{p.playing?'Pause':'Play'}</button></div>)}</section>
      <section className="atem-panel"><h2>Macros</h2>{d.macros.length?d.macros.map(m=><button key={m.index} disabled={!can('macros')} onClick={()=>command({action:'macroRun',index:m.index})}>{m.name||`Macro ${m.index+1}`}</button>):<p>No saved macros.</p>}<button disabled={!can('macros')} onClick={()=>command({action:'macroStop'})}>Stop macro</button></section></div>}
    {tab==='Audio'&&<section className="atem-panel"><h2>Fairlight audio</h2><p>ATEM audio is separate from the DLZ mixer.</p>{d.audio.map(a=><div key={a.input+':'+a.source} className="atem-audio"><div><b>{sourceName(a.input)}</b><small>Source {a.source}</small></div><div className="atem-controls">{[[1,'Off'],[2,'On'],[4,'AFV']].map(([value,label])=><button key={value} disabled={!can('audio')||!a.supported?.includes(Number(value))} aria-pressed={a.mix===value} onClick={()=>command({action:'audioMix',input:a.input,source:a.source,value:Number(value)})}>{label}</button>)}</div><Level label="Level" value={a.fader} disabled={!can('audio')} commit={value=>command({action:'audioFader',input:a.input,source:a.source,value})}/></div>)}{Number.isFinite(d.audioMaster)&&<Level label="Master" value={d.audioMaster} disabled={!can('audio')} commit={value=>command({action:'audioMaster',value})}/>}</section>}
    {tab==='Streaming & recording'&&<div className="atem-grid"><section className="atem-panel"><h2>Streaming</h2><p className={'atem-live-state '+(d.streaming===4?'on':'')}>{d.streaming===4?'Live':d.streaming===2?'Connecting':d.streaming===32?'Stopping':'Offline'}</p><button className={d.streaming===4?'atem-stop':'atem-action'} disabled={!can('stream')||![1,4].includes(d.streaming)} onClick={()=>command({action:d.streaming===4?'stopStream':'startStream'})}>{d.streaming===4?'Stop streaming':'Start streaming'}</button></section><section className="atem-panel"><h2>Recording</h2><p className={'atem-live-state '+(d.recording===1?'on':'')}>{d.recording===1?'Recording':d.recording===128?'Stopping':'Not recording'}</p><button className={d.recording===1?'atem-stop':'atem-action'} disabled={!can('record')||![0,1].includes(d.recording)} onClick={()=>command({action:d.recording===1?'stopRecord':'startRecord'})}>{d.recording===1?'Stop recording':'Start recording'}</button></section></div>}
    {tab==='Access'&&admin&&<Access people={people} userId={userId}/>}</>}
  </div>;
}
declare global { interface Window { iacAtemMount?: (element:HTMLElement)=>void; iacAtemUnmount?:()=>void } }
let root:Root|null=null;
window.iacAtemMount=element=>{root?.unmount();root=createRoot(element);root.render(<AtemPage/>);};
window.iacAtemUnmount=()=>{root?.unmount();root=null;};
