// Normalize ONLY explicitly changed visual markup, retaining legacy raw HTML checks
// for all text, prices, quantities, buttons, order, and disabled state.
// Used by the historical comparison wrapper; no production imports.
import assert from "node:assert/strict";
import * as art from "../src/ui/farm-art.mjs";
import * as world from "../src/ui/farm-world-art.mjs";

const esc = v => String(v ?? "").replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;").replace(/'/g,"&#39;");
function replaceExact(s, a, b) {
  const i = s.indexOf(a);
  assert.ok(i >= 0, `Expected presentation fragment missing: ${a}`);
  return s.slice(0,i) + b + s.slice(i+a.length);
}
function visual(c,k) {
  const def=c.PROD[k] || c.CROPS[k];
  assert.ok(def,`Missing item definition: ${k}`);
  return {def, vis:c.PROD[k]?world.getProductVisual(k,def):art.getCropVisual(k,def)};
}
function artHtml(vis,cls,imgCls,ingredient=false) {
  const generated=vis.kind==="generated";
  const style=generated&&vis.accentHue!==null?` style="--art-hue:${vis.accentHue}"`:"";
  const crest=generated&&vis.badgeEmoji?`<span class="gen-crest" aria-hidden="true">${esc(vis.badgeEmoji)}</span>`:"";
  return `<span class="${cls}${generated?" gen":""}"${style}><img class="${imgCls}" src="${esc(vis.src)}" alt="${ingredient?esc(vis.alt):""}"${ingredient?"":' aria-hidden="true"'} draggable="false">${crest}</span>`;
}
function legacyAvatar(emoji) { return `<span class="av">${esc(emoji)}</span>`; }

export function normalizeVisualPanel(id,html,c,state) {
  if (id==="inv" && html.includes('class="mk-row"')) {
    return html.replace(/<button class="mk" data-([kp])="([^"]+)"([^>]*) aria-label="([^"]*)">([\s\S]*?)<\/button>/g,
    (all,type,key,attrs,label,body)=>{
      const {def,vis}=visual(c,key);
      assert.equal(type, c.PROD[key]?"p":"k");
      const match=body.match(/<span>(\d+(?:\.\d+)?)<\/span><\/span><span class="mk-name">/);
      assert.ok(match,"Inventory count missing");
      const count=match[1];
      const prefix=`<span class="mk-row">${artHtml(vis,"item-art sm","item-sprite")}<span>${count}</span></span><span class="mk-name">${esc(def.n)}</span>`;
      assert.ok(body.startsWith(prefix),"Inventory image, label or count markup mismatch");
      const rest=body.slice(prefix.length);
      assert.match(rest,/^<small>[^<]*<\/small>$/);
      assert.equal(label,`${esc(def.n)} stok ${count}, ${rest.slice(7,-8)}`);
      return `<button class="mk" data-${type}="${key}"${attrs}>${esc(def.e)} ${count}${rest}</button>`;
    });
  }
  if (id==="recipes" && html.includes('class="card recipe-card"')) {
    return html.split(/(?=<div class="card recipe-card">)/).map(row=>{
      if(!row) return row;
      const m=row.match(/data-i="(\d+)"/);
      assert.ok(m,"Recipe action index missing");
      const r=c.RECIPES[Number(m[1])];
      assert.ok(r,"Unknown recipe");
      const {def,vis}=visual(c,r.k);
      row=replaceExact(row,`<div class="card recipe-card">${artHtml(vis,"item-art lg","item-sprite")}`,`<div class="card">${legacyAvatar(def.e)}`);
      const ingredients=Object.keys(r.need).map(k=>{
        const {vis}=visual(c,k);
        return `<span class="ing-chip">${r.need[k]}× ${artHtml(vis,"ing-art","ing-sprite",true)}</span>`;
      }).join("");
      const oldIngredients=Object.keys(r.need).map(k=>`${r.need[k]}× ${esc(visual(c,k).def.e)}`).join(" + ");
      return replaceExact(row,`<span class="ing-list">${ingredients}</span>`,oldIngredients);
    }).join("");
  }
  if (id==="farmers" && html.includes('class="card npc-card')) {
    return html.split(/(?=<div class="card npc-card)/).map(row=>{
      if(!row) return row;
      const m=row.match(/data-i="(\d+)"/);
      assert.ok(m,"Farmer action index missing");
      const f=state.farmers[Number(m[1])];
      assert.ok(f,"Unknown farmer");
      const npc=world.getNpcPortraitVisual(f.n,f.bulk,f.e);
      const cls=`npc-art${npc.kind==="fallback"?" fallback":""}`;
      const style=npc.kind==="fallback"&&npc.accentHue!==null?` style="--art-hue:${npc.accentHue}"`:"";
      const portrait=`<span class="${cls}"${style}><img class="npc-sprite" src="${esc(npc.src)}" alt="${esc(npc.alt)}" draggable="false"></span>`;
      row=replaceExact(row,`<div class="card npc-card${f.bulk?" bulk":""}">${portrait}`,`<div class="card${f.bulk?" bulk":""}">${legacyAvatar(f.e)}`);
      const {def,vis}=visual(c,f.crop);
      const shownName=esc((c.CROPS[f.crop]||c.PROD[f.crop]).n);
      return replaceExact(row,`<span class="req-item">${f.q}× ${artHtml(vis,"req-art","req-sprite")} ${shownName}</span>`,`${f.q}× ${esc(def.e)} ${shownName}`);
    }).join("");
  }
  return html;
}
