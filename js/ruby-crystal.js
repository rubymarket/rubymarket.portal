// Keep the frame sequence out of the initial portal and login bundles.
let images;
function loadImages() {
  return images ??= import("./ruby-crystal-frames.js").then(({default: urls}) =>
    Promise.all(urls.map(async url => {
      const image = new Image();
      image.src = url;
      await image.decode();
      return image;
    })));
}

const tiltMs = 700, shimmerMs = 520;
const clamp = n => Math.min(1,Math.max(0,n));

export function attachRubyCrystal(card) {
  const canvas = card?.querySelector(".home-ruby-gem canvas");
  const ctx = canvas?.getContext("2d");
  if (!ctx) return;
  const motion = matchMedia("(prefers-reduced-motion: reduce)");
  const amount = card.querySelector(".home-ruby-amount");
  const week = card.querySelector(".home-ruby-week");
  const controller = new AbortController();
  const {signal} = controller;
  let frames, width, height, animation, progress = 0, target = 0, shimmer = -1;

  function draw() {
    if (!frames || !width || !height) return;
    ctx.clearRect(0,0,width,height);
    const frame = frames[Math.round(progress*(frames.length-1))];
    const size = Math.min(width*1.18,height*2.12);
    const x = (width-size)/2 + 6 - 5*progress;
    const y = height*.72 - size*.44 - 3*progress;
    ctx.drawImage(frame,x,y,size,size);
    if (shimmer < 0) {
      card.style.removeProperty("--ruby-glow");
      return;
    }
    const intensity = Math.sin(Math.PI*shimmer);
    const pos = width*(-.35 + 1.65*shimmer);
    const light = ctx.createLinearGradient(pos-width*.24,0,pos+width*.24,height*.75);
    light.addColorStop(0,"#ffd89700");
    light.addColorStop(.34,"#ffba6400");
    light.addColorStop(.5,`rgba(255,235,174,${intensity*.62})`);
    light.addColorStop(.64,`rgba(255,199,123,${intensity*.14})`);
    light.addColorStop(1,"#ffd89700");
    ctx.save();
    ctx.globalCompositeOperation = "source-atop";
    ctx.fillStyle = light;
    ctx.fillRect(0,0,width,height);
    ctx.restore();
    card.style.setProperty("--ruby-glow",String(intensity*.7));
  }

  function resize() {
    const bounds = canvas.getBoundingClientRect();
    const textEnd = Math.max(amount.getBoundingClientRect().right,week.getBoundingClientRect().right);
    // Fade only the portion behind a long balance or weekly total.
    canvas.style.setProperty("--ruby-clearance",Math.max(0,textEnd-bounds.left+2)+"px");
    if (width === bounds.width && height === bounds.height) return;
    width = bounds.width;
    height = bounds.height;
    const scale = Math.min(2,window.devicePixelRatio || 1);
    canvas.width = Math.round(width*scale);
    canvas.height = Math.round(height*scale);
    ctx.setTransform(scale,0,0,scale,0,0);
    draw();
  }

  function settle() {
    cancelAnimationFrame(animation);
    progress = target;
    shimmer = -1;
    draw();
  }

  function tilt(next) {
    if (target === next) return;
    target = next;
    if (motion.matches) return settle();
    cancelAnimationFrame(animation);
    const from = progress, start = performance.now();
    const duration = Math.max(90,tiltMs*Math.abs(next-from));
    function step(now) {
      const elapsed = now-start;
      if (elapsed >= duration + next*shimmerMs) return settle();
      const t = clamp(elapsed/duration);
      progress = from + (next-from)*t*t*(3-2*t);
      shimmer = next && t === 1 ? (elapsed-duration)/shimmerMs : -1;
      draw();
      animation = requestAnimationFrame(step);
    }
    animation = requestAnimationFrame(step);
  }

  const observer = new ResizeObserver(resize);
  for (const element of [canvas,amount,week]) observer.observe(element);
  loadImages().then(decoded => {
    if (signal.aborted) return;
    frames = decoded;
    draw();
  }).catch(error => {
    images = undefined;
    console.warn("Не удалось загрузить изображение Ruby",error);
  });
  card.addEventListener("pointerenter",event => {
    if (event.pointerType !== "touch") tilt(1);
  },{signal});
  card.addEventListener("pointerleave",() => tilt(0),{signal});
  motion.addEventListener("change",settle,{signal});
  return () => {
    controller.abort();
    observer.disconnect();
    cancelAnimationFrame(animation);
  };
}
