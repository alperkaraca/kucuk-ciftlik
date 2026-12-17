#!/usr/bin/env node
// Reproduce the fixed-clock KF-02B.2b-R1 audit against the exact KF-02B.2a baseline.
// Usage: node scripts/compare-progression-baseline.mjs <extracted baseline directory>
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { createHash } from "node:crypto";
import assert from "node:assert/strict";
import { loadGame as next } from "../tests/helpers/game-harness.mjs";
import * as rules from "../src/core/rules.mjs";

const baselinePath = process.argv[2];
if (!baselinePath) throw new Error("Provide an extracted 6c0b303 baseline directory.");
const root = path.resolve(baselinePath);
const expectedBlobs = {
  "index.html": "b8e4502c4381599344309997103c2fa2c3b5f853",
  "src/core/rules.mjs": "49f4ade3114891238985ff06d9fe8b9e6a072116",
  "src/core/actions.mjs": "7ec175b01c27e7db70756a18bee71d2061905a9b",
  "src/core/economy-actions.mjs": "56819f50ea98ea023f32ce56c3555c9dc78bd5ea",
  "tests/helpers/game-harness.mjs": "4fd15bf6a2a9f39f58d0ba781fab32fc5d423d4a"
};
for (const [file, expected] of Object.entries(expectedBlobs)) {
  const bytes = fs.readFileSync(path.join(root, file));
  const actual = createHash("sha1").update(`blob ${bytes.length}\0`).update(bytes).digest("hex");
  assert.equal(actual, expected, `Baseline Git blob mismatch: ${file}`);
}
const { loadGame: base, createMulberry32 } = await import(pathToFileURL(path.join(root, "tests/helpers/game-harness.mjs")).href);

const T=1760000000000, day=86400000;
const clone=x=>JSON.parse(JSON.stringify(x));
let total=0, failures=[];
function snapshot(g,r,draws){
 const a=g.kf.api; const save=a.save();
 return clone({state:g.kf.getState(), catalogs:g.kf.getCatalogs(), saved:g.storage.getItem('ciftlik-v1'),exported:a.exportSaveCode(), save, r, draws,
 ui:Object.fromEntries(['msg','coins','lv','xpt','quests','evo','achs','land','inv','recipes','farmers','dailyDesc','btnClaimDaily'].map(id=>{const e=g.document.getElementById(id); return [id,[e.textContent,e.innerHTML,e.disabled]]})),
 pops:g.document.body.children.filter(c=>c.classList.contains('pop')).map(c=>[c.textContent,c.style.left,c.style.top,c.style.animationDelay])});
}
function findDiff(a,b,p=''){if(Object.is(a,b))return; if(!a||!b||typeof a!=='object'||typeof b!=='object')return [p,a,b];for(const k of new Set([...Object.keys(a),...Object.keys(b)])){const d=findDiff(a[k],b[k],p+'.'+k);if(d)return d;}}
function scenario(name,seed,fn,constant){
 total++;
 let pair=[];
 for(const load of [base,next]){
   let rng=createMulberry32(seed), draws=[];const g=load({startTime:T,random:()=>{const v=constant??rng();draws.push(v);return v}});
   try{let r=fn(g,g.kf.getState(),g.kf.api);pair.push(snapshot(g,r,draws));}
   catch(e){pair.push({error:String(e),stack:e.stack});}
   finally{g.dispose()}
 }
 if(pair.some(p=>p.error)) {failures.push({name,seed,errors:pair.map(p=>p.error)});return;}
 if(findDiff(pair[0],pair[1]))failures.push({name,seed,diff:findDiff(pair[0],pair[1])});
}
function legacy(g,s,api,{sell=50,pv=150,k='gen0',pk='art0'}={}){
 const fixture=clone(s);
 fixture.gen=[{k,n:'Legacy Crop',e:'L',cost:20,sell,t:8,lv:9,pk,pn:'Legacy Jam',pe:'J',pv,need:{[k]:2,milk:1}}];
 fixture.inv[k]=5;fixture.prod[pk]=5;
 const r=api.importSaveCode(JSON.stringify(fixture));assert.ok(r.ok,r.error);
 return g.kf.getState();
}
for(let seed=1;seed<=15;seed++){
 for(const [l,to,prior] of [[1,1,0],[1,2,0],[5,7,0],[9,10,0],[9,12,0],[11,15,1],[20,22,1]]){
 scenario('XP '+l+'->'+to+' prior '+prior,seed,(g,s,a)=>{if(prior)s=legacy(g,s,a);s.xp=rules.levelThreshold(l);return a.addXp(to===l?1:rules.levelThreshold(to)-s.xp);});
 }
 for(const type of ['market','product','farmer','farmer-product','harvest','greenhouse','craft']){
 scenario('economy '+type,seed,(g,s,a)=>{
  s=legacy(g,s,a);s.xp=rules.levelThreshold(10)-5;s.coins=50000;s.quests=[{t:'earn',n:1,p:0,r:100},{t:'earn',n:1,p:0,r:100},{t:'deal',n:1,p:0,r:100}];s.up.luck=1;s.inv.wheat=10;s.prod.milk=10;s.prod.egg=10;
  if(type==='market')a.sellMarket('gen0');else if(type==='product')a.sellProd('art0');
  else if(type.startsWith('farmer')){s.farmers=[{n:'Ayşe Teyze',e:'👩‍🌾',crop:type==='farmer'?'gen0':'art0',q:2,pay:50,dur:150000,until:T+100000,bulk:false}];a.sellTo(0);}
  else if(type==='craft'){a.craft(g.kf.getCatalogs().RECIPES.findIndex(r=>r.k==='art0'),1);assert.equal(s.prod.art0,6);}
  else {s.quests=[{t:'harvest',k:'gen0',n:1,p:0,r:100},{t:'harvest',k:'gen0',n:1,p:0,r:100}];
   if(type==='greenhouse'){s.gh.own=true;Object.assign(s.gh.plots[0],{crop:'gen0',at:T-20000,dur:8000,wet:true});a.harvestGh(0);}
   else{Object.assign(s.plots[0],{crop:'gen0',at:T-20000,dur:8000,wet:true});a.harvestOne(0);}
  }});
 }
 for(const [streak,dt] of [[0,day],[1,day-1],[1,day],[6,day],[7,day],[7,day*2-1],[7,day*2]]){
 scenario('daily '+streak+' '+dt,seed,(g,s,a)=>{s.xp=rules.levelThreshold(10)-5;s.daily={streak,lastClaim:T-dt};g.document.getElementById('btnGift').click();g.document.getElementById('btnClaimDaily').click();return a.dailyStatus()});
 }
 scenario('achievement all+repeat',seed,(g,s,a)=>{s.xp=rules.levelThreshold(25);s.stats={harvested:1e9,earned:1e10,deals:200,crows:20,crafted:100,maxSale:100000};s.hen.own=s.cow.own=s.bee.own=true;a.checkAchs();a.render();a.checkAchs();a.render();});
 scenario('prestige integer',seed,(g,s,a)=>{s.coins=1e6;s.plots.forEach(p=>p.open=true);a.render();a.landClick();a.landClick();});
}
for(const amount of [580.0000000000001,580.1,580.2,580.3,10000.1,12500.12345]){
 scenario('prestige fractional '+amount,1,(g,s,a)=>{s.coins=amount;s.plots.forEach(p=>p.open=true);a.render();a.landClick();a.landClick();});
}
for(const type of ['market','product','farmer']){
 scenario('zero sale '+type,1,(g,s,a)=>{s=legacy(g,s,a,{sell:0.01,pv:0.01});s.quests=[{t:'earn',n:1,p:1,r:100}];assert.ok(a.validateAndMigrateSave(clone(s)).ok);
 if(type==='market')a.sellMarket('gen0'); else if(type==='product')a.sellProd('art0');else {s.farmers=[{n:'Ayşe Teyze',e:'👩‍🌾',crop:'gen0',q:1,pay:0.01,dur:150000,until:T+100000}];a.sellTo(0);}});
}
for(const [k,pk] of [['gen42','art99'],['gen2','art2']]){
 scenario('noncolliding sparse '+k,1,(g,s,a)=>{s=legacy(g,s,a,{k,pk});return a.evolve(10)},0.01);
}
console.log(JSON.stringify({total,passed:total-failures.length,failures},null,2));
if(failures.length) process.exitCode=1;
