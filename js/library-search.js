export const libraryCellIdPattern = /^[A-Za-z0-9_-]{1,140}$/;
export const normalizeLibraryQuery = value => value.normalize("NFC").trim().replace(/\s+/gu," ").toLocaleLowerCase("ru").replaceAll("ё","е");

function rank(query, title, details) {
  if (!query) return 0;
  const name = normalizeLibraryQuery(title);
  if (name === query) return 0;
  if (name.startsWith(query)) return 1;
  if (name.includes(query)) return 2;
  return normalizeLibraryQuery(details).includes(query) ? 3 : null;
}

export function libraryCellSearchRank(query, group, cell) {
  return rank(query,cell.title,`${group.title} ${cell.category} ${cell.subgroup || ""} ${cell.description} ${(cell.tags || []).join(" ")}`);
}

export function libraryMaterialSearchRank(query, material) {
  return rank(query,material.title,`${material.category ?? ""} ${material.description ?? ""} ${material.tags.join(" ")}`);
}

export function libraryMaterialHref(id, version, cellId) {
  if (id==="demo-material" && Number(version)===1) {
    return new URL("../demo/order-reference.html",import.meta.url).href;
  }
  const context = cellId ? `?${new URLSearchParams({cellId})}` : "";
  return `/api/library/items/${encodeURIComponent(id)}/versions/${Number(version)}/open${context}`;
}
