const active = new WeakMap();
const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");

export function updateList(region, update, animate) {
  const canAnimate = animate && !reducedMotion.matches && region.animate && region.getClientRects().length;
  const before = canAnimate ? region.getBoundingClientRect().height : 0;
  active.get(region)?.cancel();
  delete region.dataset.listMoving;
  update();
  if (!canAnimate) return;
  const after = region.getBoundingClientRect().height;
  if (Math.abs(before-after) < 1 && !after) return;
  if (Math.abs(before-after) >= 1) region.dataset.listMoving = "";
  const style = getComputedStyle(region);
  const motion = region.animate(
    [{height:`${before}px`,opacity:.78},{height:`${after}px`,opacity:1}],
    {duration:parseFloat(style.getPropertyValue("--portal-motion-expand")) || 400,
      easing:style.getPropertyValue("--portal-expand-ease").trim() || "ease-out"},
  );
  active.set(region,motion);
  const finish = () => {
    if (active.get(region) !== motion) return;
    delete region.dataset.listMoving;
    active.delete(region);
  };
  motion.onfinish = finish;
  motion.oncancel = finish;
  const stop = () => { if (reducedMotion.matches) motion.cancel(); };
  reducedMotion.addEventListener("change",stop);
  motion.finished.catch(()=>{}).finally(()=>reducedMotion.removeEventListener("change",stop));
}
