import { test } from 'node:test';
import assert from 'node:assert/strict';
import { access, authorize, validateGrant, rights } from '../atem/policy.mjs';
import { project, execute } from '../atem/logic.mjs';
import { atemApi } from '../recovery/atem-api.mjs';

test('ATEM permissions are independent and every action is explicitly authorized', () => {
  assert.deepEqual(access(['Administrator']), rights);
  assert.deepEqual(access(['Audio Operator']), []);
  assert.throws(() => validateGrant(['switch']), /Invalid/);
  assert.throws(() => validateGrant(['view','override']), /Invalid/);
  const viewer = { uid:'u', rights:['view'] }, operator={uid:'u',rights:['view','switch']};
  assert.throws(() => authorize(viewer,{action:'cut'}), /Permission/);
  assert.doesNotThrow(() => authorize(operator,{action:'preview',source:1}));
  assert.throws(() => authorize(operator,{action:'preview',source:-1}), /Invalid/);
  assert.throws(() => authorize(operator,{action:'startStream'}), /Permission/);
  assert.throws(() => authorize(operator,{action:'arbitraryMethod'}), /Permission/);
});
test('state projection excludes streaming credentials and other private switcher fields', () => {
  const result = project({inputs:{1:{inputId:1,longName:'Camera',shortName:'C1'}},video:{mixEffects:[{programInput:1,previewInput:1}],superSources:[],downstreamKeyers:[],auxilliaries:[]},media:{players:[],stillPool:[]},macro:{macroProperties:[]},streaming:{service:{url:'https://private.example',key:'private-value'},status:{state:4}},fairlight:{inputs:{}}});
  assert.equal(result.streaming,4);
  assert(!JSON.stringify(result).includes('private'));
  assert.equal(result.inputs[0].name,'Camera');
});
test('commands are restricted to sources and controls actually reported by the switcher', async () => {
  const calls=[]; const fake={state:{inputs:{1:{}},video:{mixEffects:[{upstreamKeyers:[]}],downstreamKeyers:[],auxilliaries:[]},media:{},macro:{}},changePreviewInput:async n=>calls.push(n)};
  await execute(fake,true,{action:'preview',source:1});
  await assert.rejects(execute(fake,true,{action:'preview',source:7}),/unavailable/);
  await assert.rejects(execute(fake,false,{action:'cut'}),/offline/);
  await assert.rejects(execute(fake,true,{action:'upstreamOnAir',index:3,value:true}),/unavailable/);
  assert.deepEqual(calls,[1]);
});
test('ATEM API requires a same-origin active account and enforces administrator grants', async () => {
  const origin='https://media.imamalicenter.org';
  const request=body=>new Request(origin+'/api/atem',{method:'POST',headers:{origin,'content-type':'application/json'},body:JSON.stringify(body)});
  const env={IAC_MIXER:{idFromName:x=>x,get:()=>({fetch:async url=>Response.json(url.endsWith('/access')?{rights:['view']}:{grants:{}})})}};
  const legacy=user=>({fetch:async()=>Response.json({context:{mode:'supabase',user},data:{profiles:[]}})});
  const id='5d8ab123-72b0-4c9e-9ae8-123456789abc';
  const user={id,active:true,role:'Audio Operator',accessRoles:['Audio Operator']};
  assert.equal((await atemApi(request({}),env,{},legacy(null))).status,401);
  assert.equal((await atemApi(request({action:'access'}),env,{},legacy(user))).status,403);
  assert.equal((await atemApi(request({}),env,{},legacy(user))).status,200);
  const bad=new Request(origin+'/api/atem',{method:'POST',headers:{origin:'https://elsewhere.example','content-type':'application/json'},body:'{}'});
  assert.equal((await atemApi(bad,env,{},legacy(user))).status,403);
});
