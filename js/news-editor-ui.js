import { attachNewsDocument } from "./news-editor-document.js";
import { coverMarkup, newsCards, newsDate, newsEscape, newsLabel, newsMinute, newsViewer, renderNewsArticle } from "./news-ui.js";

const path="/api/portal/manage/news";
const statusLabels={draft:"Черновик",scheduled:"Запланирована",published:"Опубликована",archived:"Архивирована"};
const field=(name,label,type,value="")=>`<label class="form-field"><span>${label}</span><input class="field" type="${type}" name="${name}" value="${newsEscape(value)}"></label>`;
const tool=(caption,operation,label=caption)=>`<button type="button" class="small-btn" ${operation} title="${label}" aria-label="${label}">${caption}</button>`;
const selector=(name,label,rows,on)=>`<label class="form-field"><span>${label}</span>
  <select multiple size="4" class="select" name="${name}" aria-label="${label}">
    ${rows.map(row=>`<option value="${newsEscape(row.id)}" ${on.includes(row.id) ? "selected" : ""}>
      ${newsEscape(row.name)}${row.number ? " · "+newsEscape(row.number) : ""}</option>`).join("")}</select></label>`;

export function renderStaffNewsAdmin() {
  return `<section class="card settings-card staff-news-management"><div class="section-title"><h2>Новости портала</h2>
    <button class="btn btn-outline" type="button" data-news-action="new">Создать новость</button></div>
    <p role="status" data-news-message></p><div data-news-editor></div><div data-news-admin-list></div></section>`;
}

function editorMarkup(item,page) {
  const audience=JSON.parse(item.audience_json ?? "null") || {unitIds:item.org_unit_id ? [item.org_unit_id] : []};
  const restricted=Object.values(audience).some(values=>values.length);
  return `<form class="news-editor" data-news-edit-form>
    <div class="section-title"><h3>${item.id ? "Редактирование новости" : "Новая публикация"}</h3><div class="library-actions">
      <button class="small-btn" type="submit">${item.displayStatus==="scheduled" ? "Сохранить расписание" : "Сохранить черновик"}</button>
      <button class="small-btn" type="button" data-news-preview>Предпросмотр</button>
      ${item.displayStatus!=="scheduled" ? '<button class="btn" type="submit" value="publish">Опубликовать</button>' : ""}
      <button class="small-btn" type="button" data-news-action="close">Закрыть</button>
    </div></div><p role="status" tabindex="-1" data-news-editor-status></p>
    <div class="news-editor-grid">
      <div class="news-editor-content">
        <label class="form-field"><span>Заголовок</span><input class="field" name="title" maxlength="160" required value="${newsEscape(item.title)}"></label>
        <div class="news-cover-editor">
          <div data-news-cover-preview></div>
          <div class="news-cover-settings">
            <label class="form-field"><span>Обложка · JPG, PNG или WebP</span>
              <input class="field" type="file" name="cover" accept=".jpg,.jpeg,.png,.webp"></label>
            <button class="small-btn" type="button" data-news-cover-remove>Убрать обложку</button>
            <div data-news-crop>
              <label>Центр по горизонтали <input name="coverX" type="range" min="0" max="100" value="${item.cover_x ?? 50}"></label>
              <label>Центр по вертикали <input name="coverY" type="range" min="0" max="100" value="${item.cover_y ?? 50}"></label>
            </div>
          </div>
        </div>
        <h4 id="news-editor-heading">Текст статьи</h4>
        <div class="news-format-tools" data-news-format-tools role="group" aria-label="Форматирование статьи">
          <select class="select" data-cmd="formatBlock" aria-label="Стиль абзаца">
            <option value="" disabled selected>Абзац и заголовки</option><option value="p">Абзац</option>
            <option value="h2">Заголовок</option><option value="h3">Подзаголовок</option><option value="h4">Малый заголовок</option>
            <option value="blockquote">Цитата</option></select>
          <select class="select" data-cmd="fontSize" aria-label="Размер текста">
            <option value="" disabled selected>Размер</option>${[12,14,16,18,20,24,28].map((size,index)=>`<option value="${index+1}">${size} px</option>`).join("")}</select>
          ${tool("<b>Ж</b>",'data-cmd="bold"',"Полужирный")}${tool("<i>К</i>",'data-cmd="italic"',"Курсив")}
          ${tool("<u>П</u>",'data-cmd="underline"',"Подчёркивание")}
          <label>Цвет <input data-cmd="foreColor" type="color" value="#5f051f"></label>
          <label>Выделение <input data-cmd="hiliteColor" type="color" value="#fff1cc"></label>
          <select class="select" data-news-align aria-label="Выравнивание">
            <option value="" disabled selected>Выравнивание</option><option value="justifyLeft">По левому краю</option>
            <option value="justifyCenter">По центру</option><option value="justifyRight">По правому краю</option>
            <option value="justifyFull">По ширине</option></select>
          ${tool("• Список",'data-cmd="insertUnorderedList"')}${tool("1. Список",'data-cmd="insertOrderedList"')}
          ${tool("Линия",'data-cmd="insertHorizontalRule"',"Разделитель")}
          ${tool("Изображение",'data-insert="img"')}${tool("Галерея",'data-insert="gallery"')}
          ${tool("Видео",'data-insert="video"')}${tool("Таблица",'data-insert="table"')}
          ${tool("Ссылка",'data-insert="link"')}${tool("Вложение",'data-insert="file"')}
          ${tool("↶",'data-cmd="undo"',"Отменить действие")}${tool("↷",'data-cmd="redo"',"Повторить действие")}
          <label><input type="checkbox" name="plainPaste"> Вставлять без форматирования</label>
          <input hidden type="file" data-news-upload="img" accept=".jpg,.jpeg,.png,.webp">
          <input hidden type="file" data-news-upload="gallery" accept=".jpg,.jpeg,.png,.webp" multiple>
          <input hidden type="file" data-news-upload="video" accept=".mp4,.webm">
          <input hidden type="file" data-news-upload="file" accept=".pdf,.docx,.pptx,.xlsx,.zip,.txt,.mp3,.wav,.mp4,.webm,.jpg,.jpeg,.png,.webp">
        </div>
        <div class="news-format-tools" data-news-media-tools hidden>
          <button class="small-btn" type="button" data-news-replace-media>Заменить файл</button>
          <button class="small-btn" type="button" data-news-remove-media>Убрать из статьи</button><input type="file" hidden>
        </div>
        <div class="news-doc news-editable" data-news-document contenteditable="true" role="textbox" aria-multiline="true" aria-labelledby="news-editor-heading"></div>
        <small class="news-help">Можно вставить текст, таблицы и доступные в буфере изображения прямо из Word. Общий размер файлов — до 16 МБ.</small>
      </div>
      <aside class="news-editor-options">
        <fieldset><legend>Публикация</legend>
          <label class="form-field"><span>Приоритет</span><select name="importance" class="select">
            ${Object.entries({...newsLabel,pinned:"Закреплённая"}).map(([id,label])=>`<option value="${id}"
              ${(item.pinned_until && item.importance==="regular" ? "pinned" : item.importance)===id ? "selected" : ""}>${label}</option>`).join("")}
          </select></label>
          <div data-news-pin>${field("pinnedUntil","Закрепить до","datetime-local",newsMinute(item.pinned_until))}</div>
          ${field("scheduledAt","Запланировать на","datetime-local",newsMinute(item.scheduled_at))}
          ${field("expiresAt","Актуальна до","datetime-local",newsMinute(item.expires_at))}
          <small class="news-help">Пустая дата начала означает публикацию сразу. Пустая дата окончания оставляет новость в ленте. Время Алматы.</small>
        </fieldset>
        <fieldset><legend>Аудитория</legend>
          <label class="form-field"><span>Получатели</span><select name="audience" class="select">
            <option value="all">Все сотрудники</option><option value="selected" ${restricted ? "selected" : ""}>Выбранные получатели</option></select></label>
          <div data-news-audience>
            ${selector("unitIds","Подразделения",page.units,audience.unitIds ?? [])}
            ${selector("positionIds","Должности",page.positions,audience.positionIds ?? [])}
            ${selector("employeeIds","Сотрудники",page.employees,audience.employeeIds ?? [])}
            <small class="news-help">Достаточно совпадения по одному условию. Для выбора нескольких пунктов удерживайте Ctrl или ⌘.</small>
          </div>
        </fieldset>
        <fieldset><legend>Взаимодействие</legend>
          <p class="news-help">Сотрудники могут поставить сердечко. Обязательные публикации требуют отдельного подтверждения.</p>
          <div data-news-due>${field("dueDay","Ознакомиться до конца дня","date",newsMinute(item.review_due_at).slice(0,10))}</div>
        </fieldset>
      </aside>
    </div></form>`;
}

function publicationPreview(payload,cover,read) {
  const viewer=newsViewer("Предпросмотр публикации");
  viewer.content.innerHTML=`<section class="news-preview">
    <div class="library-actions"><button class="small-btn" type="button" data-preview-width="desktop" aria-pressed="true">Десктоп</button>
      <button class="small-btn" type="button" data-preview-width="mobile" aria-pressed="false">Мобильный</button></div>
    <div class="news-preview-frame"><div class="news-preview-tiles"></div><div data-news-preview-article></div></div>
  </section>`;
  const item={...payload,cover,publishedAt:new Date().toISOString(),pinned:Boolean(payload.pinnedUntil)};
  viewer.content.querySelector(".news-preview-tiles").innerHTML=newsCards(
    ["required","important","regular"].map(importance=>({...item,importance,pinned:false})),{preview:true});
  renderNewsArticle(viewer.content.querySelector("[data-news-preview-article]"),item,{preview:true,resolveAsset:read});
  viewer.content.addEventListener("click",event=>{
    const button=event.target.closest("[data-preview-width]");
    if (!button) return;
    viewer.content.querySelector(".news-preview-frame").classList.toggle("is-mobile",button.dataset.previewWidth==="mobile");
    for (const option of viewer.content.querySelectorAll("[data-preview-width]")) option.setAttribute("aria-pressed",String(option===button));
  });
  viewer.show();
}

function showEditor(host,item,page,onSave) {
  host.innerHTML=editorMarkup(item,page);
  const form=host.querySelector("form"), fields=form.elements;
  const feedback=form.querySelector("[data-news-editor-status]");
  const doc=attachNewsDocument(form,item.article ?? [{tag:"p",children:item.body ? [item.body] : [{tag:"br"}]}],item.id,feedback);
  let coverId=item.cover_id ?? "", readingCover=false, saving=false;
  const cover=()=>coverId ? {url:doc.read(coverId,false),x:Number(fields.coverX.value),y:Number(fields.coverY.value)} : null;
  function coverPreview() {
    form.querySelector("[data-news-cover-preview]").innerHTML=coverMarkup(cover());
    form.querySelector("[data-news-crop]").hidden=!coverId;
    form.querySelector("[data-news-cover-remove]").hidden=!coverId;
  }
  function settings() {
    form.querySelector("[data-news-audience]").hidden=fields.audience.value!=="selected";
    form.querySelector("[data-news-due]").hidden=fields.importance.value!=="required";
    form.querySelector("[data-news-pin]").hidden=fields.importance.value!=="pinned";
    fields.pinnedUntil.required=fields.importance.value==="pinned";
  }
  function values(preview=false) {
    const get=name=>fields[name].value;
    const article=doc.entries(), ids=new Set(coverId ? [coverId] : []);
    function collect(nodes) {
      for (const node of nodes) {
        if (node?.id) ids.add(node.id);
        if (node?.children) collect(node.children);
      }
    }
    collect(article);
    const audience={};
    if (get("audience")==="selected") {
      for (const key of ["employeeIds","positionIds","unitIds"]) audience[key]=[...fields[key].selectedOptions].map(option=>option.value);
      if (!preview && !Object.values(audience).some(values=>values.length)) throw new Error("Выберите получателей новости.");
    }
    const hasMedia=doc.body.querySelector("[data-news-asset],table,hr");
    const content=doc.body.innerText.trim();
    if (!preview && !content && !hasMedia) throw new Error("Добавьте текст или медиа в статью.");
    const pinned=get("importance")==="pinned";
    return {title:get("title").trim() || (preview ? "Заголовок публикации" : ""),
      body:content.slice(0,4000) || (hasMedia ? "Медиа в публикации" : ""),
      article,coverId,coverX:Number(get("coverX")),coverY:Number(get("coverY")),audience,
      importance:pinned ? "regular" : get("importance"), pinnedUntil:pinned ? get("pinnedUntil") : "",
      scheduledAt:get("scheduledAt"),expiresAt:get("expiresAt"),dueDay:get("importance")==="required" ? get("dueDay") : "",
      uploads:preview ? [] : doc.payload(ids)};
  }
  fields.cover.addEventListener("change",async()=>{
    const file=fields.cover.files[0];
    fields.cover.value="";
    if (!file || readingCover) return;
    readingCover=true;
    try {
      if (!/\.(jpe?g|png|webp)$/i.test(file.name)) throw new Error("Используйте JPG, PNG или WebP.");
      coverId=await doc.upload(file);
      fields.coverX.value=fields.coverY.value="50";
      coverPreview();
      feedback.textContent="";
    } catch (error) { feedback.textContent=error.message; }
    finally { readingCover=false; }
  });
  for (const field of [fields.coverX,fields.coverY]) field.addEventListener("input",coverPreview);
  form.querySelector("[data-news-cover-remove]").addEventListener("click",()=>{coverId="";coverPreview();});
  fields.importance.addEventListener("change",settings);
  fields.audience.addEventListener("change",settings);
  form.querySelector("[data-news-preview]").addEventListener("click",()=>publicationPreview(values(true),cover(),doc.read));
  form.addEventListener("submit",async event=>{
    event.preventDefault();
    if (saving || readingCover || doc.busy) return;
    const publish=event.submitter?.value==="publish";
    const buttons=[...form.querySelectorAll('button[type="submit"]')];
    saving=true;
    for (const button of buttons) button.disabled=true;
    try { await onSave(values(),publish); }
    catch (error) { feedback.textContent=error.message; feedback.focus({preventScroll:true}); }
    finally { saving=false; for (const button of buttons) button.disabled=false; }
  });
  settings();
  coverPreview();
  fields.title.focus();
}

function registry(page) {
  return `<div class="table-wrap"><table class="news-registry"><thead><tr>
    <th>Обложка и заголовок</th><th>Автор</th><th>Приоритет</th><th>Публикация и срок</th><th>Статус</th>
    <th>Просмотры</th><th>Реакции</th><th>Ознакомления</th><th>Действия</th>
    </tr></thead><tbody>${page.news.length ? page.news.map(item=>`<tr>
      <td><div class="news-registry-title"><span>${coverMarkup(item.cover)}</span><strong>${newsEscape(item.title)}</strong></div></td>
      <td>${newsEscape(item.author || "—")}</td>
      <td>${item.pinned_until ? "Закреплённая" : newsLabel[item.importance]}</td>
      <td>${newsEscape(newsMinute(item.published_at ?? item.scheduled_at).replace("T"," ") || "—")}
        <small>${item.expires_at ? "До "+newsEscape(newsMinute(item.expires_at).replace("T"," ")) : "Без срока окончания"}</small></td>
      <td>${statusLabels[item.displayStatus]}</td><td>${item.views}</td><td>${item.reactions}</td>
      <td>${item.importance==="required" ? item.acknowledgements : "—"}</td>
      <td><div class="library-actions">
        ${["draft","scheduled"].includes(item.displayStatus) ? `<button type="button" class="small-btn" data-news-action="edit" data-id="${item.id}">Изменить</button>` : ""}
        ${item.status==="draft" ? `<button type="button" class="small-btn" data-news-action="publish" data-id="${item.id}">${item.scheduled_at ? "Запланировать" : "Опубликовать"}</button>` : ""}
        <button type="button" class="small-btn" data-news-action="analytics" data-id="${item.id}">Аналитика</button>
        ${item.displayStatus!=="archived" ? `<button type="button" class="small-btn" data-news-action="archive" data-id="${item.id}">В архив</button>` : ""}
      </div></td>
    </tr>`).join("") : '<tr><td colspan="9">Публикаций пока нет.</td></tr>'}</tbody></table></div>
    <div class="library-actions">${page.offset ? `<button data-news-action="page" data-offset="${page.offset-30}" class="small-btn">Назад</button>` : ""}
      ${page.hasMore ? `<button data-news-action="page" data-offset="${page.offset+30}" class="small-btn">Далее</button>` : ""}</div>`;
}

function showAnalytics(item,data) {
  const viewer=newsViewer(item.title);
  const confirmed=data.confirmed.filter(row=>row.inAudience).length;
  const percent=value=>data.total ? Math.round(value*100/data.total)+"%" : "—";
  const metrics=[["Целевая аудитория",data.total],["Уникальные просмотры",data.views],["Охват",percent(data.covered)],["Реакции",data.reactions],
    ...(data.required ? [["Подтверждения",data.confirmed.length],["Процент ознакомления",percent(confirmed)]] : [])];
  viewer.content.innerHTML=`<section class="news-analytics"><h3>Аналитика публикации</h3>
    <dl>${metrics.map(([label,value])=>`<div><dt>${label}</dt><dd>${value}</dd></div>`).join("")}</dl>
    ${data.required ? `<h4>Ожидают подтверждения · ${data.pending.length}</h4>
      ${data.pending.length ? `<ul>${data.pending.map(row=>`<li>${newsEscape(row.name)}</li>`).join("")}</ul>` : "<p>Все получатели подтвердили ознакомление.</p>"}
      <h4>История подтверждений</h4>${data.confirmed.length ? `<ul>${data.confirmed.map(row=>
        `<li>${newsEscape(row.name)} · ${newsEscape(newsMinute(row.acknowledgedAt).replace("T"," "))}${row.inAudience ? "" : " · Вне текущей аудитории"}</li>`).join("")}</ul>` : "<p>Подтверждений пока нет.</p>"}` : ""}
    </section>`;
  viewer.show();
}

export function attachStaffNewsAdmin(host,api) {
  if (!host) return;
  const message=host.querySelector("[data-news-message]");
  const editor=host.querySelector("[data-news-editor]");
  const list=host.querySelector("[data-news-admin-list]");
  const create=host.querySelector('[data-news-action="new"]');
  let page,openRequest=0;
  create.disabled=true;
  function close() {
    openRequest++;
    editor.replaceChildren();
    list.hidden=false;
    create.hidden=false;
    create.focus({preventScroll:true});
  }
  async function load(offset=0) {
    page=await api(path+"?offset="+offset);
    list.innerHTML=registry(page);
    create.disabled=false;
  }
  function edit(item) {
    list.hidden=true;
    create.hidden=true;
    message.textContent="";
    showEditor(editor,item,page,async(payload,publish)=>{
      let id=item.id, saved=false;
      try {
        const result=await api(id ? path+"/"+id : path,{method:id ? "PUT" : "POST",body:JSON.stringify(payload)});
        id=id ?? result.id;
        saved=true;
        if (publish) await api(path+"/"+id+"/publish",{method:"POST",body:"{}"});
      } catch (error) {
        if (!saved) throw error;
        close();
        message.textContent="Черновик сохранён. "+error.message;
        await load();
        return;
      }
      close();
      message.textContent=publish ? payload.scheduledAt > newsMinute(new Date()) ?
        "Публикация запланирована." : "Новость опубликована." :
        item.displayStatus==="scheduled" ? "Расписание обновлено." : "Черновик сохранён.";
      await load();
    });
  }
  host.addEventListener("click",async event=>{
    const button=event.target.closest("[data-news-action]");
    if (!button || !page) return;
    const {newsAction:action,id,offset}=button.dataset;
    if (action==="close") { close(); return; }
    button.disabled=true;
    const request=++openRequest;
    try {
      if (action==="new") { edit({}); return; }
      if (action==="edit") {
        const item=await api(path+"/"+id);
        if (request===openRequest) edit({...item,displayStatus:page.news.find(row=>row.id===id)?.displayStatus});
        return;
      }
      if (action==="page") { await load(Number(offset)); return; }
      if (action==="analytics") {
        const data=await api(path+"/"+id+"/analytics");
        if (request===openRequest) showAnalytics(page.news.find(item=>item.id===id),data);
        return;
      }
      if (action==="archive" && !confirm("Убрать новость из ленты сотрудников?")) return;
      await api(path+"/"+id+"/"+action,{method:"POST",body:"{}"});
      message.textContent=action==="archive" ? "Новость перемещена в архив." : "Настройки публикации применены.";
      await load(page.offset);
    } catch (error) { message.textContent=error.message; }
    finally { button.disabled=false; }
  });
  void load().catch(error=>{message.textContent=error.message;});
}
