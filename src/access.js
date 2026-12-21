const META_KEY = 'access_roles_v1';
const ROLE_RE = /^\d{5,25}$/;

function parseRoleIds(input) {
  const raw = Array.isArray(input) ? input : String(input || '').split(/[\s,;]+/);
  const ids = [...new Set(raw.map((item) => String(item).trim()).filter(Boolean))];
  const bad = ids.find((id) => !ROLE_RE.test(id));
  if (bad) throw new Error(`ID de cargo inválido: ${bad.slice(0, 30)}.`);
  return ids;
}

function createAccess({ config, store }) {
  function roles() {
    const saved = store.getMeta(META_KEY);
    if (saved === null) return [...config.access.managerRoleIds];
    try {
      const parsed = JSON.parse(saved);
      return Array.isArray(parsed) ? parsed.filter((id) => ROLE_RE.test(String(id))).map(String) : [...config.access.managerRoleIds];
    } catch {
      return [...config.access.managerRoleIds];
    }
  }

  function setRoles(input) {
    const ids = parseRoleIds(input);
    if (!ids.length) throw new Error('Informe pelo menos um cargo.');
    store.setMeta(META_KEY, JSON.stringify(ids));
    return ids;
  }

  const canManage = (member) => Boolean(member?.roles?.cache) && roles().some((id) => member.roles.cache.has(id));

  return { roles, setRoles, canManage };
}

module.exports = { createAccess, parseRoleIds };
