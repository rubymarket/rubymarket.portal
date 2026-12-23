let activeFade;
const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");

reducedMotion.addEventListener("change", () => {
  if (reducedMotion.matches) activeFade?.cancel();
});

export function changeStaffSection(surface, update) {
  activeFade?.cancel();
  update();
  if (!surface?.isConnected || reducedMotion.matches || !surface.animate) return;
  const fade = surface.animate([{opacity:.82},{opacity:1}],{
    duration:160,easing:"ease-out",
  });
  activeFade = fade;
  const clear = () => {
    if (activeFade === fade) activeFade = null;
  };
  fade.finished.then(clear,clear);
}
