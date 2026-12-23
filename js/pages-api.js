import data from "./pages-data.js";

const {snapshot,assignmentId,assessment,task,newsIds} = data;
const learningPath = "/api/learning/assignments";
const detailPath = `${learningPath}/${assignmentId}`;
const quizPath = `${detailPath}/assessments/${assessment.assessment.id}`;
const taskPath = "/api/portal/tasks";
const taskDetail = `${taskPath}/assignments/${task}`;
const newsPath = "/api/portal/news";
const notifications = "/api/portal/notifications";
const birthdayPath = "/api/portal/calendar/birthdays";
const stateKey = "rubymarket-pages-demo-v1";
const sessionKey = stateKey+":signed-in";
const unavailable = "Это действие доступно в серверной версии портала.";
const demoSession = "pages-demo-current";

const json = (value,status=200) => new Response(JSON.stringify(value),{
  status,headers:{"Content-Type":"application/json; charset=utf-8"},
});
const error = (message,status=404) => json({error:message},status);
const now = () => new Date().toISOString();
const included = (value,search) => String(value ?? "").toLocaleLowerCase("ru").includes(search);

function timedSnapshot(value) {
  const shift = Date.now() - Date.parse(snapshot["/api/portal/dashboard"].asOf);
  function walk(entry) {
    if (Array.isArray(entry)) return entry.map(walk);
    if (entry && typeof entry==="object") return Object.fromEntries(Object.entries(entry).map(([key,item])=>[key,walk(item)]));
    if (typeof entry==="string" && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(entry) && Number.isFinite(shift)) {
      const time=Date.parse(entry);
      if (Number.isFinite(time)) return new Date(time+shift).toISOString();
    }
    return entry;
  }
  return walk(value);
}

export function installPreviewApi() {
  const fetchAssets = window.fetch.bind(window);
  const fixture = timedSnapshot(snapshot);
  const question = assessment.questions[0];
  let signedIn = false;
  let state = {opened:false,studied:false,attempts:[],articles:{},read:[],task:null,viewMode:"shelves",preferences:{}};
  try {
    signedIn = sessionStorage.getItem(sessionKey)==="true";
    state = {...state,...JSON.parse(localStorage.getItem(stateKey))};
  } catch {}

  function save() {
    try {localStorage.setItem(stateKey,JSON.stringify(state));} catch {}
  }

  function session(active) {
    signedIn = active;
    try {sessionStorage.setItem(sessionKey,String(active));} catch {}
  }

  function identity() {
    const original = fixture["/api/auth/me"];
    return {...original,employee:{...original.employee,avatar:state.avatar ?? original.employee.avatar}};
  }

  function article(row) {
    const saved = state.articles[row.id] || {};
    return {...row,...saved,reactionCount:Number(Boolean(saved.reacted))};
  }

  function taskItem(item) {
    return state.task ? {...item,status:"submitted",current_submission_id:"pages-answer",submitted_at:state.task.submitted_at} : item;
  }

  function assignment() {
    const detail = structuredClone(fixture[detailPath]);
    const passed = state.attempts.some(attempt=>attempt.passed);
    const completed = passed && state.studied;
    detail.assignment.status = completed ? "completed" : state.opened || state.attempts.length ? "in_progress" : "assigned";
    detail.progress = 50*(Number(passed)+Number(state.studied));
    Object.assign(detail.steps[0],{opened:state.opened,completed:state.studied});
    detail.steps[1].completed = passed;
    Object.assign(detail.assessments[0],{
      completed:passed,attemptsUsed:state.attempts.length,
      attempts:state.attempts.map(attempt=>({
        id:attempt.id,attempt_number:attempt.number,score_percent:attempt.score,status:attempt.passed?"passed":"failed",
      })),
    });
    return detail;
  }

  function markArticle(id,changes) {
    state.articles[id] = {...state.articles[id],...changes};
    save();
  }

  function newsList(source) {
    return {...source,news:source.news.map(article)};
  }

  function notifyList() {
    const source = fixture[notifications+"?offset=0"];
    const items = source.items.map(item=>({...item,read_at:state.read.includes(item.id) ? now() : item.read_at}));
    return {...source,items,unread:items.filter(item=>!item.read_at).length,preferences:{...source.preferences,...state.preferences}};
  }

  function dashboard() {
    const home = structuredClone(fixture["/api/portal/dashboard"]);
    const course = assignment();
    const complete = course.assignment.status==="completed";
    home.learning.completed = Number(complete);
    home.learning.upcoming = complete ? [] : home.learning.upcoming.map(item=>({...item,progress:course.progress,status:course.assignment.status}));
    home.coverage.studied = Number(state.studied);
    home.coverage.value = state.studied ? 100 : 0;
    if (state.task) {
      home.tasks.open = 0;
      home.tasks.underReview = 1;
    }
    home.feed.myDay = home.feed.myDay
      .filter(card=>!(complete && card.sourceId===assignmentId) && !(state.task && card.sourceId===task))
      .map(card=>card.sourceId===assignmentId ? {...card,progress:course.progress,status:course.assignment.status} : card);
    const unread = notifyList().unread;
    const notices = home.feed.groups.find(group=>group.id==="notifications");
    if (notices && !unread) notices.items = [];
    else if (notices?.items.length) {
      notices.items[0].unread = unread;
      notices.items[0].title = `Непрочитанные уведомления · ${unread}`;
    }
    return {...home,news:home.news.map(article),newsShowcase:home.newsShowcase.map(article)};
  }

  function dispatch(url,method,body) {
    const path = url.pathname;
    if (path==="/api/health") return json({status:"ok",mode:"staff-preview",release:"pages-preview"});
    if (path==="/api/modules") return json(fixture[path]);
    if (path==="/api/auth/telegram/config") return json({enabled:false,sessionsEnabled:true,sessionTransportReady:true});
    if (path==="/api/auth/login" && method==="POST") {
      if (String(body?.identifier).trim().toLowerCase()!=="test" || body?.password!=="Test") {
        return error("Для демо используйте логин Test и пароль Test.",401);
      }
      session(true);
      return json(identity());
    }
    if (path==="/api/auth/logout" && method==="POST") {session(false);return json({loggedOut:true});}
    if (!signedIn) return error("Войдите в демо-портал.",401);
    if (path==="/api/auth/me" && method==="GET") return json(identity());

    if (path==="/api/portal/dashboard" && method==="GET") return json(dashboard());
    if (path===newsPath && method==="GET") {
      if (Number(url.searchParams.get("offset"))>0) return json({news:[],hasMore:false});
      return json(newsList(fixture[newsPath]));
    }
    const news = path.match(/^\/api\/portal\/news\/([a-f0-9-]+)(?:\/(view|reaction|acknowledge))?$/);
    if (news && newsIds.includes(news[1])) {
      const [,id,action] = news;
      if (!action && method==="GET") return json(article(fixture[path]));
      if (action==="view" && method==="POST") {markArticle(id,{viewedAt:now()});return json({viewedAt:state.articles[id].viewedAt});}
      if (action==="reaction" && ["PUT","DELETE"].includes(method)) {
        const reacted = method==="PUT";
        markArticle(id,{reacted});
        return json({reacted,count:Number(reacted)});
      }
      if (action==="acknowledge" && method==="POST") {
        const acknowledgedAt = now();
        markArticle(id,{acknowledgedAt});
        return json({acknowledgedAt});
      }
    }

    if (path==="/api/library/cells" && method==="GET") {
      const catalog = structuredClone(fixture[path]);
      catalog.viewMode = state.viewMode;
      for (const group of catalog.groups) for (const cell of group.cells) {
        if (cell.id==="demo-cell") cell.hasTest = true;
      }
      return json(catalog);
    }
    if (path==="/api/library/cell-view" && method==="PUT") {
      if (!["grid","shelves"].includes(body?.viewMode)) return error("Выберите вид библиотеки.",400);
      state.viewMode = body.viewMode;
      save();
      return json({viewMode:state.viewMode});
    }
    if (path==="/api/learning/library-cells/demo-cell/test" && method==="POST") {
      if (body?.version!==1) return error("Откройте актуальную карточку ячейки.",409);
      return json({assignmentId,created:false,selfStarted:true});
    }

    if (path===learningPath && method==="GET") {
      const {assignment:record,progress,assessments} = assignment();
      return json({assignments:fixture[path].assignments.map(row=>({...row,status:record.status,progress_percent:progress,assessments}))});
    }
    if (path===detailPath && method==="GET") return json(assignment());
    if (path===detailPath+"/steps/1/complete" && method==="POST") {
      if (!state.opened) return error("Сначала откройте памятку.",409);
      state.studied = true;
      save();
      return json({completed:true});
    }
    if (path===quizPath+"/start" && method==="POST") {
      if (assignment().assessments[0].completed || state.attempts.length>=3) return error("Попытки завершены.",409);
      return json({...assessment,sessionId:`pages-quiz-${state.attempts.length+1}`,attempt:state.attempts.length+1});
    }
    if (path===quizPath+"/submit" && method==="POST") {
      const number = state.attempts.length+1;
      if (body?.sessionId!==`pages-quiz-${number}` || number>3 || assignment().assessments[0].completed) {
        return error("Откройте новую попытку.",409);
      }
      const answer = body.answers?.[question.id];
      if (!Number.isInteger(answer) || !question.options[answer]) return error("Выберите ответ.",400);
      const passed = answer===0;
      const record = {id:`pages-attempt-${number}`,number,passed,score:passed?100:0};
      state.attempts.push(record);
      save();
      return json({attemptId:record.id,attempt:number,scorePercent:record.score,passed,bonusPoints:0,
        answers:[{questionId:question.id,answer,correct:passed,pointsEarned:Number(passed)}]},201);
    }
    if (path.startsWith("/api/learning/attempts/") && method==="GET") {
      const attempt = state.attempts.find(item=>item.id===path.split("/").at(-1));
      if (attempt) return json({
        attempt:{title:assessment.assessment.title,attempt:attempt.number,scorePercent:attempt.score,status:attempt.passed?"passed":"failed"},
        answers:[{prompt:question.prompt,correct:attempt.passed,earnedPoints:Number(attempt.passed),points:1}],
      });
    }

    if (path===taskPath && method==="GET") {
      const source = fixture[taskPath+"?offset=0"];
      return json({...source,items:source.items.map(taskItem)});
    }
    if (path===taskDetail && method==="GET") {
      return json({assignment:taskItem(fixture[taskDetail].assignment),history:state.task ? [state.task] : []});
    }
    if (path===taskDetail+"/submit" && method==="POST" && body instanceof FormData) {
      if (state.task) return error("В этой демонстрации ответ уже сохранён.",409);
      const answer = String(body.get("answer") || "").trim().slice(0,4000);
      if (body.get("photo")?.size) return error("Демо сохраняет текст. Отправьте ответ без фотографии.",400);
      if (!answer) return error("Введите ответ.",400);
      state.task = {id:"pages-answer",answer,submitted_at:now(),photos:[]};
      save();
      return json({submitted:true},201);
    }

    if (path===notifications+"/summary") return json({unread:notifyList().unread,birthdayPending:false});
    if (path===notifications && method==="GET") return json(notifyList());
    if (path===notifications+"/birthday-celebration") return json({celebrate:false});
    if (path===notifications+"/read" && method==="POST") {
      if (Array.isArray(body?.ids)) state.read = [...new Set([...state.read,...body.ids.filter(id=>typeof id==="string")])];
      save();
      return json({unread:notifyList().unread});
    }
    if (path===notifications+"/preferences" && method==="PUT") {
      state.preferences = Object.fromEntries(Object.entries(body || {}).filter(([,value])=>typeof value==="boolean"));
      save();
      return json({preferences:notifyList().preferences});
    }

    if (path==="/api/portal/profile" && method==="GET") {
      const profile = fixture[path];
      return json({...profile,canChangePassword:false,employee:{...profile.employee,avatar:state.avatar ?? profile.employee.avatar}});
    }
    if (path==="/api/portal/profile/avatar" && method==="PUT") {
      const avatars = fixture["/api/portal/profile"].avatars;
      const avatar = avatars.find(option=>option.id===body?.avatarId);
      if (!avatar) return error("Выберите аватар из списка.",400);
      state.avatar = avatar;
      save();
      return json({avatar});
    }
    if (path==="/api/portal/profile/sessions" && method==="GET") {
      return json({sessions:[{id:demoSession,current:true,clientLabel:"Демо в этом браузере",signedInAt:now(),lastSeenAt:now()}]});
    }
    if (path==="/api/portal/profile/sessions/activity" && method==="POST") return json({active:true});
    if (path===birthdayPath && method==="GET") {
      const view = url.searchParams.get("view")==="company" ? "company" : "unit";
      return json(fixture[birthdayPath+`?offset=0&view=${view}`]);
    }
    if (path==="/api/portal/search" && method==="GET") {
      const query = (url.searchParams.get("q") || "").trim().toLocaleLowerCase("ru");
      const learning = fixture[learningPath].assignments.filter(row=>included(row.title,query)).map(({id,title})=>({id,title}));
      const library = fixture["/api/library/cells"].groups.flatMap(group=>group.cells.map(cell=>({...cell,topic:group.title})))
        .filter(cell=>included(cell.title,query) || cell.materials.some(item=>included(item.title,query)));
      const newsItems = fixture[newsPath].news.filter(item=>included(item.title,query) || included(item.body,query)).map(article);
      return json(query ? {learning,library,news:newsItems} : {learning:[],library:[],news:[]});
    }

    if (method==="GET") {
      const result = fixture[path+url.search] ?? fixture[path];
      if (result) return json(result);
    }
    return error(unavailable);
  }

  document.addEventListener("click",event=>{
    if (event.target.closest("[data-course-library]")) {
      state.opened = true;
      save();
    }
  },{capture:true});

  window.fetch = async (input,options={}) => {
    const url = new URL(input instanceof Request ? input.url : input,location.href);
    if (url.origin!==location.origin || !url.pathname.startsWith("/api/")) return fetchAssets(input,options);
    const method = (options.method || (input instanceof Request ? input.method : "GET")).toUpperCase();
    let body = options.body;
    if (typeof body==="string") {
      try {body=JSON.parse(body);} catch {return error("Некорректный запрос.",400);}
    }
    return dispatch(url,method,body);
  };
}
