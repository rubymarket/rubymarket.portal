export function gatewayEmployeeIdentity(row, legacyLimit = 100) {
  const portalId = readKey(row?.portalId, 180);
  const employeeNumber = readKey(row?.employeeNumber, legacyLimit);
  if (Boolean(portalId) === Boolean(employeeNumber)) {
    throw invalidIdentity();
  }
  return portalId ? { portalId } : { employeeNumber };
}

export function gatewayEmployeeField(rows) {
  const field = Object.hasOwn(rows[0], "portalId") ? "portalId" : "employeeNumber";
  if (rows.some(row => !Object.hasOwn(row, field))) throw invalidIdentity();
  return field;
}

function readKey(value, limit) {
  if (value == null) return "";
  if (typeof value !== "string" || value.trim().length > limit) throw invalidIdentity();
  return value.trim();
}

function invalidIdentity() {
  return Object.assign(new Error("Используйте один вид идентификатора сотрудника для всего пакета. Для новой выгрузки укажите portalId."), { status: 400 });
}
