import { assetUrl, renderNewsDocument } from "./news-ui.js";

const tags=new Set("p div h2 h3 h4 strong em u s span ul ol li br hr blockquote table thead tbody tfoot tr th td a figure figcaption".split(" "));
const omit=new Set(["script","style","meta","link","iframe","object","embed","svg","input","button","textarea","select","form","template","head","title"]);
const mapped={h1:"h2",h5:"h4",h6:"h4",b:"strong",i:"em",strike:"s",font:"span",center:"div"};
const imageTypes={"image/png":"png","image/jpeg":"jpg","image/webp":"webp"};
const maxBytes=16*1024*1024;
const defaultSizes=[12,14,16,18,20,24,28,32];

function hex(value) {
  const color=value?.trim().toLowerCase() ?? "";
  if (/^#[a-f0-9]{6}$/.test(color)) return color;
  if (/^#[a-f0-9]{3}$/.test(color)) return "#"+[...color.slice(1)].map(char=>char+char).join("");
  const rgb=/^rgb\(\s*(\d{1,3}),\s*(\d{1,3}),\s*(\d{1,3})\s*\)$/.exec(color);
  return rgb && rgb.slice(1).every(value=>Number(value)<=255) ? "#"+rgb.slice(1).map(value=>Number(value).toString(16).padStart(2,"0")).join("") : "";
}

export function parseNewsNodes(parent,{importImage,word=false}={},depth=0) {
  if (depth>32) return [];
  const nodes=[];
  let list, listKey;
  for (const node of parent.childNodes) {
    if (node.nodeType===Node.TEXT_NODE) {
      const text=node.textContent;
      if (list && !text.trim()) continue;
      list=null;
      nodes.push(text);
      continue;
    }
    if (node.nodeType!==Node.ELEMENT_NODE) continue;
    const raw=node.localName.toLowerCase();
    const wordStyle=node.getAttribute("style") ?? "";
    if (omit.has(raw) || /mso-list:\s*ignore/i.test(wordStyle)) continue;
    if (!word && node.dataset?.newsAsset) {
      const tag=raw==="a" ? "file" : raw;
      if (["img","video","file"].includes(tag)) {
        nodes.push({tag,id:node.dataset.newsAsset,label:node.alt || node.dataset.label || (tag==="file" ? node.textContent : "")});
        list=null;
        continue;
      }
    }
    if (raw==="img") {
      const asset=importImage?.(node.getAttribute("src"),node.alt);
      if (asset) nodes.push(asset);
      list=null;
      continue;
    }
    let tag=mapped[raw] ?? raw;
    if (word && raw==="p") {
      const heading=/\bMsoHeading([1-6])\b/i.exec(node.className);
      if (heading) tag="h"+Math.min(4,Number(heading[1])+1);
    }
    let children=parseNewsNodes(node,{importImage,word},depth+1);
    const wordList=word && raw==="p" && /mso-list:\s*(l\d+\s+level\d+\s+lfo\d+)/i.exec(wordStyle);
    if (wordList) {
      const marker=[...node.querySelectorAll("[style]")].find(span=>/mso-list:\s*ignore/i.test(span.getAttribute("style")));
      const type=marker && /^\s*([0-9]+|[a-z]+)[.)]/i.test(marker.textContent) ? "ol" : "ul";
      if (!list || listKey!==wordList[1] || list.tag!==type) {
        list={tag:type,children:[]};
        nodes.push(list);
        listKey=wordList[1];
      }
      list.children.push({tag:"li",children});
      continue;
    }
    list=null;
    if (tag==="a" && !/^(https?:\/\/|mailto:)/i.test(node.getAttribute("href") ?? "")) tag="span";
    if (!tags.has(tag)) { nodes.push(...children); continue; }
    if (node.style) {
      if (/^(bold|[6-9]00)$/.test(node.style.fontWeight) && tag!=="strong") children=[{tag:"strong",children}];
      if (node.style.fontStyle==="italic" && tag!=="em") children=[{tag:"em",children}];
      if (/underline/.test(node.style.textDecoration) && tag!=="u") children=[{tag:"u",children}];
    }
    const entry={tag,children};
    if (tag==="a") entry.href=node.getAttribute("href");
    const align=node.style?.textAlign || node.getAttribute("align") || (raw==="center" ? "center" : "");
    if (["left","center","right","justify"].includes(align)) entry.align=align;
    const color=hex(node.style?.color || node.getAttribute("color"));
    const highlight=hex(node.style?.backgroundColor || node.getAttribute("bgcolor"));
    if (color) entry.color=color;
    if (highlight) entry.highlight=highlight;
    const size=node.style?.fontSize ?? "";
    const oldSize=raw==="font" ? Number(node.getAttribute("size")) : 0;
    const pixels=/^\d+(?:\.\d+)?(?:px|pt)$/.test(size) ? parseFloat(size)*(size.endsWith("pt") ? 4/3 : 1) : 0;
    if (pixels) entry.size=defaultSizes.reduce((closest,next)=>Math.abs(next-pixels)<Math.abs(closest-pixels) ? next : closest,16);
    else if (oldSize>=1 && oldSize<=7) entry.size=defaultSizes[oldSize-1];
    for (const key of ["colspan","rowspan"]) {
      const value=Number(node.getAttribute(key));
      if (["th","td"].includes(tag) && Number.isInteger(value) && value>=2 && value<=50) entry[key]=value;
    }
    // Word uses spans for both styling and language metadata.
    if (tag==="span" && Object.keys(entry).length===2) nodes.push(...children);
    else nodes.push(entry);
  }
  return nodes;
}

const fileData=file=>new Promise((resolve,reject)=>{
  const reader=new FileReader();
  reader.onload=()=>resolve(reader.result);
  reader.onerror=()=>reject(new Error("Не удалось прочитать файл."));
  reader.readAsDataURL(file);
});
const newId=()=>Array.from(crypto.getRandomValues(new Uint8Array(16)),byte=>byte.toString(16).padStart(2,"0")).join("");

export function attachNewsDocument(form,article,itemId,feedback) {
  const body=form.querySelector("[data-news-document]");
  const uploads=new Map();
  let selection;
  let working=false;
  const read=(id,download)=>uploads.get(id)?.url ?? assetUrl(itemId,id)+(download ? "?download=1" : "");
  renderNewsDocument(body,article,read,{editable:true});
  const inside=range=>range && body.contains(range.commonAncestorContainer);
  function remember() {
    const current=getSelection();
    if (current.rangeCount && inside(current.getRangeAt(0))) selection=current.getRangeAt(0).cloneRange();
  }
  function restore() {
    body.focus();
    if (!inside(selection)) {
      selection=document.createRange();
      selection.selectNodeContents(body);
      selection.collapse(false);
    }
    getSelection().removeAllRanges();
    getSelection().addRange(selection);
  }
  for (const event of ["keyup","mouseup","input","touchend","focusout"]) body.addEventListener(event,remember);
  function insert(nodes) {
    if (!nodes.length) return;
    const buffer=document.createElement("div");
    renderNewsDocument(buffer,nodes,read,{editable:true});
    restore();
    document.execCommand("insertHTML",false,buffer.innerHTML);
    remember();
  }
  function saveUpload(url,name) {
    const raw=url.slice(url.indexOf(",")+1);
    const bytes=Math.floor(raw.length*3/4)-(raw.endsWith("==") ? 2 : raw.endsWith("=") ? 1 : 0);
    if (bytes>maxBytes) throw new Error("Один файл должен занимать до 16 МБ.");
    const id=newId();
    uploads.set(id,{url,name,base64:raw,bytes});
    return id;
  }
  async function upload(file) {
    if (file.size>maxBytes) throw new Error("Один файл должен занимать до 16 МБ.");
    return saveUpload(await fileData(file),file.name);
  }
  async function editAsync(action) {
    if (working) return;
    working=true;
    try { await action(); feedback.textContent=""; }
    catch (error) { feedback.textContent=error.message; }
    finally { working=false; }
  }
  function command(name,value) {
    restore();
    document.execCommand(name,false,value);
    remember();
  }
  const tools=form.querySelector("[data-news-format-tools]");
  tools.addEventListener("mousedown",event=>{ if (event.target.closest("button")) event.preventDefault(); });
  tools.addEventListener("click",event=>{
    const button=event.target.closest("button");
    if (!button) return;
    const {cmd,insert:kind}=button.dataset;
    if (cmd) command(cmd);
    if (kind==="link") {
      const href=prompt("Адрес ссылки");
      if (!href) return;
      if (!/^(https?:\/\/|mailto:)/i.test(href.trim())) { feedback.textContent="Укажите ссылку HTTP, HTTPS или Mailto."; return; }
      if (selection && !selection.collapsed) command("createLink",href.trim());
      else insert([{tag:"a",href:href.trim(),children:[href.trim()]}]);
    }
    if (kind==="table") {
      const size=prompt("Количество строк и столбцов через пробел","3 3");
      if (!size) return;
      const [rows,columns]=size.trim().split(/\s+/).map(Number);
      if (![rows,columns].every(num=>Number.isInteger(num) && num>=1 && num<=20)) {
        feedback.textContent="Укажите от 1 до 20 строк и столбцов.";
        return;
      }
      const lines=Array.from({length:rows},(_,row)=>({tag:"tr",children:Array.from({length:columns},()=>({
        tag:row ? "td" : "th",children:[{tag:"br"}],
      }))}));
      insert([{tag:"table",children:[{tag:"tbody",children:lines}]},{tag:"p",children:[{tag:"br"}]}]);
    }
    if (["img","gallery","video","file"].includes(kind)) form.querySelector('[data-news-upload="'+kind+'"]').click();
  });
  tools.addEventListener("change",event=>{
    const input=event.target;
    if (input.hasAttribute("data-news-align")) command(input.value);
    else if (input.dataset.cmd) command(input.dataset.cmd,input.value);
    else return;
    if (input.tagName==="SELECT") input.selectedIndex=0;
  });
  for (const field of form.querySelectorAll("[data-news-upload]")) {
    field.addEventListener("change",()=>{
      const files=[...field.files];
      field.value="";
      if (!files.length) return;
      void editAsync(async()=>{
        const kind=field.dataset.newsUpload;
        const media=[];
        for (const file of files) media.push({tag:kind==="gallery" ? "img" : kind,id:await upload(file),label:file.name});
        insert(kind==="gallery" ? [{tag:"figure",children:media},{tag:"p",children:[{tag:"br"}]}] :
          [...media,{tag:"p",children:[{tag:"br"}]}]);
      });
    });
  }
  body.addEventListener("paste",event=>{
    event.preventDefault();
    remember();
    const clipboard=event.clipboardData;
    const plain=clipboard.getData("text/plain");
    const html=clipboard.getData("text/html");
    const images=[...clipboard.files].filter(file=>imageTypes[file.type]);
    if (form.elements.plainPaste.checked || !html && !images.length) {
      command("insertText",plain);
      return;
    }
    void editAsync(async()=>{
      const media=[];
      for (const file of images) media.push({tag:"img",id:await upload(file),label:file.name});
      const used=new Map();
      let clipboardImage=0;
      const template=document.createElement("template");
      template.innerHTML=html;
      const entries=html ? parseNewsNodes(template.content,{word:true,importImage:(src,alt)=>{
        if (used.has(src)) return {...used.get(src),label:alt || used.get(src).label};
        const match=/^data:(image\/(?:png|jpeg|webp));base64,([a-z0-9+/=\s]+)$/i.exec(src ?? "");
        const asset=match ? {tag:"img",id:saveUpload("data:"+match[1]+";base64,"+match[2].replace(/\s/g,""),
          "Вставленное изображение."+imageTypes[match[1].toLowerCase()]),label:alt || ""} : media[clipboardImage++];
        if (src && asset) used.set(src,asset);
        return asset;
      }}):[plain,...media];
      if (html && !template.content.querySelector("img")) entries.push(...media);
      insert(entries);
    });
  });
  let selectedMedia=null;
  const mediaTools=form.querySelector("[data-news-media-tools]");
  body.addEventListener("click",event=>{
    selectedMedia=event.target.closest("[data-news-asset]");
    mediaTools.hidden=!selectedMedia;
  });
  body.addEventListener("click",event=>{ if (event.target.closest("a")) event.preventDefault(); });
  mediaTools.querySelector("[data-news-remove-media]").addEventListener("click",()=>{
    if (!selectedMedia?.isConnected) return;
    const figure=selectedMedia.closest("figure");
    const range=document.createRange();
    range.selectNode(figure?.childElementCount===1 ? figure : selectedMedia);
    selection=range;
    command("delete");
    mediaTools.hidden=true;
    selectedMedia=null;
  });
  const replace=mediaTools.querySelector("input");
  mediaTools.querySelector("[data-news-replace-media]").addEventListener("click",()=>{
    const kind=selectedMedia?.localName;
    replace.accept=kind==="img" ? ".jpg,.jpeg,.png,.webp" : kind==="video" ? ".mp4,.webm" : "";
    replace.click();
  });
  replace.addEventListener("change",()=>{
    const file=replace.files[0], current=selectedMedia;
    replace.value="";
    if (!file || !current?.isConnected) return;
    void editAsync(async()=>{
      const id=await upload(file);
      const kind=current.localName;
      const range=document.createRange();
      const figure=current.closest("figure");
      range.selectNode(figure?.childElementCount===1 ? figure : current);
      selection=range;
      insert([{tag:kind==="a" ? "file" : kind,id,label:file.name}]);
      mediaTools.hidden=true;
      selectedMedia=null;
    });
  });
  return {body,read,upload,get busy(){return working;},entries:()=>parseNewsNodes(body),payload(ids){
    const files=[...ids].map(id=>[id,uploads.get(id)]).filter(([,file])=>file);
    if (files.reduce((sum,[,file])=>sum+file.bytes,0)>maxBytes) throw new Error("Общий размер вложений ограничен 16 МБ.");
    return files.map(([id,{name,base64}])=>({id,name,base64}));
  }};
}
