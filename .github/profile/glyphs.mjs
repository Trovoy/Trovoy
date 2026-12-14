// Draw card text as glyph outlines, so every viewer sees the same type without web fonts.
// Fonts are open-licensed (SIL OFL) and fetched as subsets from Google Fonts at render time.
import opentype from 'opentype.js';

const FAMILIES={
  serif:'Fraunces:opsz,wght@100,400', // titles and English taglines
  mono:'Courier+Prime',               // labels and tech stacks
  cjk:'Noto+Serif+SC:wght@400',       // Chinese taglines
};
export const hasCJK=s=>/[⺀-鿿豈-﫿＀-￯　-〿]/u.test(s);

export async function loadFonts(textsByKind){
  const fonts={};
  await Promise.all(Object.entries(textsByKind).map(async([kind,texts])=>{
    const chars=[...new Set([...texts].join('')+' …')].sort().join('');
    const cssUrl=`https://fonts.googleapis.com/css2?family=${FAMILIES[kind]}&text=${encodeURIComponent(chars)}`;
    const css=await (await fetch(cssUrl,{signal:AbortSignal.timeout(25000)})).text();
    const url=css.match(/url\((https:\/\/fonts\.gstatic\.com\/[^)]+)\)\s*format\('truetype'\)/)?.[1];
    if(!url)throw new Error(`Google Fonts did not return a TrueType subset for ${kind}.`);
    fonts[kind]=opentype.parse(await (await fetch(url,{signal:AbortSignal.timeout(25000)})).arrayBuffer());
  }));
  return fonts;
}

const num=n=>String(Math.round(n*100)/100);
function pathData(cmds){
  return cmds.map(c=>c.type==='M'||c.type==='L'?`${c.type}${num(c.x)} ${num(c.y)}`:
    c.type==='Q'?`Q${num(c.x1)} ${num(c.y1)} ${num(c.x)} ${num(c.y)}`:
    c.type==='C'?`C${num(c.x1)} ${num(c.y1)} ${num(c.x2)} ${num(c.y2)} ${num(c.x)} ${num(c.y)}`:'Z').join('');
}
function layout(font,text,size,tracking){
  const scale=size/font.unitsPerEm,glyphs=font.stringToGlyphs(text),chars=[...text],out=[];
  let x=0;
  glyphs.forEach((g,i)=>{
    out.push({g,x,space:/\s/.test(chars[i]??'')});
    const kern=glyphs[i+1]?font.getKerningValue(g,glyphs[i+1]):0;
    x+=(g.advanceWidth+kern)*scale+tracking;
  });
  return {scale,items:out,width:Math.max(0,x-tracking)};
}
export const measure=(font,text,size,tracking=0)=>layout(font,text,size,tracking).width;

const esc=s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'}[c]));
export function group(font,text,size,{x,y,fill,tracking=0,anchor='start'}){
  const {scale,items,width}=layout(font,text,size,tracking);
  const left=anchor==='end'?x-width:anchor==='middle'?x-width/2:x;
  const paths=items.filter(i=>!i.space&&i.g.path.commands.length).map(i=>
    `<path d="${pathData(i.g.path.commands)}" transform="translate(${i.x.toFixed(3)} 0) scale(${+scale.toFixed(6)} ${-scale.toFixed(6)})"/>`).join('');
  return `<g fill="${fill}" aria-label="${esc(text)}" transform="translate(${+left.toFixed(1)} ${y})">${paths}</g>`;
}

export function truncate(font,text,size,maxWidth,tracking=0){
  if(measure(font,text,size,tracking)<=maxWidth)return text;
  let t=[...text];
  while(t.length&&measure(font,t.join('').trimEnd()+'…',size,tracking)>maxWidth)t.pop();
  return t.join('').trimEnd()+'…';
}

// Greedy wrap: Latin words stay whole, CJK breaks between characters,
// and closing punctuation never starts a line.
const CLOSERS='，。、；：！？）》」』,.;:!?)';
export function wrap(font,text,size,maxWidth,maxLines,tracking=0){
  const tokens=text.match(/[\p{Script=Latin}\d][\p{Script=Latin}\d.'’+\-_/#]*|\s+|./gu)||[];
  const lines=[];let line='';
  for(const tok of tokens){
    const next=line+tok;
    if(line&&!/^\s+$/.test(tok)&&measure(font,next.trimEnd(),size,tracking)>maxWidth&&!CLOSERS.includes(tok)){
      lines.push(line.trimEnd());line=tok.trimStart();
    }else line=next;
  }
  if(line.trim())lines.push(line.trim());
  if(lines.length>maxLines){
    const kept=lines.slice(0,maxLines);
    const joiner=hasCJK(text)?'':' ';
    kept[maxLines-1]=truncate(font,[kept[maxLines-1],...lines.slice(maxLines)].join(joiner),size,maxWidth,tracking);
    return kept;
  }
  return lines;
}
