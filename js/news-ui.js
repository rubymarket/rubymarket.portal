import { createContentViewer } from "./content-viewer-ui.js";
import { portalIcon } from "./staff-home-ui.js";

export const newsEscape = value => String(value ?? "").replace(/[&<>"']/g,char=>
  ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"})[char]);
export const newsDate = value => value ? new Date(value).toLocaleDateString("ru-RU",{timeZone:"Asia/Almaty"}) : "—";
export const newsMinute = value => value ? new Intl.DateTimeFormat("sv-SE",{
  timeZone:"Asia/Almaty",dateStyle:"short",timeStyle:"short",
}).format(new Date(value)).replace(" ","T") : "";
export const newsUrl = id => "/api/portal/news/"+encodeURIComponent(id);
export const assetUrl = (id,file) => newsUrl(id)+"/asset/"+encodeURIComponent(file);
export const newsLabel = {regular:"Обычная",important:"Важная",required:"Обязательная"};
const pendingReactions=new Set();

function status(item) {
  if (item.importance==="required") return item.acknowledgedAt ? "Ознакомление подтверждено" : "Нужно подтвердить ознакомление";
  if (item.pinned) return "Закреплено";
  if (item.importance==="important") return "Важно";
  return item.expired ? "Архив" : "";
}

export function coverMarkup(cover) {
  if (!cover) return '<div class="news-visual news-visual-fallback" aria-hidden="true">'+portalIcon("ruby")+'</div>';
  return `<img class="news-visual" src="${newsEscape(cover.url)}" alt="" loading="lazy" decoding="async"
    style="object-position:${Number(cover.x) || 0}% ${Number(cover.y) || 0}%">`;
}

function reaction(item) {
  return `<button type="button" class="small-btn news-reaction" data-news-reaction="${newsEscape(item.id)}"
    aria-pressed="${Boolean(item.reacted)}" aria-label="Нравится">${portalIcon("heart")} <span>${Number(item.reactionCount) || 0}</span></button>`;
}

// Keep a publication's placeholder when reading changes its position in the feed.
function homeArtwork(item) {
  if (item.importance==="required") return "team";
  if (item.importance==="important") return "study";
  return ["study","gift","team"][String(item.id).charCodeAt(0)%3];
}

export function newsCards(items,{preview=false,showcase=false}={}) {
  if (!items.length) return '<p class="home-no-news">Актуальных публикаций пока нет.</p>';
  return items.map(item=>{
    const size=item.importance==="required" && !item.acknowledgedAt ? "large" : item.pinned || item.importance==="important" ? "medium" : "compact";
    const unread=!item.viewedAt && !item.acknowledgedAt;
    const label=status(item);
    const badge=item.importance==="required" ? (item.acknowledgedAt ? "Подтверждено" : "Обязательно") : label;
    const artwork=showcase && !item.cover ? ` data-artwork="${homeArtwork(item)}"` : "";
    const marker=unread && !preview ? '<span class="news-unread" role="img" aria-label="Не прочитано"></span>' : "";
    const opening=preview ? "<div" : '<button type="button" data-news-open="'+newsEscape(item.id)+'"';
    return `<article class="news-tile news-tile-${size}" data-news-id="${newsEscape(item.id)}"${artwork}>
      ${coverMarkup(item.cover)}
      ${opening} class="news-tile-open">
        ${showcase ? `<span class="news-flag">${marker}${newsEscape(badge)}</span>` : marker}
        <span class="news-tile-caption"><strong>${newsEscape(item.title)}</strong>
          <small>${newsEscape(newsDate(item.publishedAt))}${label && !showcase ? " · "+newsEscape(label) : ""}</small></span>
      ${preview ? "</div>" : "</button>"}
      ${preview ? "" : reaction(item)}</article>`;
  }).join("");
}

export function renderNewsDocument(target, article, resolveAsset, {editable=false}={}) {
  function append(parent, entries) {
    for (const entry of entries) {
      if (typeof entry==="string") { parent.append(entry); continue; }
      const {tag,id,label}=entry;
      if (["img","video","file"].includes(tag)) {
        const media=document.createElement(tag==="file" ? "a" : tag);
        media.dataset.newsAsset=id;
        if (tag==="file") {
          media.href=resolveAsset(id,true);
          media.download=label || "Вложение";
          media.textContent=label || "Скачать вложение";
        } else {
          media.src=resolveAsset(id,false);
          if (tag==="img") { media.alt=label || ""; media.loading="lazy"; media.draggable=false; }
          else {
            media.dataset.label=label || "";
            media.controls=!editable;
            media.playsInline=true;
            media.preload="metadata";
          }
        }
        if (editable && parent.tagName!=="FIGURE") {
          const block=document.createElement("figure");
          block.contentEditable="false";
          block.append(media);
          parent.append(block);
        } else parent.append(media);
        continue;
      }
      const node=document.createElement(tag);
      if (tag==="a") { node.href=entry.href; node.rel="noopener noreferrer"; }
      if (entry.align) node.style.textAlign=entry.align;
      if (entry.color) node.style.color=entry.color;
      if (entry.highlight) node.style.backgroundColor=entry.highlight;
      if (entry.size) node.style.fontSize=entry.size+"px";
      if (entry.colspan) node.colSpan=entry.colspan;
      if (entry.rowspan) node.rowSpan=entry.rowspan;
      append(node,entry.children ?? []);
      if (tag==="table" && !editable) {
        const wrap=document.createElement("div");
        wrap.className="news-table-wrap";
        wrap.tabIndex=0;
        wrap.append(node);
        parent.append(wrap);
      } else parent.append(node);
    }
  }
  target.replaceChildren();
  append(target,article);
}

let viewerNumber=0;
export function newsViewer(title) {
  const viewer=createContentViewer(title);
  viewer.dialog.classList.add("news-viewer");
  const label=viewer.dialog.querySelector(".viewer-heading h2");
  label.id="news-viewer-title-"+(++viewerNumber);
  viewer.dialog.setAttribute("aria-labelledby",label.id);
  return viewer;
}

export function renderNewsArticle(target, item, {preview=false, resolveAsset=(id,download)=>assetUrl(item.id,id)+(download ? "?download=1" : "")}={}) {
  target.innerHTML=`<article class="news-publication">
    <header class="news-article-cover">${coverMarkup(item.cover)}
      <div><h1>${newsEscape(item.title)}</h1>
      <p>${newsEscape(newsDate(item.publishedAt))}${status(item) ? " · "+newsEscape(status(item)) : ""}</p></div></header>
    <div class="news-doc"></div>
    ${preview ? "" : `<footer class="news-article-actions">${reaction(item)}
      ${item.dueAt && !item.acknowledgedAt ? `<small>Ознакомиться до ${newsEscape(newsDate(item.dueAt))}</small>` : ""}
      ${item.importance==="required" && !item.acknowledgedAt ? `<button type="button" class="btn" data-news-acknowledge="${newsEscape(item.id)}">Подтвердить ознакомление</button>` : ""}
      <span role="status" tabindex="-1" data-news-feedback>${item.acknowledgedAt ? "Ознакомление подтверждено "+newsDate(item.acknowledgedAt) : ""}</span>
    </footer>`}</article>`;
  renderNewsDocument(target.querySelector(".news-doc"),item.article ?? [{tag:"p",children:[item.body ?? ""]}],resolveAsset);
}

export async function openNewsArticle(id,title,api,refreshed) {
  const viewer=newsViewer(title || "Публикация");
  viewer.content.textContent="Загружаем публикацию…";
  let changed=false,closed=false;
  viewer.dialog.addEventListener("close",()=>{
    closed=true;
    if (changed) refreshed();
  },{once:true});
  viewer.show();
  try {
    const article=await api(newsUrl(id));
    if (closed) return;
    viewer.setTitle(article.title);
    renderNewsArticle(viewer.content,article);
    bindNewsActions(viewer.content,api,()=>{ changed=true; });
    await api(newsUrl(id)+"/view",{method:"POST",body:"{}"});
    if (closed) refreshed();
    else changed=true;
    for (const tile of document.querySelectorAll(".news-tile[data-news-id]")) {
      if (tile.dataset.newsId===id) tile.querySelector(".news-unread")?.remove();
    }
  } catch (error) {
    if (!closed && !viewer.content.querySelector(".news-publication")) viewer.content.textContent=error.message;
    else if (!closed) viewer.showSaved(error.message);
  }
}

export function bindNewsActions(host,api,refreshed=()=>{}) {
  host.addEventListener("click",async event=>{
    const button=event.target.closest("[data-news-open],[data-news-reaction],[data-news-acknowledge]");
    if (!button || button.disabled) return;
    const feedback=host.querySelector("[data-news-feedback]");
    if (button.dataset.newsOpen) {
      void openNewsArticle(button.dataset.newsOpen,button.querySelector("strong")?.textContent,api,refreshed);
      return;
    }
    const id=button.dataset.newsReaction ?? button.dataset.newsAcknowledge;
    if (pendingReactions.has(id)) return;
    button.disabled=true;
    pendingReactions.add(id);
    try {
      if (button.dataset.newsReaction) {
        const result=await api(newsUrl(id)+"/reaction",{
          method:button.getAttribute("aria-pressed")==="true" ? "DELETE" : "PUT",body:"{}",
        });
        for (const control of document.querySelectorAll("[data-news-reaction]")) {
          if (control.dataset.newsReaction!==id) continue;
          control.setAttribute("aria-pressed",String(result.reacted));
          control.querySelector("span").textContent=String(result.count);
        }
      } else {
        const result=await api(newsUrl(id)+"/acknowledge",{method:"POST",body:"{}"});
        if (feedback) {
          feedback.textContent="Ознакомление подтверждено "+newsDate(result.acknowledgedAt);
          feedback.focus({preventScroll:true});
        }
        button.remove();
      }
      refreshed();
    } catch (error) { if (feedback) feedback.textContent=error.message; }
    finally { pendingReactions.delete(id); button.disabled=false; }
  });
}

export function openNewsArchive(api,refreshed) {
  const viewer=newsViewer("Все публикации");
  viewer.content.innerHTML=`<section class="news-archive-results">
    <p role="status" data-news-feedback></p><div class="news-archive-grid"></div>
    <button class="small-btn" type="button">Показать ещё</button></section>`;
  const grid=viewer.content.querySelector(".news-archive-grid");
  const button=viewer.content.querySelector("button");
  const feedback=viewer.content.querySelector("[data-news-feedback]");
  let offset=0;
  async function load() {
    button.disabled=true;
    feedback.textContent="Загружаем публикации…";
    try {
      const page=await api("/api/portal/news?archive=1&offset="+offset);
      const visible=new Set([...grid.children].map(tile=>tile.dataset.newsId));
      const items=page.news.filter(item=>!visible.has(item.id));
      if (items.length) grid.insertAdjacentHTML("beforeend",newsCards(items));
      offset+=page.news.length;
      feedback.textContent=grid.childElementCount ? "" : "Публикаций пока нет.";
      button.hidden=!page.hasMore;
    } catch (error) { feedback.textContent=error.message; }
    finally { button.disabled=false; }
  }
  button.addEventListener("click",load);
  bindNewsActions(viewer.content,api,refreshed);
  viewer.dialog.addEventListener("close",()=>refreshed(),{once:true});
  viewer.show();
  void load();
}

export function attachNewsShowcase(section,api,refreshed) {
  const strip=section.querySelector("[data-home-news-current]");
  const previous=section.querySelector('[data-news-scroll="-1"]');
  const next=section.querySelector('[data-news-scroll="1"]');
  const motion=matchMedia("(prefers-reduced-motion: reduce)");
  const interval=8000;
  const listeners=new AbortController();
  const signal=listeners.signal;
  let timer;
  let frame=null;
  let hoveringCards=false;

  function scheduleAutomaticScroll(delay=interval) {
    clearTimeout(timer);
    timer=setTimeout(autoScroll,delay);
  }

  function stopAnimation() {
    if (frame===null) return;
    cancelAnimationFrame(frame);
    frame=null;
    strip.removeAttribute("data-news-scrolling");
  }

  function moveTo(left) {
    stopAnimation();
    const from=strip.scrollLeft;
    const distance=left-from;
    if (motion.matches || Math.abs(distance)<=2) {
      strip.scrollTo({left,behavior:"instant"});
      updateControls();
      scheduleAutomaticScroll();
      return;
    }
    strip.setAttribute("data-news-scrolling","");
    const start=performance.now();
    const duration=680+Math.min(400,Math.abs(distance)*.5);
    function step(now) {
      const progress=motion.matches ? 1 : Math.min(1,Math.max(0,(now-start)/duration));
      // Ease in for the first third and decelerate over the remaining two thirds.
      const eased=progress**2*(6-8*progress+3*progress**2);
      strip.scrollTo({left:from+distance*eased,behavior:"instant"});
      if (progress<1) {
        frame=requestAnimationFrame(step);
        return;
      }
      stopAnimation();
      updateControls();
      scheduleAutomaticScroll();
    }
    clearTimeout(timer);
    frame=requestAnimationFrame(step);
  }

  function scroll(direction) {
    const limit=strip.scrollWidth-strip.clientWidth;
    const position=strip.scrollLeft;
    const start=strip.getBoundingClientRect().left;
    const offsets=[...strip.children].map(tile=>tile.getBoundingClientRect().left-start+position);
    const gap=parseFloat(getComputedStyle(strip).columnGap) || 0;
    const pageWidth=strip.clientWidth+gap;
    const stops=[0,...offsets.filter(offset=>offset>2 && offset<limit-2),limit];
    const left=direction>0
      ? stops.findLast(offset=>offset>position+2 && offset<=position+pageWidth+2) ?? limit
      : stops.find(offset=>offset<position-2 && offset>=position-pageWidth-2) ?? 0;
    moveTo(left);
  }
  function updateControls() {
    const focused=document.activeElement;
    const keyboardFocus=focused?.matches(":focus-visible");
    previous.hidden=strip.scrollLeft<=2;
    next.hidden=strip.scrollLeft>=strip.scrollWidth-strip.clientWidth-2;
    if (keyboardFocus && (focused===previous || focused===next) && focused.hidden) {
      const alternative=focused===previous ? next : previous;
      (alternative.hidden ? strip : alternative).focus({preventScroll:true});
    }
  }
  for (const [button,direction] of [[previous,-1],[next,1]]) {
    button.addEventListener("click",()=>{
      hoveringCards=false;
      scroll(direction);
    },{signal});
  }
  section.addEventListener("pointermove",event=>{
    if (event.pointerType==="mouse") hoveringCards=strip.contains(event.target);
  },{passive:true,signal});
  section.addEventListener("pointerleave",()=>{ hoveringCards=false; },{signal});
  for (const type of ["pointerdown","wheel","keydown"]) {
    strip.addEventListener(type,event=>{
      if (type==="wheel" && (event.deltaX || event.shiftKey)) hoveringCards=false;
      stopAnimation();
      scheduleAutomaticScroll();
    },{passive:true,signal});
  }
  strip.addEventListener("scroll",()=>{
    updateControls();
    if (frame===null) scheduleAutomaticScroll();
  },{passive:true,signal});
  section.querySelector("[data-news-archive]").addEventListener("click",()=>openNewsArchive(api,refreshed),{signal});
  const observer=new ResizeObserver(updateControls);
  observer.observe(strip);
  const order=()=>[...strip.children].map(item=>item.dataset.newsId).join();
  let currentOrder=order();
  const list=new MutationObserver(()=>{
    const nextOrder=order();
    if (currentOrder!==nextOrder) {
      stopAnimation();
      strip.scrollTo({left:0,behavior:"instant"});
      scheduleAutomaticScroll();
    }
    currentOrder=nextOrder;
    updateControls();
  });
  list.observe(strip,{childList:true});
  updateControls();
  function autoScroll() {
    const limit=strip.scrollWidth-strip.clientWidth;
    if (limit<=2 || motion.matches || document.hidden || hoveringCards ||
      strip.querySelector(":focus-visible") || document.querySelector(".news-viewer[open]")) {
      scheduleAutomaticScroll(1000);
      return;
    }
    if (strip.scrollLeft>=limit-2) moveTo(0);
    else scroll(1);
  }
  scheduleAutomaticScroll();
  return ()=>{
    clearInterval(timer);
    stopAnimation();
    listeners.abort();
    observer.disconnect();
    list.disconnect();
  };
}
