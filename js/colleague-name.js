export function colleagueDisplayName(fullName) {
  const parts = fullName.trim().split(/\s+/);
  const last = parts.at(-1);
  if (parts.length > 3 && /^(?:ұлы|қызы|улы|кызы|оглы|гызы|уулу)$/iu.test(last)) return parts.slice(0,-2).join(" ");
  if (parts.length > 2 && /(?:ич|овна|евна|ична|ұлы|қызы|улы|кызы|оглы|гызы|уулу)$/iu.test(last)) return parts.slice(0,-1).join(" ");
  return parts.join(" ");
}
