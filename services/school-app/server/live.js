/* Live updates. Every school has two counters: one goes up whenever anything in the school changes, the other only when
   something a parent can see changes. An open screen asks for its counter every few seconds; when the number has moved,
   the screen fetches its data again. Nothing about the change itself travels this way, only the fact that there was one. */
const one = async (q, sql, params) => (await q(sql, params))[0];

/* Staff work that parents never see, so it does not make every parent's app fetch again. */
const NOT_FOR_PARENTS = /^\/(users|leads|messages|automations|channels|ask|me|platform|audit|subjects|subject-teachers|classes|staff|payroll|expenses|budgets|vendors)(\/|$)/;

export function createLive({ db, env = {} }) {
  const every = Math.min(60, Math.max(2, Number(env.LIVE_SECONDS) || 5));
  const build = String(env.VERCEL_GIT_COMMIT_SHA || env.BUILD_ID || "");

  /* Counts one change for a school. parents says whether parents' screens should look again too. */
  async function bump(schoolId, parents = true, q = db.query) {
    if (!schoolId) return;
    await q(`INSERT INTO live_versions (school_id, version, parent_version) VALUES ($1, 1, $2)
      ON CONFLICT (school_id) DO UPDATE SET version = live_versions.version + 1, parent_version = live_versions.parent_version + $2`, [schoolId, parents ? 1 : 0]);
  }
  const row = async (schoolId) => (await one(db.query, "SELECT version, parent_version FROM live_versions WHERE school_id=$1", [schoolId])) || { version: 0, parent_version: 0 };
  /* For School247's own team, whose console shows every school. */
  const everywhere = async () => Number((await one(db.query, "SELECT COALESCE(sum(version), 0) AS n FROM live_versions")).n);

  /* Wraps a router's answers: when a change went through, the school's counter moves before the answer leaves,
     so the screen that made the change, and every other screen, sees the new number on its next look.
     The count is taken before the answer because a server that sleeps between requests may never run what comes after. */
  const after = (schoolOf, forParents = () => true) => (req, res, next) => {
    if (req.method === "GET") return next();
    const send = res.json.bind(res);
    res.json = (body) => {
      const id = res.statusCode < 400 ? schoolOf(req) : null;
      if (!id) { send(body); return res; }
      bump(id, forParents(req)).catch((err) => console.error("Live count failed:", err.message)).finally(() => send(body));
      return res;
    };
    next();
  };
  const staffAfter = after((req) => (["/info/ask", "/erp/check"].includes(req.path) ? null : req.user?.school_id), // a question to the assistant, or checking a file, changes nothing
    (req) => !NOT_FOR_PARENTS.test(req.path));
  /* What a parent does is news for the school, not for the other parents. */
  const parentAfter = after((req) => (/^\/notifications\/read$|\/info$/.test(req.path) ? null : req.parent?.school_id), () => false); // reading one's own alerts, or asking the assistant, is nobody else's news

  const answer = (v) => ({ v, every, build });
  return { bump, row, everywhere, staffAfter, parentAfter, answer };
}
