// Исполняемый пример контракта для согласования. Все входы формирует сервер.
export function allowed(grants, actor, action, scope, now) {
  return grants.some(g =>
    g.action === action && g.scope === scope &&
    (g.userUuid === actor.uuid || actor.groupIds.includes(g.groupId)) &&
    (g.from == null || g.from <= now) && (g.until == null || now < g.until)
  );
}

export function resolve({ catalog, routes, templates, executors }, { typeId, facultyCode }) {
  const item = catalog.find(entry => entry.typeId === typeId);
  if (!item || item.state !== "active") throw Error("unavailable");
  if (!templates.includes(typeId)) throw Error("missing_template");

  const route = routes.find(r => r.serviceId === item.serviceId);
  if (!route) throw Error("missing_route");
  const rules = route.rules.filter(r => r.active && r.typeId === typeId);
  const exact = rules.filter(r => r.facultyCode != null && r.facultyCode === facultyCode);
  const matches = exact.length ? exact : rules.filter(r => r.facultyCode == null);
  if (!matches.length) throw Error("missing_route");
  if (matches.length > 1) throw Error("ambiguous_route");

  const { queue } = matches[0];
  return {
    typeId, title: item.title, serviceId: item.serviceId,
    routeVersion: route.version, queue,
    manual: !executors[queue]?.length,
  };
}
